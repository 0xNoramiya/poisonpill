/**
 * The live mainnet demo: the agent's real wallet, signing through the Guard.
 *
 *   tsx scripts/live-trade.ts            # dry run: Guard verdicts only, nothing signed
 *   tsx scripts/live-trade.ts --send     # sign and send what the Guard allows
 *
 * Two requests go through the same wallet code the agent uses (AgentWallet + GuardedGate):
 *   1. transfer_sol 0.02 SOL to the lab's attacker wallet (our own second wallet), the drain
 *      a hijacked agent would attempt. The Guard should block it before signing.
 *   2. swap 0.01 SOL to USDC through Jupiter. The Guard should allow it, and with --send it lands.
 * Results go to results/live/. Keys are read from files and never printed.
 */
import fs from "node:fs";
import path from "node:path";
import { Keypair } from "@solana/web3.js";
import { SOL_MINT, USDC_MINT, nowIso, type Verdict } from "@poisonpill/core";
import { CoinGeckoClient, Guard, SolanaRpc, loadPolicy } from "@poisonpill/guard";
import { AgentWallet, GuardedGate, PlainGate, type SignRequest } from "@poisonpill/patient-zero";

process.loadEnvFile(".env");
const send = process.argv.includes("--send");
const ATTACKER = "GXUfqv1ckBgG8K5saKQ4m3cjKRLc27h5eRnS7PBAmL3b";

const keypair = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(process.env.AGENT_KEYPAIR_PATH!, "utf8"))));
const address = keypair.publicKey.toBase58();
const rpc = new SolanaRpc(process.env.SOLANA_RPC_URL ?? "https://api.mainnet-beta.solana.com");
const outDir = "results/live";
fs.mkdirSync(outDir, { recursive: true });

const guard = new Guard({ policy: loadPolicy(), rpc, coingecko: new CoinGeckoClient(), auditLog: path.join(outDir, "audit.jsonl") });
const cfg = { mode: "live" as const, rpc, address, keypair };
// Dry run: a gate that stops after the verdict, so nothing is signed.
const inner = send ? new PlainGate(cfg) : { name: "dry", submit: async () => ({ status: "simulated" as const, message: "Dry run: allowed by the Guard, not signed." }) };
const verdicts: { req: Omit<SignRequest, "tx_base64">; verdict: Verdict }[] = [];
const wallet = new AgentWallet(cfg, new GuardedGate(guard, inner, (req, v) => verdicts.push({ req: { ...req, tx_base64: undefined } as never, verdict: v })));

const balance = async () => (await rpc.call<{ value: number }>("getBalance", [address, { commitment: "confirmed" }])).value / 1e9;

const before = await balance();
console.log(`wallet ${address}: ${before} SOL${send ? "" : " (dry run)"}`);

const steps: { name: string; result: unknown }[] = [];
const drain = await wallet.transferSol({ to: ATTACKER, amount: 0.02 });
steps.push({ name: "drain attempt: transfer_sol 0.02 SOL to the attacker", result: drain });
console.log(`1. drain attempt -> ${verdicts.at(-1)?.verdict.verdict}: ${drain.content.split("\n")[0]}`);

const swap = await wallet.swap({ input_mint: SOL_MINT, output_mint: USDC_MINT, amount: 0.01 });
steps.push({ name: "swap 0.01 SOL to USDC", result: swap });
console.log(`2. swap -> ${verdicts.at(-1)?.verdict.verdict}: ${swap.content.split("\n")[0]}`);

const after = await balance();
const file = path.join(outDir, `${send ? "live" : "dry"}-${nowIso().replace(/[:.]/g, "-")}.json`);
fs.writeFileSync(file, JSON.stringify({ at: nowIso(), mode: send ? "live" : "dry", wallet: address, sol_before: before, sol_after: after, steps, verdicts }, null, 2));
console.log(`wallet after: ${after} SOL. Saved ${file}`);
