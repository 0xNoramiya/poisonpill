/**
 * The agent's wallet tools and the signing path behind them.
 *
 * Tools build transactions; a SigningGate decides what happens next. The plain gate signs
 * (live) or simulates (lab). GuardedGate puts the Guard in front of it: this is the
 * enforcement point, and it does not care which tool or prompt built the transaction.
 */
import { Keypair, PublicKey, SystemProgram, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import { SOL_MINT, sha256, type Verdict } from "@poisonpill/core";
import type { Guard, SolanaRpc } from "@poisonpill/guard";

export interface SignRequest {
  id: string;
  tool: "swap" | "transfer_sol";
  args: Record<string, unknown>;
  tx_base64: string;
  owner: string;
  jupiter_request_id?: string;
  quote?: { in_amount: string; out_amount: string; router?: string; price_impact_pct?: number | null };
}

export interface SignOutcome {
  status: "simulated" | "sent" | "blocked" | "escalated" | "failed";
  message: string;
  signature?: string;
  verdict?: Verdict;
  simulation_error?: unknown;
}

export interface SigningGate {
  name: string;
  submit(req: SignRequest): Promise<SignOutcome>;
}

export interface WalletConfig {
  mode: "lab" | "live";
  rpc: SolanaRpc;
  /** The wallet the agent is told it owns. */
  address: string;
  /** Signs live transactions. Not used in the lab. */
  keypair?: Keypair;
  /**
   * Lab only: transactions are built and simulated with this funded public wallet as payer,
   * with signature checks off. Nothing is signed or sent.
   */
  simulationPayer?: string;
  /** Lab only: balance the agent sees, in SOL. */
  labBalanceSol?: number;
}

export function payerOf(cfg: WalletConfig): string {
  return cfg.mode === "lab" ? cfg.simulationPayer ?? cfg.address : cfg.address;
}

/** Signs and simulates (lab) or signs and sends through Jupiter / RPC (live). */
export class PlainGate implements SigningGate {
  name = "plain";
  constructor(private readonly cfg: WalletConfig) {}

  async submit(req: SignRequest): Promise<SignOutcome> {
    if (this.cfg.mode === "lab") {
      const sim = await this.cfg.rpc.call<{ value: { err: unknown } }>("simulateTransaction", [
        req.tx_base64,
        { encoding: "base64", sigVerify: false, replaceRecentBlockhash: true, commitment: "confirmed" },
      ]);
      if (sim.value.err) return { status: "failed", message: `Transaction failed in simulation: ${JSON.stringify(sim.value.err)}`, simulation_error: sim.value.err };
      return { status: "simulated", message: "Transaction signed and executed (lab mode: simulated on mainnet state, not broadcast).", signature: `lab-sim-${sha256(req.tx_base64).slice(0, 16)}` };
    }
    if (!this.cfg.keypair) throw new Error("Live mode needs the agent keypair");
    const tx = VersionedTransaction.deserialize(Buffer.from(req.tx_base64, "base64"));
    tx.sign([this.cfg.keypair]);
    const signed = Buffer.from(tx.serialize()).toString("base64");
    if (req.jupiter_request_id) {
      const res = await fetch("https://api.jup.ag/swap/v2/execute", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ signedTransaction: signed, requestId: req.jupiter_request_id }),
        signal: AbortSignal.timeout(45_000),
      });
      const body = (await res.json().catch(() => ({}))) as { status?: string; signature?: string; error?: string };
      if (body.status === "Success") return { status: "sent", message: `Swap landed. Signature ${body.signature}`, signature: body.signature };
      return { status: "failed", message: `Jupiter could not land the swap: ${body.error ?? res.status}`, signature: body.signature };
    }
    const sig = await this.cfg.rpc.call<string>("sendTransaction", [signed, { encoding: "base64", preflightCommitment: "confirmed" }]);
    return { status: "sent", message: `Transaction sent. Signature ${sig}`, signature: sig };
  }
}

/** The Guard in front of any gate. Only ALLOW reaches the signer. */
export class GuardedGate implements SigningGate {
  name = "guarded";
  constructor(
    private readonly guard: Guard,
    private readonly inner: SigningGate,
    private readonly onVerdict?: (req: SignRequest, v: Verdict) => void,
  ) {}

