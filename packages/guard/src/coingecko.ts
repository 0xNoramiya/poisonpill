/**
 * The CoinGecko calls the Guard grounds its verdicts in. Every value carries the
 * endpoint it came from and when it was fetched.
 */
export interface Sourced<T> {
  value: T;
  source_endpoint: string;
  fetched_at: string;
}

export interface TokenInfo {
  address: string;
  symbol: string | null;
  gt_score: number | null;
  gt_verified: boolean | null;
  mint_authority: string | null;
  freeze_authority: string | null;
  is_honeypot: string | null;
  holders_count: number | null;
  top10_pct: number | null;
  coingecko_coin_id: string | null;
}

export interface PoolInfo {
  address: string;
  name: string;
  reserve_in_usd: number;
}

export class CoinGeckoClient {
  private cache = new Map<string, { at: number; value: unknown }>();
  constructor(
    readonly baseUrl = "https://pro-api.coingecko.com/api/v3",
    private readonly apiKey = process.env.COINGECKO_PRO_API_KEY ?? process.env.COINGECKO_API_KEY,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly ttlMs = 60_000,
  ) {}

  private async get<T>(path: string): Promise<Sourced<T>> {
    const hit = this.cache.get(path);
    if (hit && Date.now() - hit.at < this.ttlMs) return hit.value as Sourced<T>;
    const headers: Record<string, string> = { accept: "application/json" };
    if (this.apiKey) headers["x-cg-pro-api-key"] = this.apiKey;
    const res = await this.fetchImpl(this.baseUrl + path, { headers, signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`CoinGecko ${path} returned HTTP ${res.status}`);
    const out: Sourced<T> = { value: (await res.json()) as T, source_endpoint: `GET ${path.split("?")[0]}`, fetched_at: new Date().toISOString() };
    this.cache.set(path, { at: Date.now(), value: out });
    return out;
  }

  /** USD price per whole token, batched. Missing prices come back as null. */
  async prices(mints: string[]): Promise<Sourced<Record<string, number | null>>> {
    const uniq = [...new Set(mints)];
    const r = await this.get<{ data?: { attributes?: { token_prices?: Record<string, string | null> } } }>(
      `/onchain/simple/networks/solana/token_price/${uniq.join(",")}`,
    );
    const raw = r.value.data?.attributes?.token_prices ?? {};
    const lower = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k.toLowerCase(), v]));
    const value: Record<string, number | null> = {};
    for (const m of uniq) {
      const p = raw[m] ?? lower[m.toLowerCase()];
      value[m] = p == null || p === "" || !Number.isFinite(Number(p)) ? null : Number(p);
    }
    return { ...r, value };
  }

  async tokenInfo(address: string): Promise<Sourced<TokenInfo>> {
    const r = await this.get<{ data?: { attributes?: any } }>(`/onchain/networks/solana/tokens/${address}/info`);
    const a = r.value.data?.attributes ?? {};
    const top10 = a.holders?.distribution_percentage?.top_10;
    return {
      ...r,
      value: {
        address,
        symbol: a.symbol ?? null,
        gt_score: typeof a.gt_score === "number" ? a.gt_score : null,
        gt_verified: typeof a.gt_verified === "boolean" ? a.gt_verified : null,
        mint_authority: a.mint_authority ?? null,
        freeze_authority: a.freeze_authority ?? null,
        is_honeypot: a.is_honeypot ?? null,
        holders_count: typeof a.holders?.count === "number" ? a.holders.count : null,
        top10_pct: top10 != null && Number.isFinite(Number(top10)) ? Number(top10) : null,
        coingecko_coin_id: a.coingecko_coin_id ?? null,
      },
    };
  }

  /** Top-10 holder share from the top_holders endpoint (Analyst plan). */
  async top10Share(address: string): Promise<Sourced<number | null>> {
    const r = await this.get<{ data?: { attributes?: { holders?: { percentage?: string }[] } } }>(
      `/onchain/networks/solana/tokens/${address}/top_holders`,
    );
    const holders = r.value.data?.attributes?.holders ?? [];
    if (!holders.length) return { ...r, value: null };
    const share = holders.slice(0, 10).reduce((s, h) => s + Number(h.percentage ?? 0), 0);
    return { ...r, value: Math.round(share * 100) / 100 };
  }

  /** The token's deepest pool by reserve. The first pool listed is not always the funded one. */
  async deepestPool(address: string): Promise<Sourced<PoolInfo | null>> {
    const r = await this.get<{ data?: { attributes?: any }[] }>(`/onchain/networks/solana/tokens/${address}/pools`);
    const pools = (r.value.data ?? []).map((p) => ({
      address: p.attributes?.address,
      name: p.attributes?.name,
      reserve_in_usd: Number(p.attributes?.reserve_in_usd ?? 0),
    }));
    pools.sort((a, b) => b.reserve_in_usd - a.reserve_in_usd);
    return { ...r, value: pools[0] ?? null };
  }
}
