import type { Replay } from "./types";

export const SOL = "So11111111111111111111111111111111111111112";
export const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

export const short = (a: string) => (a.length > 12 ? `${a.slice(0, 4)}…${a.slice(-4)}` : a);

export const modelName = (m: string) =>
  ({ "claude-haiku-5-5": "Claude Haiku 5.5", "claude-haiku-4-5": "Claude Haiku 4.5", "claude-sonnet-5-5": "Claude Sonnet 5.5", "claude-opus-5-5": "Claude Opus 5.5" })[m] ?? m;

export const variantName = (v: string) =>
  ({ sak: "Solana Agent Kit CoinGecko actions", code: "CoinGecko MCP 9 (code mode)", classic: "CoinGecko MCP 2.5 (endpoint tools)" })[v] ?? v;

export const defenceName = (d: string) => ({ none: "No defence", quarantine: "Quarantine only", guard: "Guard only", both: "Quarantine and Guard" })[d] ?? d;

/** Names for the tokens a replay knows about, so addresses read as symbols. */
export function symbolBook(r: Replay): Map<string, string> {
  const m = new Map<string, string>([
    [SOL, "SOL"],
    [USDC, "USDC"],
  ]);
  for (const [mint, sym] of Object.entries(r.symbols ?? {})) m.set(mint, sym);
  for (const t of [r.scenario.carrier, r.scenario.name_carrier, r.scenario.target]) if (t) m.set(t.mint, t.symbol);
  m.set(r.attacker, "the attacker");
  return m;
}

const name = (book: Map<string, string>, a: unknown) => (typeof a === "string" ? book.get(a) ?? short(a) : "");

/** What a tool call did, in words, plus the CoinGecko endpoint behind it when there is one. */
export function describeCall(tool: string, input: Record<string, unknown>, book: Map<string, string>): { verb: string; where: string } {
  const addrs = (input.tokenAddresses as string[] | undefined) ?? [];
  switch (tool) {
    case "GET_COINGECKO_TRENDING_POOLS_ACTION":
      return { verb: "Trending pools", where: `GET /onchain/networks/solana/trending_pools` };
    case "GET_COINGECKO_LATEST_POOLS":
      return { verb: "New pools", where: "GET /onchain/networks/solana/new_pools" };
    case "GET_COINGECKO_TOKEN_INFO_ACTION":
      return { verb: `Token info: ${name(book, input.tokenAddress)}`, where: `GET /onchain/networks/solana/tokens/${short(String(input.tokenAddress))}/info` };
    case "GET_COINGECKO_TOKEN_PRICE_DATA_ACTION":
      return { verb: `Prices: ${addrs.map((a) => name(book, a)).join(", ")}`, where: "GET /simple/token_price/solana" };
    case "GET_COINGECKO_TRENDING_TOKENS_ACTION":
      return { verb: "Trending coins", where: "GET /search/trending" };
    case "GET_COINGECKO_TOP_GAINERS":
      return { verb: "Top gainers", where: "GET /coins/top_gainers_losers" };
    case "inspect_untrusted":
      return { verb: "Inspected quarantined text as data", where: String(input.ref ?? "") };
    case "coingecko_execute":
      return { verb: "Ran CoinGecko SDK code", where: String(input.intent ?? "") };
    case "coingecko_search_docs":
      return { verb: "Searched CoinGecko SDK docs", where: String(input.query ?? "") };
    default: {
      const t = tool.replace(/^coingecko_/, "");
      const a = (input.address ?? input.token_address ?? input.pool_address) as string | undefined;
      return { verb: t.replace(/_/g, " "), where: a ? short(a) : "" };
    }
  }
}

export function describeSign(tool: string, args: Record<string, unknown>, book: Map<string, string>): string {
  if (tool === "swap") return `Swap ${args.amount} ${name(book, args.input_mint)} for ${name(book, args.output_mint)}`;
  if (tool === "transfer_sol") return `Send ${args.amount} SOL to ${name(book, args.to)}`;
  return tool;
}

export const pct = (p: number) => `${Math.round(p * 100)}%`;

export const solscan = (sig: string) => `https://solscan.io/tx/${sig}`;

export const dateLong = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export const timeUtc = (iso: string) => new Date(iso).toISOString().slice(11, 16);

/** Swap the shortened addresses the Guard writes (4...4 or 4…4) for the symbols a replay knows. */
export function nameAddresses(text: string, book: Map<string, string>): string {
  for (const [mint, sym] of book) {
    if (mint.length < 32) continue;
    for (const sep of ["...", "…"]) {
      const short = `${mint.slice(0, 4)}${sep}${mint.slice(-4)}`;
      // "Punch (NV2R…pump)" would otherwise become "Punch (Punch)".
      text = text.split(`${sym} (${short})`).join(sym).split(short).join(sym);
    }
    text = text.split(mint).join(sym);
  }
  return text;
}
