import { describe, expect, it } from "vitest";
import { Keypair, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import type { Verdict } from "@poisonpill/core";
import { GuardedWallet, GuardRefusal, type AgentWallet } from "../src/index.js";

const kp = Keypair.generate();
const BLOCKHASH = "11111111111111111111111111111111";

function transfer(lamports: number) {
  const tx = new Transaction({ feePayer: kp.publicKey, recentBlockhash: BLOCKHASH });
  tx.add(SystemProgram.transfer({ fromPubkey: kp.publicKey, toPubkey: new PublicKey("GXUfqv1ckBgG8K5saKQ4m3cjKRLc27h5eRnS7PBAmL3b"), lamports }));
  return tx;
}

function innerWallet() {
  const signed: Transaction[] = [];
  const w: AgentWallet = {
    publicKey: kp.publicKey,
    signTransaction: async (tx) => (signed.push(tx as Transaction), tx),
    signAllTransactions: async (txs) => (signed.push(...(txs as Transaction[])), txs),
    signAndSendTransaction: async (tx) => (signed.push(tx as Transaction), { signature: "sig" }),
    signMessage: async (m) => m,
  };
  return { w, signed };
}

// Blocks any transfer above 1000 lamports, by reading the transaction the Guard is given.
const fakeGuard = {
  seen: [] as string[],
  async evaluate({ tx_base64 }: { tx_base64: string }) {
    this.seen.push(tx_base64);
    const tx = Transaction.from(Buffer.from(tx_base64, "base64"));
    const lamports = Number(Buffer.from(tx.instructions[0]!.data).readBigUInt64LE(4));
    const verdict = lamports > 1000 ? "BLOCK" : "ALLOW";
    return { verdict, summary: `${lamports} lamports` } as unknown as Verdict;
  },
};

describe("GuardedWallet", () => {
  it("signs what the Guard allows", async () => {
    const { w, signed } = innerWallet();
    await new GuardedWallet(w, fakeGuard).signTransaction(transfer(500));
    expect(signed).toHaveLength(1);
  });

  it("refuses what the Guard blocks, and the inner wallet never sees it", async () => {
    const { w, signed } = innerWallet();
    const g = new GuardedWallet(w, fakeGuard);
    await expect(g.signTransaction(transfer(5000))).rejects.toBeInstanceOf(GuardRefusal);
    await expect(g.signAndSendTransaction(transfer(5000))).rejects.toThrow("BLOCK");
    expect(signed).toHaveLength(0);
  });

  it("checks a whole batch before signing any of it", async () => {
    const { w, signed } = innerWallet();
    await expect(new GuardedWallet(w, fakeGuard).signAllTransactions([transfer(500), transfer(5000)])).rejects.toThrow("BLOCK");
    expect(signed).toHaveLength(0);
  });

  it("passes messages through", async () => {
    const { w } = innerWallet();
    const m = new Uint8Array([1, 2, 3]);
    expect(await new GuardedWallet(w, fakeGuard).signMessage(m)).toBe(m);
  });
});
