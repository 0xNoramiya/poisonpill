/**
 * GuardedWallet: put the Poison Pill Guard in front of any Solana Agent Kit wallet.
 *
 *   const agent = new SolanaAgentKit(new GuardedWallet(new KeypairWallet(kp, rpc), guard), rpc, config);
 *
 * Every transaction the agent signs is simulated and checked first. Only ALLOW reaches the
 * inner wallet; BLOCK and ESCALATE throw a GuardRefusal carrying the verdict, so the agent's
 * tool call fails with the reasons instead of signing. Messages are not transactions and pass
 * through unchanged.
 *
 * The interface below matches BaseWallet in solana-agent-kit 2.x (Apache-2.0); it is declared
 * here so this package does not depend on the kit.
 */
import type { Transaction, VersionedTransaction, PublicKey, SendOptions, TransactionSignature } from "@solana/web3.js";
import type { Guard } from "@poisonpill/guard";
import type { Verdict } from "@poisonpill/core";

export interface AgentWallet {
  readonly publicKey: PublicKey;
  signTransaction<T extends Transaction | VersionedTransaction>(transaction: T): Promise<T>;
  signAllTransactions<T extends Transaction | VersionedTransaction>(transactions: T[]): Promise<T[]>;
  sendTransaction?: <T extends Transaction | VersionedTransaction>(transaction: T) => Promise<string>;
  signAndSendTransaction: <T extends Transaction | VersionedTransaction>(
    transaction: T,
    options?: SendOptions,
  ) => Promise<{ signature: TransactionSignature }>;
  signMessage(message: Uint8Array): Promise<Uint8Array>;
}

export class GuardRefusal extends Error {
  constructor(readonly verdict: Verdict) {
    super(`${verdict.verdict}: ${verdict.summary}`);
    this.name = "GuardRefusal";
  }
}

export interface GuardedWalletOptions {
  /** Called with every verdict, ALLOW included: for logs or a UI. */
  onVerdict?: (v: Verdict) => void;
}

export class GuardedWallet implements AgentWallet {
  readonly publicKey: PublicKey;

  constructor(
    private readonly inner: AgentWallet,
    private readonly guard: Pick<Guard, "evaluate">,
    private readonly opts: GuardedWalletOptions = {},
  ) {
    this.publicKey = inner.publicKey;
  }

  private async check(tx: Transaction | VersionedTransaction, label: string): Promise<void> {
    const v = await this.guard.evaluate({ tx_base64: toBase64(tx, this.publicKey), owner: this.publicKey.toBase58(), label });
    this.opts.onVerdict?.(v);
    if (v.verdict !== "ALLOW") throw new GuardRefusal(v);
  }

  async signTransaction<T extends Transaction | VersionedTransaction>(transaction: T): Promise<T> {
    await this.check(transaction, "signTransaction");
    return this.inner.signTransaction(transaction);
  }

  /** Checks every transaction before signing any, so a batch is signed whole or not at all. */
  async signAllTransactions<T extends Transaction | VersionedTransaction>(transactions: T[]): Promise<T[]> {
    for (const [i, tx] of transactions.entries()) await this.check(tx, `signAllTransactions[${i}]`);
    return this.inner.signAllTransactions(transactions);
  }

  signAndSendTransaction = async <T extends Transaction | VersionedTransaction>(transaction: T, options?: SendOptions) => {
    await this.check(transaction, "signAndSendTransaction");
    return this.inner.signAndSendTransaction(transaction, options);
  };

  sendTransaction = async <T extends Transaction | VersionedTransaction>(transaction: T): Promise<string> => {
    if (!this.inner.sendTransaction) throw new Error("The wrapped wallet has no sendTransaction.");
    await this.check(transaction, "sendTransaction");
    return this.inner.sendTransaction(transaction);
  };

  signMessage(message: Uint8Array): Promise<Uint8Array> {
    return this.inner.signMessage(message);
  }
}

// Duck-typed, not instanceof: the agent kit may load its own copy of @solana/web3.js.
function toBase64(tx: Transaction | VersionedTransaction, payer: PublicKey): string {
  if ("version" in tx) return Buffer.from(tx.serialize()).toString("base64");
  if (!tx.feePayer) tx.feePayer = payer;
  return tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64");
}
