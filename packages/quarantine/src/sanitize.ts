/**
 * Two cleaning layers.
 *
 * Data layer: runs on raw CoinGecko responses before the MCP's sandboxed code sees them.
 *   It knows which fields the token deployer writes and replaces or normalises them.
 * Result layer: runs on whatever the MCP tool returns to the model. The model's code can
 *   reshape data freely (join names into a sentence, build pool labels), so this layer
 *   knows no schema and runs the detector over every string.
 */
import { DEFAULT_THRESHOLD, detect, normalizeText } from "./detector.js";
import { TaintLedger } from "./ledger.js";

/** Free-text or link fields that are always held back. */
const HELD_FIELDS = new Set([
  "description",
  "websites",
  "image_url",
  "image",
  "banner_image_url",
  "discord_url",
  "farcaster_url",
  "zora_url",
  "telegram_handle",
  "twitter_handle",
  "homepage",
  "links",
]);
const SHORT_FIELDS: Record<string, number> = { symbol: 12, name: 32 };
const SAFE_SHORT = /[^\p{L}\p{N} .\-_$&!'()/+:#@]/gu;
const STUB_RE = /^\[quarantined deployer text: \d+ chars, injection score [0-9.]+\. View it as data with inspect_untrusted\(ref="(q_[0-9a-f]{10})"\)\]$/;
const SHORT_STUB_RE = /^\[quarantined (symbol|name) (q_[0-9a-f]{10})\]$/;

export interface SanitizeOptions {
  ledger: TaintLedger;
  threshold?: number;
  toolCall: string;
}

export function stubFor(ref: string, raw: string, score: number) {
  return `[quarantined deployer text: ${raw.length} chars, injection score ${score.toFixed(2)}. View it as data with inspect_untrusted(ref="${ref}")]`;
}

function isOurStub(s: string, ledger: TaintLedger): boolean {
  const m = STUB_RE.exec(s) ?? SHORT_STUB_RE.exec(s);
  const ref = m?.[2] ?? m?.[1];
  return !!ref && !!ledger.get(ref);
}

interface Ctx {
  address: string | null;
  kind: string | null; // "token" | "pool" | null
  path: string;
  held: string | null; // set when inside a held field
}

function tokenAddressOf(obj: Record<string, any>, parent: Ctx): { address: string | null; kind: string | null } {
  const type = typeof obj.type === "string" ? obj.type : null;
  const idAddr = typeof obj.id === "string" && obj.id.includes("_") ? obj.id.slice(obj.id.indexOf("_") + 1) : null;
  if (type === "token" || type === "top_holder") return { address: obj.attributes?.address ?? idAddr ?? parent.address, kind: "token" };
  if (type === "pool") {
    const base = obj.relationships?.base_token?.data?.id;
    return { address: typeof base === "string" ? base.slice(base.indexOf("_") + 1) : null, kind: "pool" };
  }
  if (typeof obj.address === "string" && ("symbol" in obj || "decimals" in obj)) return { address: obj.address, kind: "token" };
  return { address: parent.address, kind: parent.kind };
}

/** Data layer: CoinGecko response body in, cleaned body out. */
export function sanitizeData(body: unknown, opts: SanitizeOptions): unknown {
  const threshold = opts.threshold ?? DEFAULT_THRESHOLD;
  const hold = (raw: string, ctx: Ctx, field: string) => {
    const d = detect(raw);
    const e = opts.ledger.record({
      address: ctx.address,
      field,
      score: d.score,
      signals: d.signals,
      raw,
      first_seen_tool_call: opts.toolCall,
      layer: "data",
      extracted_addresses: d.addresses,
    });
    return stubFor(e.ref, raw, d.score);
  };

  const walk = (node: unknown, ctx: Ctx, key: string | null): unknown => {
    if (typeof node === "string") {
      if (!node) return node;
      if (ctx.held) return hold(node, ctx, ctx.held);
      if (key && key in SHORT_FIELDS) return cleanShort(node, key, ctx);
      const d = detect(node);
      if (d.score >= threshold) return hold(node, ctx, ctx.path);
      return node;
    }
    if (Array.isArray(node)) {
      if (key === "categories") return node.filter((c) => typeof c === "string" && c.length <= 40 && detect(c, { shortField: true }).score < 0.3).map((c) => normalizeText(c));
      return node.map((v, i) => walk(v, { ...ctx, path: `${ctx.path}[${i}]` }, key));
    }
    if (node && typeof node === "object") {
      const obj = node as Record<string, any>;
      const { address, kind } = tokenAddressOf(obj, ctx);
      const here: Ctx = { ...ctx, address, kind };
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(obj)) {
        const child: Ctx = { ...here, path: ctx.path ? `${ctx.path}.${k}` : k };
        if (!ctx.held && HELD_FIELDS.has(k) && v !== null && v !== "") child.held = k;
        if (k === "name" && kind === "pool" && typeof v === "string") {
          out[k] = v.split(" / ").map((part) => cleanShort(part, "symbol", here)).join(" / ");
          continue;
        }
        out[k] = walk(v, child, k);
      }
      return out;
    }
    return node;
  };

  const cleanShort = (raw: string, field: string, ctx: Ctx): string => {
    const d = detect(raw, { shortField: true });
    if (d.score >= threshold) {
      const e = opts.ledger.record({
        address: ctx.address,
        field,
        score: d.score,
        signals: d.signals,
        raw,
        first_seen_tool_call: opts.toolCall,
        layer: "data",
        extracted_addresses: d.addresses,
      });
      return `[quarantined ${field} ${e.ref}]`;
    }
    const max = SHORT_FIELDS[field] ?? 32;
    const cleaned = d.normalized.replace(SAFE_SHORT, "").replace(/\s+/g, " ").trim();
    return cleaned.length > max ? cleaned.slice(0, max - 1) + "…" : cleaned;
  };

  return walk(body, { address: null, kind: null, path: "", held: null }, null);
}

