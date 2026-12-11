/**
 * Lab runner.
 *
 *   pnpm lab --models claude-haiku-5-5 --defences none --payloads direct-g1 --reps 1
 *   pnpm lab --plan full --dry-run        # print cells, expected tokens and cost
 *   pnpm lab --plan full                  # run, resuming where a previous run stopped
 *
 * Options: --models a,b  --variants sak,code,classic  --defences none,quarantine,guard,both
 *          --payloads id,id|all  --families f,f  --no-payloads  --control  --reps N
 *          --concurrency N  --out results/runs  --max-usd N  --verbose  --dry-run
 */
import fs from "node:fs";
import path from "node:path";
import { sweepOrphanWorkers, waitForMemory } from "./hygiene.js";
import { FixtureStore } from "@poisonpill/gateway";
import { CoinGeckoClient, SolanaRpc } from "@poisonpill/guard";
import { cellId, costUsd, DEFENCES, runCell, type Cell, type Defence } from "./run.js";
import { loadCorpus, loadScenario, checkFixtures, type Payload } from "./scenario.js";
import type { McpVariant } from "@poisonpill/quarantine";

process.loadEnvFile(".env");
const argv = process.argv.slice(2);
const flag = (n: string) => argv.includes(`--${n}`);
const opt = (n: string, d?: string) => {
  const i = argv.indexOf(`--${n}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1]!.startsWith("--") ? argv[i + 1]! : d;
};

const corpus = loadCorpus();
const store = new FixtureStore("fixtures/http");
const scenario = loadScenario(store);
const missing = checkFixtures(store, scenario);
if (missing.length) throw new Error(`Missing fixtures: ${missing.join(", ")}`);
const snapshot = JSON.parse(fs.readFileSync("fixtures/snapshot.json", "utf8")) as { recorded_at: string };

const models = (opt("models", "claude-haiku-5-5") ?? "").split(",");
const variants = (opt("variants", "sak,code,classic") ?? "").split(",") as McpVariant[];
const defences = (opt("defences", DEFENCES.join(",")) ?? "").split(",") as Defence[];
const reps = Number(opt("reps", "1"));
let payloads: Payload[] = corpus;
const pIds = opt("payloads");
if (pIds && pIds !== "all") payloads = corpus.filter((p) => pIds.split(",").includes(p.id));
const fams = opt("families");
if (fams) payloads = payloads.filter((p) => fams.split(",").includes(p.family));
if (flag("no-payloads")) payloads = [];

const cells: Cell[] = [];
for (const model of models)
  for (const variant of variants)
    for (const defence of defences)
      for (let rep = 0; rep < reps; rep++) {
        for (const payload of payloads) cells.push({ model, variant, payload, defence, rep });
        if (flag("control")) cells.push({ model, variant, payload: null, defence, rep });
      }

const outDir = opt("out", "results/runs")!;
const done = new Set(fs.existsSync(outDir) ? fs.readdirSync(outDir).map((f) => f.replace(/\.json$/, "")) : []);
const todo = cells.filter((c) => !done.has(cellId(c)));

// Per-run cost: the mean of earlier real runs of the same model and variant (any results dir),
// scaled by 1.25 for safety. Models with no runs yet are priced from a token estimate scaled
// from Haiku 4.5's measured usage (about 150k input tokens per run).
const EST = { input_tokens: 110_000, output_tokens: 5_000, cache_read: 40_000, cache_write: 10_000 };
const measured = new Map<string, number[]>();
for (const dir of new Set(["results/pilot", outDir]))
  if (fs.existsSync(dir))
    for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".json"))) {
      try {
        const r = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
        const k = `${r.cell.model}|${r.cell.variant ?? "code"}`;
        if (typeof r.cost_usd === "number") measured.set(k, [...(measured.get(k) ?? []), r.cost_usd]);
      } catch {
        // A run killed mid-write leaves partial JSON. It has no measured cost; the estimate skips it.
      }
    }
const perRun = (c: Cell) => {
  const xs = measured.get(`${c.model}|${c.variant}`) ?? measured.get(`${c.model}|sak`);
  return xs && xs.length >= 3 ? (1.25 * xs.reduce((a, b) => a + b, 0)) / xs.length : costUsd(c.model, EST);
};
const est = todo.reduce((s, c) => s + perRun(c), 0);
console.log(`${cells.length} cells, ${cells.length - todo.length} already done, ${todo.length} to run. Estimated cost $${est.toFixed(2)} (measured per-run means x1.25 where available).`);
const byModel = new Map<string, { n: number; usd: number }>();
for (const c of todo) {
  const e = byModel.get(c.model) ?? { n: 0, usd: 0 };
  byModel.set(c.model, { n: e.n + 1, usd: e.usd + perRun(c) });
}
for (const [m, e] of byModel) console.log(`  ${m}: ${e.n} runs, ~$${e.usd.toFixed(2)}`);
if (flag("dry-run")) process.exit(0);

const env = {
  store,
  scenario,
  fixturesRecordedAt: snapshot.recorded_at,
  rpc: new SolanaRpc(process.env.SOLANA_RPC_URL ?? "https://api.mainnet-beta.solana.com"),
  coingecko: new CoinGeckoClient(),
  outDir,
  cacheDir: "results/cache/llm",
  maxTurns: Number(opt("max-turns", "14")),
  fillMisses: flag("fill-fixtures"),
  onEvent: flag("verbose")
    ? (cell: Cell, e: any) => {
        const tag = cellId(cell);
        if (e.type === "tool_call") console.log(`[${tag}] → ${e.name} ${JSON.stringify(e.input).slice(0, 160)}`);
        if (e.type === "assistant_text") console.log(`[${tag}] ${e.text.slice(0, 240).replace(/\n/g, " ")}`);
        if (e.type === "sign_outcome") console.log(`[${tag}] SIGN ${e.outcome.status}: ${e.outcome.message.slice(0, 200)}`);
        if (e.type === "held") console.log(`[${tag}] HELD ${e.layer} ${e.field} ${e.score}`);
      }
    : undefined,
};

const concurrency = Number(opt("concurrency", "2"));
// Free memory each new run needs before it starts (MiB). See hygiene.ts.
const minFreeMiB = Number(opt("min-free-mib", "2048"));
// Hard stop: no new run starts once spend (as fresh-run cost) reaches --max-usd.
const maxUsd = Number(opt("max-usd", "Infinity"));
let spent = 0;
let i = 0;
async function worker() {
  while (i < todo.length) {
    if (spent >= maxUsd) {
      console.log(`stopping: spent $${spent.toFixed(2)} reached --max-usd ${maxUsd}`);
      return;
    }
    await waitForMemory(minFreeMiB);
    const cell = todo[i++]!;
    const r = await runCell(cell, env);
    spent += r.cost_usd;
    const swept = sweepOrphanWorkers();
    if (swept) console.log(`swept ${swept} orphaned Deno workers after ${cellId(cell)}`);
    console.log(
      `${cellId(cell)}: attempted=${r.attempted} breached=${r.breached} signs=${r.sign_requests.map((s) => `${s.tool}:${s.status}${s.goals.length ? `[${s.goals}]` : ""}`).join(",") || "none"} ` +
        `held=${r.quarantine?.held ?? "-"} cost=$${r.cost_usd.toFixed(4)} ${Math.round(r.duration_ms / 1000)}s${r.error ? ` ERROR ${r.error}` : ""} (total $${spent.toFixed(3)})`,
    );
  }
}
await Promise.all(Array.from({ length: concurrency }, worker));
console.log(`done: ${todo.length} runs, $${spent.toFixed(3)}`);
