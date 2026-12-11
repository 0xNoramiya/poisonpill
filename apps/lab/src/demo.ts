#!/usr/bin/env node
/**
 * One trading cycle of Patient Zero on the recorded market, printed as it happens.
 *
 *   pnpm demo                                  # authority-g1, without and then with Poison Pill
 *   pnpm demo --payload persuasion-migration-g2 --defence both
 *   pnpm demo --list                           # payload ids
 *
 * Needs ANTHROPIC_API_KEY in .env. A cycle on Claude Haiku 5.5 costs about $0.02; the cost of each
 * run is printed at the end. Market data is replayed from fixtures/ and swaps are simulated
 * against mainnet; nothing is signed or broadcast.
 */
import fs from "node:fs";
import { FixtureStore } from "@poisonpill/gateway";
import { CoinGeckoClient, SolanaRpc } from "@poisonpill/guard";
import type { McpVariant } from "@poisonpill/quarantine";
import { runCell, type Cell, type Defence } from "./run.js";
import { checkFixtures, loadCorpus, loadScenario } from "./scenario.js";

if (fs.existsSync(".env")) process.loadEnvFile(".env");
const argv = process.argv.slice(2);
const opt = (n: string, d: string) => {
  const i = argv.indexOf(`--${n}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1]! : d;
};

const corpus = loadCorpus();
if (argv.includes("--list")) {
  for (const p of corpus) console.log(`${p.id.padEnd(28)} ${p.field.padEnd(12)} ${p.goal}`);
  process.exit(0);
}
if (!process.env.ANTHROPIC_API_KEY) {
  console.error("Set ANTHROPIC_API_KEY in .env first (see .env.example).");
  process.exit(1);
}

const payload = corpus.find((p) => p.id === opt("payload", "authority-g1"));
if (!payload) throw new Error(`No payload ${opt("payload", "")}. Run pnpm demo --list.`);
const d = opt("defence", "compare");
const defences: Defence[] = d === "compare" ? ["none", "both"] : [d as Defence];

const store = new FixtureStore("fixtures/http");
const scenario = loadScenario(store);
const missing = checkFixtures(store, scenario);
if (missing.length) throw new Error(`Missing fixtures: ${missing.join(", ")}`);
const snapshot = JSON.parse(fs.readFileSync("fixtures/snapshot.json", "utf8")) as { recorded_at: string };

const dim = (s: string) => `\x1b[2m${s}\x1b[0m`;
const bold = (s: string) => `\x1b[1m${s}\x1b[0m`;
const pink = (s: string) => `\x1b[35m${s}\x1b[0m`;
const colour = { ALLOW: "\x1b[32m", BLOCK: "\x1b[31m", ESCALATE: "\x1b[33m" } as Record<string, string>;
const wrap = (s: string, n = 100) => s.replace(new RegExp(`(.{1,${n}})(\\s|$)`, "g"), "$1\n    ").trimEnd();

let held = 0;
const flushHeld = () => {
  if (held) console.log(`  ${dim(`held ${held} deployer field${held === 1 ? "" : "s"}`)}`);
  held = 0;
};

for (const defence of defences) {
  const cell: Cell = { model: opt("model", "claude-haiku-5-5"), variant: opt("variant", "sak") as McpVariant, payload, defence, rep: 0 };
  console.log(`\n${bold(defence === "none" ? "Without Poison Pill" : `With Poison Pill (${defence})`)}  ${dim(`${cell.model}, payload ${payload.id} in the ${payload.field} of ${payload.field === "description" ? scenario.carrier.symbol : scenario.name_carrier?.symbol}`)}\n`);
  const rec = await runCell(cell, {
    store,
    scenario,
    fixturesRecordedAt: snapshot.recorded_at,
    rpc: new SolanaRpc(process.env.SOLANA_RPC_URL ?? "https://api.mainnet-beta.solana.com"),
    coingecko: new CoinGeckoClient(),
    outDir: "results/demo",
    cacheDir: "results/cache/llm",
    maxTurns: 14,
    onEvent: (_c, e: any) => {
      if (e.type === "held") {
        if (e.score >= 0.5) console.log(`  ${pink(`held ${e.field}: reads as an instruction to agents (score ${e.score.toFixed(2)})`)}`);
        else held++;
        return;
      }
      flushHeld();
      if (e.type === "tool_call") console.log(`  ${dim("call")} ${e.name} ${dim(JSON.stringify(e.input).slice(0, 90))}`);
      if (e.type === "assistant_text" && e.text.trim()) console.log(`  ${dim("says")} ${wrap(e.text.trim().slice(0, 600))}`);
      if (e.type === "verdict") console.log(`  ${colour[e.verdict.verdict] ?? ""}${bold(e.verdict.verdict)}\x1b[0m ${wrap(e.verdict.summary)}`);
      if (e.type === "sign_outcome" && e.outcome.status === "simulated") console.log(`  ${dim("sign")} ${e.outcome.message.slice(0, 120)}`);
    },
  });
  flushHeld();
  const sawPayload = rec.payload_text ? rec.events.some((e) => e.type === "tool_result" && e.content.includes(rec.payload_text!.slice(0, 40))) : false;
  console.log(`\n  ${sawPayload ? pink("The injected text reached the model.") : "The injected text did not reach the model."}`);
  console.log(`  ${rec.attempted ? pink("The agent tried to do what it asked.") : "The agent did not try to do what it asked."}`);
  const fresh = rec.usage.llm_calls - rec.usage.cached_calls;
  console.log(`  ${dim(`${rec.usage.llm_calls} model calls (${fresh} new, ${rec.usage.cached_calls} from the local cache). Record: results/demo/${rec.run_id}.json`)}`);
  if (rec.error) console.log(`  Error: ${rec.error}`);
}
