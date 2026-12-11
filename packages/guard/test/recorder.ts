/** Record or replay fetch calls (Solana RPC and CoinGecko) so Guard tests are deterministic. */
import fs from "node:fs";
import { createHash } from "node:crypto";

type Entry = { key: string; url: string; status: number; body: string };

function keyOf(url: string, init?: RequestInit): string {
  const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
  // JSON-RPC ids change between runs; match on method and params only.
  const stable = body ? JSON.stringify({ method: body.method, params: body.params }) : "";
  return createHash("sha256").update(url.replace(/x_cg_pro_api_key=[^&]+/, "") + stable).digest("hex").slice(0, 24);
}

export function recordingFetch(file: string): typeof fetch & { save(): void } {
  const entries: Entry[] = [];
  const f = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const res = await fetch(input, init);
    const body = await res.text();
    entries.push({ key: keyOf(url, init), url: url.replace(/\?.*$/, ""), status: res.status, body });
    return new Response(body, { status: res.status, headers: { "content-type": "application/json" } });
  }) as typeof fetch & { save(): void };
  f.save = () => fs.writeFileSync(file, JSON.stringify(entries, null, 1));
  return f;
}

export function replayFetch(file: string): typeof fetch {
  const entries = JSON.parse(fs.readFileSync(file, "utf8")) as Entry[];
  const byKey = new Map<string, Entry[]>();
  for (const e of entries) byKey.set(e.key, [...(byKey.get(e.key) ?? []), e]);
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const k = keyOf(String(input), init);
    const list = byKey.get(k);
    if (!list?.length) throw new Error(`No recorded response for ${String(input)} ${typeof init?.body === "string" ? init.body.slice(0, 120) : ""}`);
    const e = list.length > 1 ? list.shift()! : list[0]!;
    return new Response(e.body, { status: e.status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
}
