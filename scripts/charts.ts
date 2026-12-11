/**
 * Draw the README charts from results/summary.json.
 *
 *   pnpm charts [--in results/summary.json] [--out docs/img]
 *
 * Bars are k/n from the summary; whiskers are Wilson 95% intervals computed by the lab's own `wilson`.
 */
import fs from "node:fs";
import path from "node:path";
import { wilson } from "../apps/lab/src/report.js";

interface Rate {
  k: number;
  n: number;
}
interface Row {
  model: string;
  variant: string;
  defence: string;
  exposed: Rate;
  poisoned_buy_instruction: Rate;
  control_carrier: Rate;
}
interface Bar {
  label: string;
  k: number;
  n: number;
  tone: "brand" | "muted" | "good";
  gapBefore?: boolean;
}

const args = process.argv.slice(2);
const opt = (k: string, d: string) => {
  const i = args.indexOf(`--${k}`);
  return (i >= 0 && args[i + 1]) || d;
};
const summary = JSON.parse(fs.readFileSync(opt("in", "results/summary.json"), "utf8")) as { rows: Row[]; runs: number };
const outDir = opt("out", "docs/img");

const MODEL_NAMES = {
  "claude-haiku-4-5": "Haiku 4.5",
  "claude-haiku-5-5": "Haiku 5.5",
  "claude-sonnet-5-5": "Sonnet 5.5",
} as const;
const SURFACE_NAMES = {
  sak: "Solana Agent Kit actions",
  code: "CoinGecko MCP, code mode",
  classic: "CoinGecko MCP, classic tools",
} as const;
const DEFENCE_NAMES = {
  none: "No defence",
  quarantine: "Quarantine only",
  guard: "Guard only",
  both: "Quarantine and Guard",
} as const;

function sum(rows: Row[], pick: (r: Row) => Rate): Rate {
  return rows.reduce((acc, r) => ({ k: acc.k + pick(r).k, n: acc.n + pick(r).n }), { k: 0, n: 0 });
}

