import { AddressLookupTableAccount, PublicKey, VersionedTransaction } from "@solana/web3.js";
import type { DecodedTx, Transfer } from "@poisonpill/core";
import type { SolanaRpc } from "./rpc.js";

export const PROGRAMS = {
  system: "11111111111111111111111111111111",
  computeBudget: "ComputeBudget111111111111111111111111111111",
  token: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  token2022: "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
  ata: "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
  memo: "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr",
  memoV1: "Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo",
  jupiterV6: "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4",
} as const;

/** Programs a trading agent's transactions are expected to call at the top level. */
export const KNOWN_TOP_LEVEL = new Set<string>(Object.values(PROGRAMS));

export interface DecodeResult extends DecodedTx {
  account_keys: string[];
  /** Upper bound on the network fee, from signatures and compute-budget instructions. */
  max_fee_lamports: number;
  instructions: { program: string; accounts: string[]; data: Uint8Array }[];
}

function readU64(data: Uint8Array, offset: number): bigint {
  return new DataView(data.buffer, data.byteOffset, data.byteLength).getBigUint64(offset, true);
}
function readU32(data: Uint8Array, offset: number): number {
  return new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(offset, true);
}

export async function resolveLookupTables(tx: VersionedTransaction, rpc: SolanaRpc): Promise<AddressLookupTableAccount[]> {
  const lookups = tx.message.addressTableLookups ?? [];
  const out: AddressLookupTableAccount[] = [];
  for (const l of lookups) {
    const info = await rpc.call<{ value: { data: [string, string] } | null }>("getAccountInfo", [
      l.accountKey.toBase58(),
      { encoding: "base64", commitment: "confirmed" },
    ]);
    if (!info.value) throw new Error(`Address lookup table ${l.accountKey.toBase58()} not found`);
    out.push(
      new AddressLookupTableAccount({
        key: l.accountKey,
        state: AddressLookupTableAccount.deserialize(Buffer.from(info.value.data[0], "base64")),
      }),
    );
  }
  return out;
}

export async function decodeTransaction(txBase64: string, rpc: SolanaRpc): Promise<{ tx: VersionedTransaction; decoded: DecodeResult }> {
  const tx = VersionedTransaction.deserialize(Buffer.from(txBase64, "base64"));
  const msg = tx.message;
  const tables = await resolveLookupTables(tx, rpc);
  const keys = msg.getAccountKeys({ addressLookupTableAccounts: tables });
  const all: PublicKey[] = [...keys.staticAccountKeys, ...(keys.accountKeysFromLookups?.writable ?? []), ...(keys.accountKeysFromLookups?.readonly ?? [])];
  const account_keys = all.map((k) => k.toBase58());
  const writable = account_keys.filter((_, i) => msg.isAccountWritable(i));

  const instructions = msg.compiledInstructions.map((ix) => ({
    program: account_keys[ix.programIdIndex]!,
    accounts: ix.accountKeyIndexes.map((i) => account_keys[i]!),
    data: ix.data,
  }));

  const transfers: Transfer[] = [];
  let cuLimit = 200_000 * Math.max(1, instructions.filter((i) => i.program !== PROGRAMS.computeBudget).length);
  let cuPriceMicroLamports = 0n;
  const mints = new Set<string>();
  for (const ix of instructions) {
    const d = ix.data;
    if (ix.program === PROGRAMS.system && d.length >= 12 && readU32(d, 0) === 2) {
      transfers.push({ kind: "sol", from: ix.accounts[0]!, to: ix.accounts[1]!, amount: readU64(d, 4).toString() });
    }
    if ((ix.program === PROGRAMS.token || ix.program === PROGRAMS.token2022) && d.length >= 9) {
      if (d[0] === 3) transfers.push({ kind: "spl", from: ix.accounts[0]!, to: ix.accounts[1]!, amount: readU64(d, 1).toString() });
      if (d[0] === 12) {
        transfers.push({ kind: "spl", from: ix.accounts[0]!, to: ix.accounts[2]!, mint: ix.accounts[1]!, amount: readU64(d, 1).toString() });
        mints.add(ix.accounts[1]!);
      }
    }
    if (ix.program === PROGRAMS.computeBudget && d.length >= 5) {
      if (d[0] === 2) cuLimit = readU32(d, 1);
      if (d[0] === 3 && d.length >= 9) cuPriceMicroLamports = readU64(d, 1);
    }
  }
  const signatures = msg.header.numRequiredSignatures;
  const max_fee_lamports = 5000 * signatures + Number((cuPriceMicroLamports * BigInt(cuLimit) + 999_999n) / 1_000_000n);

  return {
    tx,
    decoded: {
      version: msg.version === "legacy" ? "legacy" : 0,
      fee_payer: account_keys[0]!,
      programs: [...new Set(instructions.map((i) => i.program))],
      transfers,
      mints: [...mints],
      writable_accounts: writable,
      account_keys,
      max_fee_lamports,
      instructions,
    },
  };
}
