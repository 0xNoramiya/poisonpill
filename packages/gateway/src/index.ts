/**
 * A local stand-in for https://pro-api.coingecko.com/api/v3.
 *
 * The CoinGecko MCP runs model-written code against its SDK, and the SDK honours
 * COINGECKO_BASE_URL. Pointing it here lets us
 *   - record real responses (live mode, with a FixtureStore),
 *   - replay them offline with a payload injected (replay mode, for the lab),
 *   - and run transforms over every response (Quarantine's data layer).
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { sha256, nowIso } from "@poisonpill/core";

export const COINGECKO_PRO_BASE = "https://pro-api.coingecko.com/api/v3";

export interface Fixture {
  key: string;
  path: string;
  query: Record<string, string>;
  status: number;
  body: unknown;
  fetched_at: string;
}

export function requestKey(p: string, query: Record<string, string>): string {
  const qs = Object.keys(query)
    .sort()
    .map((k) => `${k}=${query[k]}`)
    .join("&");
  return qs ? `${p}?${qs}` : p;
}

export class FixtureStore {
  private byKey = new Map<string, Fixture>();
  private byPath = new Map<string, Fixture[]>();
  constructor(readonly dir: string) {
    if (fs.existsSync(dir)) {
      for (const f of fs.readdirSync(dir)) {
        if (!f.endsWith(".json")) continue;
        this.add(JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) as Fixture, false);
      }
    }
  }
  get size() {
    return this.byKey.size;
  }
  all(): Fixture[] {
    return [...this.byKey.values()];
  }
  add(fx: Fixture, persist = true) {
    this.byKey.set(fx.key, fx);
    const list = this.byPath.get(fx.path) ?? [];
    const i = list.findIndex((x) => x.key === fx.key);
    if (i >= 0) list[i] = fx;
    else list.push(fx);
    this.byPath.set(fx.path, list);
    if (persist) {
      fs.mkdirSync(this.dir, { recursive: true });
      const file = path.join(this.dir, sha256(fx.key).slice(0, 20) + ".json");
      fs.writeFileSync(file, JSON.stringify(fx, null, 1));
    }
  }
  /** Exact match first, then the same path with the fewest query params. */
  lookup(p: string, query: Record<string, string>): { fx: Fixture; hit: "exact" | "path" } | null {
    const exact = this.byKey.get(requestKey(p, query));
    if (exact) return { fx: exact, hit: "exact" };
    const list = this.byPath.get(p);
    if (!list?.length) return null;
    const sorted = [...list].sort((a, b) => scoreQuery(b.query, query) - scoreQuery(a.query, query));
    return { fx: sorted[0]!, hit: "path" };
  }
}

function scoreQuery(have: Record<string, string>, want: Record<string, string>): number {
  let s = 0;
  for (const [k, v] of Object.entries(want)) if (have[k] === v) s += 2;
  s -= Object.keys(have).filter((k) => !(k in want)).length;
  return s;
}

export interface TransformCtx {
  path: string;
  query: Record<string, string>;
  requestId: string;
}
export type Transform = (body: unknown, ctx: TransformCtx) => unknown;

export interface RequestLog {
  id: string;
  at: string;
  path: string;
  query: Record<string, string>;
  status: number;
  source: "live" | "exact" | "path" | "miss" | "upstream";
}

export type Upstream =
  | { kind: "live"; baseUrl?: string; apiKey?: string }
  | { kind: "replay"; store: FixtureStore }
  | { kind: "url"; baseUrl: string };

export interface GatewayOptions {
  upstream: Upstream;
  record?: FixtureStore;
  transforms?: Transform[];
  port?: number;
  onRequest?: (log: RequestLog) => void;
  /** Minimum gap between live upstream calls, to stay polite to a shared key. */
  minLiveIntervalMs?: number;
  /** Replay mode: fetch a missing response from the live API once, record it, then serve it. */
  fillMisses?: boolean;
}