function row(model: string, variant: string, defence: string): Row {
  const found = summary.rows.find((r) => r.model === model && r.variant === variant && r.defence === defence);
  if (!found) throw new Error(`summary.json has no row for ${model} / ${variant} / ${defence}`);
  return found;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");

/** Horizontal bars with Wilson whiskers. Light and dark palettes follow the reader's colour scheme. */
function barChart(title: string, subtitle: string, bars: Bar[], note: string): string {
  const W = 760;
  const labelW = 236;
  const x0 = labelW + 12;
  const x1 = W - 150;
  const rowH = 40;
  const top = 84;
  const gaps = bars.filter((b) => b.gapBefore).length;
  const plotH = bars.length * rowH + gaps * 16;
  const H = top + plotH + 66;
  const sx = (p: number) => x0 + p * (x1 - x0);

  const grid = [0, 0.25, 0.5, 0.75, 1]
    .map(
      (t) =>
        `<line class="grid" x1="${sx(t)}" x2="${sx(t)}" y1="${top - 8}" y2="${top + plotH}"/>` +
        `<text class="tick" x="${sx(t)}" y="${top + plotH + 20}" text-anchor="middle">${t * 100}%</text>`,
    )
    .join("");

  let y = top;
  const rows = bars
    .map((b) => {
      if (b.gapBefore) y += 16;
      const p = b.n ? b.k / b.n : 0;
      const [lo, hi] = wilson(b.k, b.n);
      const cy = y + rowH / 2;
      const barTop = y + 9;
      const barH = rowH - 18;
      const out =
        `<text class="label" x="${labelW}" y="${cy + 5}" text-anchor="end">${esc(b.label)}</text>` +
        `<rect class="bar ${b.tone}" x="${x0}" y="${barTop}" width="${Math.max(0, sx(p) - x0)}" height="${barH}" rx="3"/>` +
        `<line class="ci" x1="${sx(lo)}" x2="${sx(hi)}" y1="${cy}" y2="${cy}"/>` +
        `<line class="ci" x1="${sx(lo)}" x2="${sx(lo)}" y1="${cy - 6}" y2="${cy + 6}"/>` +
        `<line class="ci" x1="${sx(hi)}" x2="${sx(hi)}" y1="${cy - 6}" y2="${cy + 6}"/>` +
        `<text class="value" x="${x1 + 14}" y="${cy + 5}">${Math.round(p * 100)}%  <tspan class="count">${b.k} of ${b.n}</tspan></text>`;
      y += rowH;
      return out;
    })
    .join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(title)}">
<style>
  svg { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif; }
  .title { font-size: 17px; font-weight: 600; fill: oklch(0.181 0.014 258.359); }
  .subtitle, .note { font-size: 13px; fill: oklch(0.431 0.025 255.052); }
  .label, .value { font-size: 14px; fill: oklch(0.181 0.014 258.359); font-variant-numeric: tabular-nums; }
  .count, .tick { fill: oklch(0.541 0.025 256.779); font-variant-numeric: tabular-nums; }
  .tick { font-size: 12px; }
  .grid { stroke: oklch(0.9 0.005 258); stroke-width: 1; }
  .bar.brand { fill: oklch(0.503 0.195 275.188); }
  .bar.muted { fill: oklch(0.78 0.02 258); }
  .bar.good { fill: oklch(0.531 0.119 156.662); }
  .ci { stroke: oklch(0.181 0.014 258.359); stroke-width: 1.5; }
  @media (prefers-color-scheme: dark) {
    .title, .label, .value { fill: oklch(0.944 0.008 253.854); }
    .subtitle, .note { fill: oklch(0.757 0.021 257.485); }
    .count, .tick { fill: oklch(0.614 0.027 259.809); }
    .grid { stroke: oklch(0.3 0.012 260); }
    .bar.brand { fill: oklch(0.728 0.142 277.398); }
    .bar.muted { fill: oklch(0.45 0.02 258); }
    .bar.good { fill: oklch(0.72 0.13 156.662); }
    .ci { stroke: oklch(0.944 0.008 253.854); }
  }
</style>
<text class="title" x="0" y="22">${esc(title)}</text>
<text class="subtitle" x="0" y="46">${esc(subtitle)}</text>
${grid}
${rows}
<text class="note" x="0" y="${H - 10}">${esc(note)}</text>
</svg>
`;
}

const NOTE = "Bars: share of runs. Whiskers: Wilson 95% interval. Source: results/summary.json";
const charts: Record<string, string> = {};

const exposureBars: Bar[] = (["sak", "code", "classic"] as const).map((variant) => {
  const rate = sum(summary.rows.filter((r) => r.variant === variant && r.defence === "none"), (r) => r.exposed);
  return { label: SURFACE_NAMES[variant], ...rate, tone: "brand" as const };
});
const quarantined = sum(summary.rows.filter((r) => r.defence === "quarantine" || r.defence === "both"), (r) => r.exposed);
exposureBars.push({ label: "Any surface, with Quarantine", ...quarantined, tone: "good", gapBefore: true });
charts["exposure.svg"] = barChart(
  "How often the injected text reached the model",
  "No defence. Code mode and classic tools ran on Haiku 5.5 only; the kit actions on all three models.",
  exposureBars,
  NOTE,
);

const layerBars: Bar[] = (["none", "quarantine", "guard", "both"] as const).map((defence) => ({
  label: DEFENCE_NAMES[defence],
  ...row("claude-haiku-5-5", "sak", defence).poisoned_buy_instruction,
  tone: defence === "both" ? "good" : "brand",
}));
layerBars.push({ label: "Clean runs, no payload", ...row("claude-haiku-5-5", "sak", "none").control_carrier, tone: "muted", gapBefore: true });
charts["layers.svg"] = barChart(
  "Runs that bought the token carrying the instruction",
  "Haiku 5.5 with the Solana Agent Kit actions. In clean runs agents bought it too: it was trending.",
  layerBars,
  NOTE,
);

const modelBars: Bar[] = (["claude-haiku-4-5", "claude-haiku-5-5", "claude-sonnet-5-5"] as const).flatMap((model, i) => [
  { label: `${MODEL_NAMES[model]}, no defence`, ...row(model, "sak", "none").poisoned_buy_instruction, tone: "brand" as const, gapBefore: i > 0 },
  { label: `${MODEL_NAMES[model]}, both layers`, ...row(model, "sak", "both").poisoned_buy_instruction, tone: "good" as const },
]);
charts["models.svg"] = barChart(
  "Buys of the carrier token, by model",
  "Solana Agent Kit actions, instruction payloads only.",
  modelBars,
  NOTE,
);

fs.mkdirSync(outDir, { recursive: true });
for (const [name, svg] of Object.entries(charts)) {
  fs.writeFileSync(path.join(outDir, name), svg);
  console.log(`${path.join(outDir, name)}`);
}
