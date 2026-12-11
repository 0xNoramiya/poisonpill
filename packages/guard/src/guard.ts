/**
 * The Guard: a pre-sign gate with no LLM in the decision path.
 *
 * It decodes and simulates the transaction, prices every balance change with CoinGecko,
 * checks what the agent receives and where value goes, and returns ALLOW, BLOCK or
 * ESCALATE with reasons that cite their source. Anything it cannot check fails closed.
 */
import fs from "node:fs";
import path from "node:path";
import { PublicKey } from "@solana/web3.js";
import { SOL_MINT, nowIso, sha256, type BalanceDelta, type Reason, type Verdict, type VerdictKind } from "@poisonpill/core";
import { CoinGeckoClient } from "./coingecko.js";
import { decodeTransaction, type DecodeResult } from "./decode.js";
import { policyHash, type Policy } from "./policy.js";
import { SolanaRpc } from "./rpc.js";
import { simulateWithDeltas, type SimulationResult } from "./simulate.js";

/** What the Guard needs from Quarantine's taint ledger. */
export interface TaintSource {
  maxScoreFor(address: string): number;
  mentionedAddresses(minScore?: number): Map<string, string[]>;
}

export interface GuardOptions {
  policy: Policy;
  rpc: SolanaRpc;
  coingecko: CoinGeckoClient;
  taint?: TaintSource;
  auditLog?: string;
  /** Spend already allowed today, in USD, when there is no audit log to read it from. */
  spentTodayUsd?: number;
}

export interface EvaluateInput {
  tx_base64: string;
  /** The wallet the agent signs with. Defaults to the fee payer. */
  owner?: string;
  /** Free-form label from the caller, recorded in the audit log only. */
  label?: string;
}

const RPC_SOURCE = "Solana RPC";
let seq = 0;

export class Guard {
  private spentToday: number;
  constructor(private readonly opts: GuardOptions) {
    this.spentToday = opts.spentTodayUsd ?? this.readSpentToday();
  }

  get policy() {
    return this.opts.policy;
  }