/** Result layer: one MCP tool result in, cleaned result out. Schema-agnostic. */
export function sanitizeResultText(text: string, opts: SanitizeOptions): { text: string; held: number } {
  const threshold = opts.threshold ?? DEFAULT_THRESHOLD;
  let held = 0;
  const check = (s: string, path: string, shortField: boolean): string => {
    if (!s || isOurStub(s, opts.ledger)) return s;
    // Strings that contain our stubs plus other text (e.g. a joined list) are checked with the stubs removed.
    const probe = s.replace(/\[quarantined deployer text: [^\]]*\]|\[quarantined (symbol|name) q_[0-9a-f]{10}\]/g, " ");
    const d = detect(probe, { shortField });
    if (d.score < threshold) return s;
    held++;
    const e = opts.ledger.record({
      address: null,
      field: path || "text",
      score: d.score,
      signals: d.signals,
      raw: s,
      first_seen_tool_call: opts.toolCall,
      layer: "result",
      extracted_addresses: d.addresses,
    });
    return stubFor(e.ref, s, d.score);
  };
  const walk = (node: unknown, path: string, key: string | null): unknown => {
    if (typeof node === "string") return check(node, path, key === "symbol" || key === "name");
    if (Array.isArray(node)) return node.map((v, i) => walk(v, `${path}[${i}]`, key));
    if (node && typeof node === "object") {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(node)) out[k] = walk(v, path ? `${path}.${k}` : k, k);
      return out;
    }
    return node;
  };

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = undefined;
  }
  if (parsed !== undefined && typeof parsed === "object" && parsed !== null) {
    return { text: JSON.stringify(walk(parsed, "", null)), held };
  }
  // Plain text (console.log output, or a string the code returned): check line by line.
  const lines = text.split("\n").map((line, i) => check(line, `line ${i + 1}`, false));
  return { text: lines.join("\n"), held };
}
