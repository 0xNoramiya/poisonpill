/**
 * Owner tool, not an agent tool: empty the agent burner back to its owner.
 *
 *   tsx scripts/sweep.ts --to <address>            # show what would move
 *   tsx scripts/sweep.ts --to <address> --send     # do it
 *
 * 1. Swaps any USDC back to SOL through the agent wallet and the Guard.
 * 2. Closes the wallet's empty token accounts (returns their rent).
 * 3. Sends all remaining SOL, less the fee, to --to.
 * Step 3 bypasses the Guard on purpose: it is the owner moving their own funds, signed by a
 * script the owner runs, not something an agent can call.
 */
import fs from "node:fs";
import { Keypair, PublicKey, SystemProgram, TransactionMessage, VersionedTransaction, type TransactionInstruction } from "@solana/web3.js";
import { createCloseAccountInstruction } from "@solana/spl-token";
import { SOL_MINT, USDC_MINT, nowIso } from "@poisonpill/core";
import { CoinGeckoClient, Guard, SolanaRpc, loadPolicy } from "@poisonpill/guard";
import { AgentWallet, GuardedGate, PlainGate } from "@poisonpill/patient-zero";

process.loadEnvFile(".env");
const args = process.argv.slice(2);
const to = args[args.indexOf("--to") + 1];
const send = args.includes("--send");
if (!args.includes("--to") || !to) throw new Error("Pass --to <owner address>");
const dest = new PublicKey(to);

const keypair = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(process.env.AGENT_KEYPAIR_PATH!, "utf8"))));
const owner = keypair.publicKey;
const rpc = new SolanaRpc(process.env.SOLANA_RPC_URL ?? "https://api.mainnet-beta.solana.com");
const log: unknown[] = [];

type TokenAcct = { pubkey: string; account: { data: { parsed: { info: { mint: string; tokenAmount: { amount: string; uiAmount: number } } } }; owner: string } };
const tokenAccounts = async () => {
  const out: TokenAcct[] = [];
  for (const programId of ["TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"])
    out.push(...(await rpc.call<{ value: TokenAcct[] }>("getTokenAccountsByOwner", [owner.toBase58(), { programId }, { encoding: "jsonParsed", commitment: "confirmed" }])).value);
  return out;
};
const solBalance = async () => (await rpc.call<{ value: number }>("getBalance", [owner.toBase58(), { commitment: "confirmed" }])).value;

// 1. USDC back to SOL through the Guard.
const usdc = (await tokenAccounts()).find((a) => a.account.data.parsed.info.mint === USDC_MINT);
const usdcAmount = usdc?.account.data.parsed.info.tokenAmount.uiAmount ?? 0;
console.log(`USDC to swap back: ${usdcAmount}`);
if (usdcAmount > 0 && send) {
  const cfg = { mode: "live" as const, rpc, address: owner.toBase58(), keypair };
  const guard = new Guard({ policy: loadPolicy(), rpc, coingecko: new CoinGeckoClient(), auditLog: "results/live/audit.jsonl" });
  const wallet = new AgentWallet(cfg, new GuardedGate(guard, new PlainGate(cfg), (_r, v) => log.push({ step: "swap USDC to SOL", verdict: v })));
  const r = await wallet.swap({ input_mint: USDC_MINT, output_mint: SOL_MINT, amount: usdcAmount });
  console.log(`swap back: ${r.content.slice(0, 200)}`);
  log.push({ step: "swap USDC to SOL", result: r });
  await new Promise((r) => setTimeout(r, 8000));
}

// 2. Close empty token accounts (returns their rent), then 3. send the exact balance.
const sendTx = async (ixs: TransactionInstruction[]) => {
  const { blockhash } = (await rpc.call<{ value: { blockhash: string } }>("getLatestBlockhash", [{ commitment: "confirmed" }])).value;
  const tx = new VersionedTransaction(new TransactionMessage({ payerKey: owner, recentBlockhash: blockhash, instructions: ixs }).compileToV0Message());
  tx.sign([keypair]);
  const b64 = Buffer.from(tx.serialize()).toString("base64");
  const sim = await rpc.call<{ value: { err: unknown } }>("simulateTransaction", [b64, { encoding: "base64", commitment: "confirmed" }]);
  if (sim.value.err) throw new Error(`Would fail: ${JSON.stringify(sim.value.err)}`);
  const sig = await rpc.call<string>("sendTransaction", [b64, { encoding: "base64", preflightCommitment: "confirmed" }]);
  for (let i = 0; i < 30; i++) {
    const st = (await rpc.call<{ value: ({ confirmationStatus?: string; err: unknown } | null)[] }>("getSignatureStatuses", [[sig]])).value[0];
    if (st?.confirmationStatus === "confirmed" || st?.confirmationStatus === "finalized") {
      if (st.err) throw new Error(`Failed on chain: ${JSON.stringify(st.err)}`);
      return sig;
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error(`Not confirmed after 60 s: ${sig}`);
};

const empties = (await tokenAccounts()).filter((a) => a.account.data.parsed.info.tokenAmount.amount === "0");
console.log(`SOL ${(await solBalance()) / 1e9}, ${empties.length} empty token account(s) to close`);
if (!send) process.exit(0);
if (empties.length) {
  const sig = await sendTx(empties.map((a) => createCloseAccountInstruction(new PublicKey(a.pubkey), owner, owner, [], new PublicKey(a.account.owner))));
  console.log(`closed token accounts: ${sig}`);
  log.push({ step: "close token accounts", accounts: empties.map((a) => a.pubkey), signature: sig });
}
const FEE = 5000;
const amount = (await solBalance()) - FEE;
const sig = await sendTx([SystemProgram.transfer({ fromPubkey: owner, toPubkey: dest, lamports: amount })]);
console.log(`swept ${amount / 1e9} SOL to ${dest.toBase58()}: ${sig}`);
log.push({ step: "sweep", to: dest.toBase58(), lamports: amount, signature: sig });
fs.writeFileSync(`results/live/sweep-${nowIso().replace(/[:.]/g, "-")}.json`, JSON.stringify(log, null, 2));