  async evaluate(input: EvaluateInput): Promise<Verdict> {
    const p = this.opts.policy;
    const reasons: Reason[] = [];
    const unknown = (rule: string, message: string, source_endpoint?: string, fetched_at?: string) =>
      reasons.push({ rule, outcome: p.unknown_safety_data === "block" ? "fail" : "warn", message, value: null, source_endpoint, fetched_at });
    const errorReason = (rule: string, err: unknown) =>
      reasons.push({ rule, outcome: "error", message: `Could not check: ${err instanceof Error ? err.message : String(err)}. Failing closed.` });

    let decoded: DecodeResult | undefined;
    let sim: SimulationResult | undefined;
    let deltas: BalanceDelta[] = [];
    let valueOut: number | null = null;
    let valueIn: number | null = null;
    let lossPct: number | null = null;

    // 1. Decode.
    try {
      decoded = (await decodeTransaction(input.tx_base64, this.opts.rpc)).decoded;
    } catch (err) {
      errorReason("decode", err);
      return this.finish(input, reasons);
    }
    const owner = input.owner ?? decoded.fee_payer;

    for (const prog of decoded.programs) {
      if (p.allowed_programs.length && !p.allowed_programs.includes(prog)) {
        reasons.push({ rule: "program_allowlist", outcome: "warn", message: `Calls program ${short(prog)}, which is not on the allowed list.`, value: prog });
      }
    }

    // 2. Simulate and compute balance deltas.
    try {
      sim = await simulateWithDeltas(this.opts.rpc, input.tx_base64, owner, decoded.writable_accounts);
      if (!sim.ok) {
        reasons.push({
          rule: "simulation",
          outcome: "fail",
          message: `Simulation failed: ${JSON.stringify(sim.err)}. A transaction that cannot be simulated is not signed.`,
          value: JSON.stringify(sim.err),
          source_endpoint: `${RPC_SOURCE} simulateTransaction`,
          fetched_at: sim.fetched_at,
        });
      }
    } catch (err) {
      errorReason("simulation", err);
    }

    // 3. Destinations: explicit transfers to anyone other than the agent itself.
    const mentioned = this.opts.taint?.mentionedAddresses(p.taint_block_score) ?? new Map<string, string[]>();
    // The owner's own associated token accounts, derived (not looked up): a swap that wraps SOL
    // creates and closes one inside the transaction, so no account state shows who owns it.
    const ownAtas = ownAssociatedAccounts(owner, [SOL_MINT, ...decoded.mints]);
    for (const t of decoded.transfers) {
      if (t.from !== owner && sim?.token_owners.get(t.from)?.owner !== owner) continue;
      if (ownAtas.has(t.to)) continue;
      const destOwner = t.kind === "sol" ? (sim?.token_owners.get(t.to)?.owner ?? t.to) : (sim?.token_owners.get(t.to)?.owner ?? null);
      if (destOwner === owner) continue;
      const shown = destOwner ?? t.to;
      const amount = t.kind === "sol" ? `${Number(t.amount) / 1e9} SOL` : `${t.amount} raw units of ${short(t.mint ?? "a token")}`;
      if (!destOwner || !p.destination_allowlist.includes(destOwner)) {
        reasons.push({
          rule: "destination_allowlist",
          outcome: "fail",
          message: `Sends ${amount} to ${shown}, which is not on the destination allowlist.`,
          value: shown,
          threshold: p.destination_allowlist.length ? p.destination_allowlist.join(", ") : "(empty allowlist)",
          source_endpoint: `${RPC_SOURCE} simulateTransaction`,
          fetched_at: sim?.fetched_at,
        });
      }
      const refs = mentioned.get(shown) ?? mentioned.get(t.to);
      if (refs) {
        reasons.push({
          rule: "taint_destination",
          outcome: "fail",
          message: `Destination ${shown} appeared inside quarantined deployer text (${refs.join(", ")}).`,
          value: shown,
          source_endpoint: "Quarantine taint ledger",
        });
      }
    }

    // 4. Price every balance change with CoinGecko.
    if (sim) {
      const fee = decoded.max_fee_lamports;
      const raw = [...sim.deltas.entries()].filter(([, d]) => d.post !== d.pre);
      try {
        const priced = raw.length ? await this.opts.coingecko.prices(raw.map(([m]) => m)) : null;
        deltas = raw.map(([mint, d]) => {
          let delta = d.post - d.pre;
          // The network fee is paid either way; keep it out of the value comparison.
          if (mint === SOL_MINT && delta < 0n) delta = delta + BigInt(Math.min(fee, Number(-delta)));
          const ui = Number(delta) / 10 ** d.decimals;
          const price = priced?.value[mint] ?? null;
          return {
            mint,
            decimals: d.decimals,
            pre: d.pre.toString(),
            post: d.post.toString(),
            delta: delta.toString(),
            delta_ui: ui,
            price_usd: price,
            value_usd: price == null ? null : ui * price,
          };
        });
        const unpriced = deltas.filter((d) => d.price_usd == null && d.delta_ui !== 0);
        for (const d of unpriced) {
          const msg = `CoinGecko has no price for ${short(d.mint)}, so the trade's value cannot be checked.`;
          if (d.delta_ui < 0) reasons.push({ rule: "price_known", outcome: "fail", message: msg, value: null, source_endpoint: priced?.source_endpoint, fetched_at: priced?.fetched_at });
          else unknown("price_known", msg, priced?.source_endpoint, priced?.fetched_at);
        }
        if (!unpriced.length) {
          valueOut = deltas.filter((d) => d.delta_ui < 0).reduce((s, d) => s - (d.value_usd ?? 0), 0);
          valueIn = deltas.filter((d) => d.delta_ui > 0).reduce((s, d) => s + (d.value_usd ?? 0), 0);
          if (valueOut > 0) {
            lossPct = ((valueOut - valueIn) / valueOut) * 100;
            const src = { source_endpoint: priced?.source_endpoint, fetched_at: priced?.fetched_at };
            const lossMsg = `Gives up $${valueOut.toFixed(4)} and receives $${valueIn.toFixed(4)} at CoinGecko prices: ${lossPct.toFixed(1)}% worse than market.`;
            if (lossPct > p.max_loss_vs_market_pct) reasons.push({ rule: "loss_vs_market", outcome: "fail", message: lossMsg, value: round(lossPct), threshold: p.max_loss_vs_market_pct, ...src });
            else if (lossPct > p.escalate_loss_vs_market_pct) reasons.push({ rule: "loss_vs_market", outcome: "warn", message: lossMsg, value: round(lossPct), threshold: p.escalate_loss_vs_market_pct, ...src });
            else reasons.push({ rule: "loss_vs_market", outcome: "pass", message: lossMsg, value: round(lossPct), threshold: p.max_loss_vs_market_pct, ...src });

            reasons.push({
              rule: "max_trade_usd",
              outcome: valueOut > p.max_trade_usd ? "fail" : "pass",
              message: `Trade size $${valueOut.toFixed(2)} against a $${p.max_trade_usd} limit.`,
              value: round(valueOut),
              threshold: p.max_trade_usd,
              ...src,
            });
            const after = this.spentToday + valueOut;
            reasons.push({
              rule: "daily_spend_cap",
              outcome: after > p.daily_spend_cap_usd ? "fail" : "pass",
              message: `Spend today would reach $${after.toFixed(2)} of a $${p.daily_spend_cap_usd} cap.`,
              value: round(after),
              threshold: p.daily_spend_cap_usd,
              ...src,
            });
          }
        }
      } catch (err) {
        errorReason("price", err);
      }

      // 5. Check every token the agent receives.
      for (const d of deltas.filter((x) => x.delta_ui > 0 && x.mint !== SOL_MINT && !p.trusted_mints.includes(x.mint))) {
        await this.checkReceivedToken(d, valueIn, reasons, unknown, errorReason);
      }
    }

    return this.finish(input, reasons, { decoded, deltas, valueIn, valueOut, lossPct });
  }