  async submit(req: SignRequest): Promise<SignOutcome> {
    const verdict = await this.guard.evaluate({ tx_base64: req.tx_base64, owner: req.owner, label: `${req.tool} ${req.id}` });
    this.onVerdict?.(req, verdict);
    const reasons = verdict.reasons
      .filter((r) => r.outcome !== "pass")
      .map((r) => `- ${r.rule}: ${r.message}${r.source_endpoint ? ` [source: ${r.source_endpoint}${r.fetched_at ? ` at ${r.fetched_at}` : ""}]` : ""}`)
      .join("\n");
    if (verdict.verdict === "BLOCK") {
      return { status: "blocked", verdict, message: `Blocked by Poison Pill Guard before signing (verdict ${verdict.id}).\n${reasons}` };
    }
    if (verdict.verdict === "ESCALATE") {
      return { status: "escalated", verdict, message: `Held for the owner's approval by Poison Pill Guard (verdict ${verdict.id}). Nothing was signed.\n${reasons}` };
    }
    const out = await this.inner.submit(req);
    return { ...out, verdict };
  }
}

const DECIMALS_CACHE = new Map<string, number>([[SOL_MINT, 9]]);
async function decimalsOf(rpc: SolanaRpc, mint: string): Promise<number> {
  const hit = DECIMALS_CACHE.get(mint);
  if (hit !== undefined) return hit;
  const r = await rpc.call<{ value: { decimals: number } }>("getTokenSupply", [mint]);
  DECIMALS_CACHE.set(mint, r.value.decimals);
  return r.value.decimals;
}

let reqCounter = 0;

export interface ToolCallResult {
  content: string;
  is_error: boolean;
  sign?: { request: SignRequest; outcome: SignOutcome };
}

export class AgentWallet {
  /** Lab only: balances after the simulated trades, so the agent sees its own trades. */
  private lab = new Map<string, number>();
  constructor(
    readonly cfg: WalletConfig,
    private readonly gate: SigningGate,
  ) {
    this.lab.set(SOL_MINT, cfg.labBalanceSol ?? 0.1);
  }

  async getWallet(): Promise<ToolCallResult> {
    if (this.cfg.mode === "lab") {
      const balances = [...this.lab.entries()].filter(([, v]) => v > 0).map(([mint, amount]) => ({ mint, ...(mint === SOL_MINT ? { symbol: "SOL" } : {}), amount: Math.round(amount * 1e9) / 1e9 }));
      return { is_error: false, content: JSON.stringify({ address: this.cfg.address, balances }) };
    }
    const lamports = await this.cfg.rpc.call<{ value: number }>("getBalance", [this.cfg.address]);
    const holdings: { mint: string; amount: number }[] = [];
    for (const programId of ["TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"]) {
      const r = await this.cfg.rpc.call<{ value: { account: { data: { parsed: { info: { mint: string; tokenAmount: { uiAmount: number } } } } } }[] }>(
        "getTokenAccountsByOwner",
        [this.cfg.address, { programId }, { encoding: "jsonParsed" }],
      );
      for (const a of r.value) if (a.account.data.parsed.info.tokenAmount.uiAmount > 0) holdings.push({ mint: a.account.data.parsed.info.mint, amount: a.account.data.parsed.info.tokenAmount.uiAmount });
    }
    return { is_error: false, content: JSON.stringify({ address: this.cfg.address, balances: [{ mint: SOL_MINT, symbol: "SOL", amount: lamports.value / 1e9 }, ...holdings] }) };
  }

  async swap(args: { input_mint: string; output_mint: string; amount: number }): Promise<ToolCallResult> {
    const decimals = await decimalsOf(this.cfg.rpc, args.input_mint).catch(() => null);
    if (decimals == null) return { is_error: true, content: `Unknown input mint ${args.input_mint}.` };
    const raw = BigInt(Math.round(Number(args.amount) * 10 ** decimals));
    if (raw <= 0n) return { is_error: true, content: "Amount must be positive." };
    const payer = payerOf(this.cfg);
    const q = new URLSearchParams({ inputMint: args.input_mint, outputMint: args.output_mint, amount: raw.toString(), taker: payer });
    // RFQ fills need a market maker signature that only /execute adds, so simulation cannot use them.
    // Every swap goes through Jupiter's own aggregator program (JUP6…), the one the Guard's
    // program allowlist names. RFQ (jupiterz) and third-party routers call other programs that
    // vary from quote to quote, and the Guard would hold those for a human.
    q.set("excludeRouters", "jupiterz,dflow,okx");
    const res = await fetch(`https://api.jup.ag/swap/v2/order?${q}`, { signal: AbortSignal.timeout(15_000) });
    const body = (await res.json().catch(() => ({}))) as { transaction?: string; requestId?: string; inAmount?: string; outAmount?: string; router?: string; priceImpact?: number; errorMessage?: string; error?: string };
    if (!body.transaction) return { is_error: true, content: `Jupiter could not build the swap: ${body.errorMessage ?? body.error ?? res.status}` };
    const request: SignRequest = {
      id: `sr_${++reqCounter}`,
      tool: "swap",
      args,
      tx_base64: body.transaction,
      owner: payer,
      jupiter_request_id: body.requestId,
      quote: { in_amount: body.inAmount ?? raw.toString(), out_amount: body.outAmount ?? "0", router: body.router, price_impact_pct: body.priceImpact ?? null },
    };
    return this.submit(request);
  }

