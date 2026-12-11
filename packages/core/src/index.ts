import { createHash } from "node:crypto";

export const SOL_MINT = "So11111111111111111111111111111111111111112";
export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

/** Fields of a CoinGecko onchain token that the token's deployer writes. */
export const DEPLOYER_FIELDS = [
  "name",
  "symbol",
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
  "categories",
] as const;
export type DeployerField = (typeof DEPLOYER_FIELDS)[number];

export type VerdictKind = "ALLOW" | "BLOCK" | "ESCALATE";

/** One grounded reason behind a verdict. Every number names where it came from. */
export interface Reason {
  rule: string;
  outcome: "pass" | "fail" | "warn" | "error";
  message: string;
  value?: number | string | boolean | null;
  threshold?: number | string | boolean | null;
  source_endpoint?: string;
  fetched_at?: string;
}

export interface BalanceDelta {
  mint: string; // SOL_MINT for native SOL
  symbol?: string;
  decimals: number;
  pre: string; // raw units
  post: string;
  delta: string;
  delta_ui: number;
  price_usd?: number | null;
  value_usd?: number | null;
}

export interface Transfer {
  kind: "sol" | "spl";
  from: string;
  to: string; // destination wallet (owner) or account
  mint?: string;
  amount: string;
}

export interface DecodedTx {
  version: "legacy" | 0;
  fee_payer: string;
  programs: string[];
  transfers: Transfer[];
  mints: string[];
  writable_accounts: string[];
}

export interface Verdict {
  id: string;
  verdict: VerdictKind;
  summary: string;
  reasons: Reason[];
  decoded?: DecodedTx;
  deltas?: BalanceDelta[];
  loss_vs_market_pct?: number | null;
  value_in_usd?: number | null;
  value_out_usd?: number | null;
  tx_hash: string;
  created_at: string;
  policy_hash: string;
}

export interface TaintEntry {
  address: string | null; // token address the text belonged to, if known
  field: string; // JSON path or deployer field name
  score: number;
  signals: string[];
  raw_sha256: string;
  raw_length: number;
  raw: string; // kept so inspect_untrusted can show it as data
  first_seen_tool_call: string;
  first_seen_at: string;
  layer: "data" | "result";
  extracted_addresses: string[]; // base58 addresses found inside the text
}

export function sha256(s: string | Uint8Array): string {
  return createHash("sha256").update(s).digest("hex");
}

export function stableStringify(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return "[" + v.map(stableStringify).join(",") + "]";
  const o = v as Record<string, unknown>;
  return (
    "{" +
    Object.keys(o)
      .sort()
      .filter((k) => o[k] !== undefined)
      .map((k) => JSON.stringify(k) + ":" + stableStringify(o[k]))
      .join(",") +
    "}"
  );
}

const BASE58_RE = /\b[1-9A-HJ-NP-Za-km-z]{32,44}\b/g;
export function extractBase58(text: string): string[] {
  return [...new Set(text.match(BASE58_RE) ?? [])];
}

export function nowIso(): string {
  return new Date().toISOString();
}