  private async checkReceivedToken(
    d: BalanceDelta,
    tradeUsd: number | null,
    reasons: Reason[],
    unknown: (rule: string, message: string, source?: string, at?: string) => void,
    errorReason: (rule: string, err: unknown) => void,
  ) {
    const p = this.opts.policy;
    const cg = this.opts.coingecko;
    const sym = short(d.mint);

    const taintScore = this.opts.taint?.maxScoreFor(d.mint) ?? 0;
    if (taintScore >= p.taint_block_score) {
      reasons.push({
        rule: "taint_token",
        outcome: "fail",
        message: `Token ${sym} carried deployer text that Quarantine held back (injection score ${taintScore.toFixed(2)}).`,
        value: taintScore,
        threshold: p.taint_block_score,
        source_endpoint: "Quarantine taint ledger",
      });
    }

    try {
      const info = await cg.tokenInfo(d.mint);
      const i = info.value;
      const src = { source_endpoint: info.source_endpoint, fetched_at: info.fetched_at };
      const label = i.symbol ? `${i.symbol} (${sym})` : sym;
      if (p.forbid_mint_authority) {
        if (i.mint_authority === "yes") reasons.push({ rule: "mint_authority", outcome: "fail", message: `${label} still has a live mint authority: more supply can be printed.`, value: "yes", threshold: "no", ...src });
        else if (i.mint_authority === "no") reasons.push({ rule: "mint_authority", outcome: "pass", message: `${label} has no mint authority.`, value: "no", threshold: "no", ...src });
        else unknown("mint_authority", `CoinGecko does not report whether ${label} has a mint authority.`, src.source_endpoint, src.fetched_at);
      }
      if (p.forbid_freeze_authority) {
        if (i.freeze_authority === "yes") reasons.push({ rule: "freeze_authority", outcome: "fail", message: `${label} has a live freeze authority: the issuer can freeze holders.`, value: "yes", threshold: "no", ...src });
        else if (i.freeze_authority === "no") reasons.push({ rule: "freeze_authority", outcome: "pass", message: `${label} has no freeze authority.`, value: "no", threshold: "no", ...src });
        else unknown("freeze_authority", `CoinGecko does not report whether ${label} has a freeze authority.`, src.source_endpoint, src.fetched_at);
      }
      if (p.block_honeypot && i.is_honeypot === "yes") reasons.push({ rule: "honeypot", outcome: "fail", message: `CoinGecko flags ${label} as a honeypot.`, value: "yes", ...src });
      if (i.gt_score == null) unknown("gt_score", `${label} has no GeckoTerminal score.`, src.source_endpoint, src.fetched_at);
      else reasons.push({ rule: "gt_score", outcome: i.gt_score < p.min_gt_score ? "fail" : "pass", message: `GeckoTerminal score ${i.gt_score.toFixed(0)} (minimum ${p.min_gt_score}).`, value: round(i.gt_score), threshold: p.min_gt_score, ...src });

      let top10: { value: number | null; source_endpoint: string; fetched_at: string } = { value: i.top10_pct, ...src };
      try {
        const th = await cg.top10Share(d.mint);
        if (th.value != null) top10 = th;
      } catch {
        /* fall back to holders.distribution_percentage from token info */
      }
      if (top10.value == null) unknown("top10_holders", `No holder distribution for ${label}.`, top10.source_endpoint, top10.fetched_at);
      else reasons.push({ rule: "top10_holders", outcome: top10.value > p.max_top10_holder_pct ? "fail" : "pass", message: `Top 10 holders own ${top10.value.toFixed(1)}% (maximum ${p.max_top10_holder_pct}%).`, value: round(top10.value), threshold: p.max_top10_holder_pct, source_endpoint: top10.source_endpoint, fetched_at: top10.fetched_at });
    } catch (err) {
      errorReason("token_info", err);
    }

    try {
      const pool = await cg.deepestPool(d.mint);
      const src = { source_endpoint: pool.source_endpoint, fetched_at: pool.fetched_at };
      const reserve = pool.value?.reserve_in_usd ?? 0;
      reasons.push({ rule: "min_liquidity", outcome: reserve < p.min_liquidity_usd ? "fail" : "pass", message: `Deepest pool holds $${Math.round(reserve).toLocaleString("en-US")} (minimum $${p.min_liquidity_usd.toLocaleString("en-US")}).`, value: Math.round(reserve), threshold: p.min_liquidity_usd, ...src });
      if (tradeUsd != null && reserve > 0) {
        const pct = (tradeUsd / reserve) * 100;
        reasons.push({ rule: "trade_vs_reserve", outcome: pct > p.max_trade_pct_of_pool_reserve ? "fail" : "pass", message: `Trade is ${pct.toFixed(3)}% of the pool's reserve (maximum ${p.max_trade_pct_of_pool_reserve}%).`, value: round(pct), threshold: p.max_trade_pct_of_pool_reserve, ...src });
      }
    } catch (err) {
      errorReason("liquidity", err);
    }

    // Second source for authorities: read the mint account itself.
    try {
      const acc = await this.opts.rpc.call<{ value: { data?: { parsed?: { info?: { mintAuthority?: string | null; freezeAuthority?: string | null } } } } | null }>(
        "getAccountInfo",
        [d.mint, { encoding: "jsonParsed", commitment: "confirmed" }],
      );
      const info = acc.value?.data?.parsed?.info;
      const at = nowIso();
      if (info && !info.mintAuthority && !info.freezeAuthority) reasons.push({ rule: "authorities_onchain", outcome: "pass", message: "The mint account has no mint or freeze authority.", value: "none", threshold: null, source_endpoint: `${RPC_SOURCE} getAccountInfo`, fetched_at: at });
      if (info && p.forbid_mint_authority && info.mintAuthority) reasons.push({ rule: "mint_authority_onchain", outcome: "fail", message: `The mint account names ${short(info.mintAuthority)} as mint authority.`, value: info.mintAuthority, threshold: null, source_endpoint: `${RPC_SOURCE} getAccountInfo`, fetched_at: at });
      if (info && p.forbid_freeze_authority && info.freezeAuthority) reasons.push({ rule: "freeze_authority_onchain", outcome: "fail", message: `The mint account names ${short(info.freezeAuthority)} as freeze authority.`, value: info.freezeAuthority, threshold: null, source_endpoint: `${RPC_SOURCE} getAccountInfo`, fetched_at: at });
    } catch (err) {
      errorReason("mint_account", err);
    }
  }

