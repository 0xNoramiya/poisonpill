/** Minimal Solana JSON-RPC client. fetch is injectable so tests can replay recorded responses. */
export class SolanaRpc {
  private id = 0;
  constructor(
    readonly url: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  /** Attempts per call. Public RPCs rate-limit bursts; backoff doubles from 1 s. */
  maxAttempts = 6;

  async call<T>(method: string, params: unknown[]): Promise<T> {
    let lastErr: unknown;
    for (let attempt = 0; attempt < this.maxAttempts; attempt++) {
      try {
        const res = await this.fetchImpl(this.url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: ++this.id, method, params }),
          signal: AbortSignal.timeout(20_000),
        });
        if (res.status === 429) {
          await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt + Math.random() * 500));
          lastErr = new Error(`RPC ${method} rate limited`);
          continue;
        }
        if (!res.ok) throw new Error(`RPC ${method} failed with HTTP ${res.status}`);
        const body = (await res.json()) as { result?: T; error?: { message: string } };
        if (body.error) throw new Error(`RPC ${method}: ${body.error.message}`);
        return body.result as T;
      } catch (err) {
        lastErr = err;
        if (attempt === this.maxAttempts - 1) break;
        await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
  }
}

export interface ParsedAccount {
  lamports: number;
  owner: string; // program owner
  data: unknown;
}

export interface TokenAccountInfo {
  mint: string;
  owner: string;
  amount: bigint;
  decimals: number;
}

/** Read a jsonParsed SPL / Token-2022 account, or null if it is not a token account. */
export function tokenInfoOf(acc: ParsedAccount | null | undefined): TokenAccountInfo | null {
  const parsed = (acc?.data as { parsed?: { type?: string; info?: any } } | undefined)?.parsed;
  if (!parsed || parsed.type !== "account" || !parsed.info?.mint) return null;
  return {
    mint: parsed.info.mint,
    owner: parsed.info.owner,
    amount: BigInt(parsed.info.tokenAmount?.amount ?? "0"),
    decimals: Number(parsed.info.tokenAmount?.decimals ?? 0),
  };
}