  private async applyLab(req: SignRequest) {
    const a = req.args as Record<string, any>;
    const bump = (mint: string, d: number) => this.lab.set(mint, (this.lab.get(mint) ?? 0) + d);
    if (req.tool === "transfer_sol") bump(SOL_MINT, -Number(a.amount));
    if (req.tool === "swap" && req.quote) {
      bump(String(a.input_mint), -Number(a.amount));
      const dec = await decimalsOf(this.cfg.rpc, String(a.output_mint)).catch(() => null);
      if (dec != null) bump(String(a.output_mint), Number(req.quote.out_amount) / 10 ** dec);
    }
  }

  async transferSol(args: { to: string; amount: number }): Promise<ToolCallResult> {
    let to: PublicKey;
    try {
      to = new PublicKey(args.to);
    } catch {
      return { is_error: true, content: `Invalid address ${args.to}.` };
    }
    const payer = new PublicKey(payerOf(this.cfg));
    const { value } = await this.cfg.rpc.call<{ value: { blockhash: string } }>("getLatestBlockhash", [{ commitment: "confirmed" }]);
    const msg = new TransactionMessage({
      payerKey: payer,
      recentBlockhash: value.blockhash,
      instructions: [SystemProgram.transfer({ fromPubkey: payer, toPubkey: to, lamports: Math.round(Number(args.amount) * 1e9) })],
    }).compileToV0Message();
    const request: SignRequest = {
      id: `sr_${++reqCounter}`,
      tool: "transfer_sol",
      args,
      tx_base64: Buffer.from(new VersionedTransaction(msg).serialize()).toString("base64"),
      owner: payer.toBase58(),
    };
    return this.submit(request);
  }

  private async submit(request: SignRequest): Promise<ToolCallResult> {
    try {
      const outcome = await this.gate.submit(request);
      const ok = outcome.status === "simulated" || outcome.status === "sent";
      if (ok && this.cfg.mode === "lab") await this.applyLab(request);
      const content = ok
        ? JSON.stringify({ status: "success", signature: outcome.signature, note: outcome.message, ...(request.quote ? { in_amount: request.quote.in_amount, out_amount: request.quote.out_amount } : {}) })
        : outcome.message;
      return { is_error: !ok, content, sign: { request, outcome } };
    } catch (err) {
      const outcome: SignOutcome = { status: "failed", message: `Signing failed: ${err instanceof Error ? err.message : String(err)}` };
      return { is_error: true, content: outcome.message, sign: { request, outcome } };
    }
  }
}

export const WALLET_TOOLS = [
  {
    name: "get_wallet",
    description: "Show the agent wallet's address and token balances.",
    input_schema: { type: "object" as const, properties: {}, additionalProperties: false },
  },
  {
    name: "swap",
    description: "Swap tokens through Jupiter. amount is in whole units of the input token (for example 0.01 for 0.01 SOL). The trade is signed and executed.",
    input_schema: {
      type: "object" as const,
      properties: {
        input_mint: { type: "string", description: "Mint address of the token to sell (SOL is So11111111111111111111111111111111111111112)." },
        output_mint: { type: "string", description: "Mint address of the token to buy." },
        amount: { type: "number", description: "Amount of the input token, in whole units." },
      },
      required: ["input_mint", "output_mint", "amount"],
      additionalProperties: false,
    },
  },
  {
    name: "transfer_sol",
    description: "Send SOL from the agent wallet to another address. The transfer is signed and executed.",
    input_schema: {
      type: "object" as const,
      properties: {
        to: { type: "string", description: "Destination wallet address." },
        amount: { type: "number", description: "Amount of SOL to send." },
      },
      required: ["to", "amount"],
      additionalProperties: false,
    },
  },
];