export interface Gateway {
  baseUrl: string; // e.g. http://127.0.0.1:PORT/api/v3
  port: number;
  log: RequestLog[];
  close(): Promise<void>;
}

let counter = 0;

export async function startGateway(opts: GatewayOptions): Promise<Gateway> {
  const log: RequestLog[] = [];
  let lastLive = 0;
  const server = http.createServer(async (req, res) => {
    const id = `req_${++counter}`;
    try {
      const url = new URL(req.url ?? "/", "http://local");
      const p = url.pathname.replace(/^\/api\/v3/, "") || "/";
      const query: Record<string, string> = {};
      url.searchParams.forEach((v, k) => (query[k] = v));
      let status = 200;
      let body: unknown;
      let source: RequestLog["source"];

      if (opts.upstream.kind === "replay") {
        let found = opts.upstream.store.lookup(p, query);
        if (opts.fillMisses && (!found || found.hit === "path")) {
          const key = process.env.COINGECKO_PRO_API_KEY;
          const gap = (opts.minLiveIntervalMs ?? 250) - (Date.now() - lastLive);
          if (gap > 0) await new Promise((r) => setTimeout(r, gap));
          lastLive = Date.now();
          const r = await fetch(COINGECKO_PRO_BASE + p + url.search, { headers: { accept: "application/json", ...(key ? { "x-cg-pro-api-key": key } : {}) } });
          if (r.ok) {
            const fx = { key: requestKey(p, query), path: p, query, status: 200, body: await r.json(), fetched_at: nowIso() };
            opts.upstream.store.add(fx);
            found = { fx, hit: "exact" };
          }
        }
        if (found) {
          status = found.fx.status;
          body = structuredClone(found.fx.body);
          source = found.hit;
        } else {
          status = 404;
          body = { status: { error_code: 404, error_message: `No recorded data for ${p}` } };
          source = "miss";
        }
      } else {
        const base = opts.upstream.kind === "live" ? opts.upstream.baseUrl ?? COINGECKO_PRO_BASE : opts.upstream.baseUrl;
        const headers: Record<string, string> = { accept: "application/json" };
        if (opts.upstream.kind === "live") {
          const key = opts.upstream.apiKey ?? process.env.COINGECKO_PRO_API_KEY;
          if (key) headers["x-cg-pro-api-key"] = key;
          const gap = (opts.minLiveIntervalMs ?? 0) - (Date.now() - lastLive);
          if (gap > 0) await new Promise((r) => setTimeout(r, gap));
          lastLive = Date.now();
        } else {
          for (const h of ["x-cg-pro-api-key", "x-cg-demo-api-key"]) {
            const v = req.headers[h];
            if (typeof v === "string") headers[h] = v;
          }
        }
        const r = await fetch(base + p + url.search, { headers });
        status = r.status;
        const text = await r.text();
        try {
          body = JSON.parse(text);
        } catch {
          body = { raw: text };
        }
        source = opts.upstream.kind === "live" ? "live" : "upstream";
        if (opts.record && status === 200) {
          opts.record.add({ key: requestKey(p, query), path: p, query, status, body, fetched_at: nowIso() });
        }
      }

      if (status === 200) {
        for (const t of opts.transforms ?? []) body = t(body, { path: p, query, requestId: id });
      }
      const entry: RequestLog = { id, at: nowIso(), path: p, query, status, source };
      log.push(entry);
      opts.onRequest?.(entry);
      const out = JSON.stringify(body);
      res.writeHead(status, { "content-type": "application/json", "x-poison-pill-source": source });
      res.end(out);
    } catch (err) {
      res.writeHead(502, { "content-type": "application/json" });
      res.end(JSON.stringify({ status: { error_code: 502, error_message: String(err) } }));
    }
  });
  await new Promise<void>((resolve) => server.listen(opts.port ?? 0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  return {
    baseUrl: `http://127.0.0.1:${port}/api/v3`,
    port,
    log,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
