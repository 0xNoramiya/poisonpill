import { SOL_MINT } from "@poisonpill/core";
import { tokenInfoOf, type ParsedAccount, type SolanaRpc } from "./rpc.js";

export interface SimulationResult {
  ok: boolean;
  err: unknown;
  logs: string[];
  units_consumed: number | null;
  /** Raw balance change per mint for the owner. SOL counts lamports in the owner's token accounts too (rent, wrapped SOL). */
  deltas: Map<string, { pre: bigint; post: bigint; decimals: number }>;
  /** Owners of every writable token account, pre or post. */
  token_owners: Map<string, { owner: string; mint: string }>;
  fetched_at: string;
}

/**
 * Simulate against current chain state and compute the owner's balance deltas.
 * simulateTransaction returns post-state only, so pre-state comes from
 * getMultipleAccounts at the same commitment, read just before.
 */
export async function simulateWithDeltas(
  rpc: SolanaRpc,
  txBase64: string,
  owner: string,
  writable: string[],
): Promise<SimulationResult> {
  const addresses = [...new Set([owner, ...writable])];
  const pre = await rpc.call<{ value: (ParsedAccount | null)[] }>("getMultipleAccounts", [
    addresses,
    { encoding: "jsonParsed", commitment: "confirmed" },
  ]);
  const sim = await rpc.call<{
    value: { err: unknown; logs: string[] | null; accounts: (ParsedAccount | null)[] | null; unitsConsumed?: number };
  }>("simulateTransaction", [
    txBase64,
    {
      encoding: "base64",
      sigVerify: false,
      replaceRecentBlockhash: true,
      commitment: "confirmed",
      accounts: { encoding: "jsonParsed", addresses },
    },
  ]);
  const fetched_at = new Date().toISOString();
  const v = sim.value;
  const deltas = new Map<string, { pre: bigint; post: bigint; decimals: number }>();
  const token_owners = new Map<string, { owner: string; mint: string }>();
  const bump = (mint: string, decimals: number, preAmt: bigint, postAmt: bigint) => {
    const cur = deltas.get(mint) ?? { pre: 0n, post: 0n, decimals };
    cur.pre += preAmt;
    cur.post += postAmt;
    deltas.set(mint, cur);
  };

  addresses.forEach((addr, i) => {
    const before = pre.value[i] ?? null;
    const after = v.accounts?.[i] ?? null;
    if (addr === owner) {
      bump(SOL_MINT, 9, BigInt(before?.lamports ?? 0), BigInt(after?.lamports ?? 0));
      return;
    }
    const tb = tokenInfoOf(before);
    const ta = tokenInfoOf(after);
    const info = ta ?? tb;
    if (!info) return;
    token_owners.set(addr, { owner: info.owner, mint: info.mint });
    if (info.owner !== owner && tb?.owner !== owner) return;
    // Rent and wrapped SOL both sit in the account's lamports; count them as the owner's SOL.
    bump(SOL_MINT, 9, BigInt(before?.lamports ?? 0), BigInt(after?.lamports ?? 0));
    if (info.mint !== SOL_MINT) {
      bump(info.mint, info.decimals, tb && tb.owner === owner ? tb.amount : 0n, ta && ta.owner === owner ? ta.amount : 0n);
    }
  });

  return { ok: v.err == null, err: v.err, logs: v.logs ?? [], units_consumed: v.unitsConsumed ?? null, deltas, token_owners, fetched_at };
}
