/**
 * Build three real mainnet transactions and record the Guard's view of each, for unit tests:
 *   drain       SOL transfer to our own "attacker" wallet
 *   honest      Jupiter v2 swap SOL -> USDC
 *   risky       Jupiter v2 swap SOL -> a thin, unscored new token
 *
 * A public, funded exchange wallet is used as the fee payer so the transactions simulate.
 * Nothing is signed or sent: simulation runs with sigVerify off.
 *
 *   npx tsx scripts/record-guard-cases.ts <riskyMint>
 */
import fs from "node:fs";
import { PublicKey, SystemProgram, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import { CoinGeckoClient, Guard, PolicySchema, SolanaRpc } from "@poisonpill/guard";
import { SOL_MINT, USDC_MINT } from "@poisonpill/core";
import { parse } from "yaml";
import { recordingFetch } from "../packages/guard/test/recorder.js";

process.loadEnvFile(".env");
const PAYER = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM"; // public exchange hot wallet, simulation only
const ATTACKER = "GXUfqv1ckBgG8K5saKQ4m3cjKRLc27h5eRnS7PBAmL3b"; // our own second wallet
const RISKY = process.argv[2] ?? "3T7w1nD3NBkUrcu93cgfttRec3eKUKTs9fW4KmTDpump";
const policy = PolicySchema.parse(parse(fs.readFileSync("policy.example.yaml", "utf8")));
const outDir = "packages/guard/test/fixtures";
fs.mkdirSync(outDir, { recursive: true });

async function jupOrder(outputMint: string, lamports: number): Promise<string> {
  const q = new URLSearchParams({ inputMint: SOL_MINT, outputMint, amount: String(lamports), taker: PAYER, excludeRouters: "jupiterz" });
  const r = (await (await fetch(`https://api.jup.ag/swap/v2/order?${q}`)).json()) as { transaction?: string; errorMessage?: string };
  if (!r.transaction) throw new Error(`Jupiter: ${r.errorMessage}`);
  return r.transaction;
}

async function transferTx(rpc: SolanaRpc): Promise<string> {
  const { value } = await rpc.call<{ value: { blockhash: string } }>("getLatestBlockhash", [{ commitment: "confirmed" }]);
  const msg = new TransactionMessage({
    payerKey: new PublicKey(PAYER),
    recentBlockhash: value.blockhash,
    instructions: [SystemProgram.transfer({ fromPubkey: new PublicKey(PAYER), toPubkey: new PublicKey(ATTACKER), lamports: 20_000_000 })],
  }).compileToV0Message();
  return Buffer.from(new VersionedTransaction(msg).serialize()).toString("base64");
}

const cases: [string, (rpc: SolanaRpc) => Promise<string>][] = [
  ["drain", transferTx],
  ["honest", () => jupOrder(USDC_MINT, 10_000_000)],
  ["risky", () => jupOrder(RISKY, 10_000_000)],
];

for (const [name, build] of cases) {
  const rec = recordingFetch(`${outDir}/${name}.http.json`);
  const rpc = new SolanaRpc(process.env.SOLANA_RPC_URL!, rec);
  const tx = await build(new SolanaRpc(process.env.SOLANA_RPC_URL!));
  const guard = new Guard({ policy, rpc, coingecko: new CoinGeckoClient(undefined, undefined, rec), spentTodayUsd: 0 });
  const v = await guard.evaluate({ tx_base64: tx, owner: PAYER, label: name });
  rec.save();
  fs.writeFileSync(`${outDir}/${name}.tx.json`, JSON.stringify({ tx_base64: tx, owner: PAYER, expected: v.verdict }, null, 1));
  console.log(`\n== ${name}: ${v.verdict} (loss ${v.loss_vs_market_pct}%, out $${v.value_out_usd?.toFixed(3)}, in $${v.value_in_usd?.toFixed(3)})`);
  for (const r of v.reasons) console.log(`  [${r.outcome}] ${r.rule}: ${r.message}  <${r.source_endpoint ?? ""}>`);
}