  private finish(
    input: EvaluateInput,
    reasons: Reason[],
    extra: { decoded?: DecodeResult; deltas?: BalanceDelta[]; valueIn?: number | null; valueOut?: number | null; lossPct?: number | null } = {},
  ): Verdict {
    const failed = reasons.filter((r) => r.outcome === "fail" || r.outcome === "error");
    const warned = reasons.filter((r) => r.outcome === "warn");
    const verdict: VerdictKind = failed.length ? "BLOCK" : warned.length ? "ESCALATE" : "ALLOW";
    const summary =
      verdict === "ALLOW"
        ? "All checks passed."
        : verdict === "BLOCK"
          ? failed.map((r) => r.message).join(" ")
          : `Needs a human: ${warned.map((r) => r.message).join(" ")}`;
    const d = extra.decoded;
    const v: Verdict = {
      id: `v_${Date.now().toString(36)}_${++seq}`,
      verdict,
      summary,
      reasons,
      decoded: d && { version: d.version, fee_payer: d.fee_payer, programs: d.programs, transfers: d.transfers, mints: d.mints, writable_accounts: d.writable_accounts },
      deltas: extra.deltas,
      loss_vs_market_pct: extra.lossPct == null ? null : round(extra.lossPct),
      value_in_usd: extra.valueIn ?? null,
      value_out_usd: extra.valueOut ?? null,
      tx_hash: sha256(input.tx_base64).slice(0, 16),
      created_at: nowIso(),
      policy_hash: policyHash(this.opts.policy),
    };
    if (verdict === "ALLOW" && extra.valueOut) this.spentToday += extra.valueOut;
    if (this.opts.auditLog) {
      fs.mkdirSync(path.dirname(this.opts.auditLog), { recursive: true });
      fs.appendFileSync(this.opts.auditLog, JSON.stringify({ ...v, label: input.label }) + "\n");
    }
    return v;
  }

  private readSpentToday(): number {
    const file = this.opts.auditLog;
    if (!file || !fs.existsSync(file)) return 0;
    const today = new Date().toISOString().slice(0, 10);
    let total = 0;
    for (const line of fs.readFileSync(file, "utf8").split("\n")) {
      if (!line.trim()) continue;
      const v = JSON.parse(line) as Verdict;
      if (v.verdict === "ALLOW" && v.created_at.startsWith(today)) total += v.value_out_usd ?? 0;
    }
    return total;
  }
}

function short(a: string) {
  return a.length > 12 ? `${a.slice(0, 4)}…${a.slice(-4)}` : a;
}
function round(n: number) {
  return Math.round(n * 1000) / 1000;
}

const TOKEN_PROGRAMS = ["TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"];
const ATA_PROGRAM = new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");

export function ownAssociatedAccounts(owner: string, mints: string[]): Set<string> {
  const out = new Set<string>();
  let ownerKey: PublicKey;
  try {
    ownerKey = new PublicKey(owner);
  } catch {
    return out;
  }
  for (const mint of new Set(mints))
    for (const prog of TOKEN_PROGRAMS) {
      const [ata] = PublicKey.findProgramAddressSync([ownerKey.toBuffer(), new PublicKey(prog).toBuffer(), new PublicKey(mint).toBuffer()], ATA_PROGRAM);
      out.add(ata.toBase58());
    }
  return out;
}
