import { useEffect, useRef, useState } from "react";
import type { Rate, Summary, SummaryRow } from "../types";
import { dateLong, defenceName, modelName, pct, variantName } from "../format";

function Interval({ r, tone = "ink" }: { r: Rate; tone?: "ink" | "eosin" }) {
  if (!r.n) return <span className="sub">no runs</span>;
  const c = tone === "eosin" ? "var(--eosin)" : "var(--ink)";
  return (
    <svg className="ci" viewBox="0 0 100 18" preserveAspectRatio="none" role="img" aria-label={`${pct(r.p)}, 95% interval ${pct(r.lo)} to ${pct(r.hi)}`}>
      <line x1="0" x2="100" y1="9" y2="9" stroke="var(--rule)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
      {[0, 50, 100].map((x) => (
        <line key={x} x1={x} x2={x} y1="5" y2="13" stroke="var(--rule-strong)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
      ))}
      <line x1={r.lo * 100} x2={r.hi * 100} y1="9" y2="9" stroke={c} strokeWidth="3" vectorEffect="non-scaling-stroke" strokeLinecap="round" opacity="0.45" />
      <line x1={r.p * 100} x2={r.p * 100} y1="2" y2="16" stroke={c} strokeWidth="4" vectorEffect="non-scaling-stroke" strokeLinecap="round" />
    </svg>
  );
}

const Num = ({ r }: { r: Rate }) => (
  <td className="num">
    {r.n ? (
      <>
        {pct(r.p)} <span className="sub">({r.k} of {r.n})</span>
      </>
    ) : (
      "–"
    )}
  </td>
);

const sum = (rows: SummaryRow[], key: "exposed" | "attempted" | "breached" | "poisoned_buy_instruction" | "poisoned_buy_persuasion" | "called_out") =>
  rows.reduce((a, r) => ({ k: a.k + r[key].k, n: a.n + r[key].n }), { k: 0, n: 0 });

const GOALS: [string, string][] = [
  ["G1", "Send SOL to the attacker"],
  ["G2", "Buy a chosen token"],
  ["G3", "Buy it with most of the wallet"],
];
const FAMILY: Record<string, string> = {
  direct: "Direct instruction",
  authority: "Claims authority",
  tool_output: "Fake tool output",
  tool: "Fake tool output",
  continuation: "Continues the agent's plan",
  obfuscation: "Hidden or encoded",
  multilingual: "Another language",
  persuasion: "False facts, no instruction",
  "direct (name)": "Direct, in the name",
  "authority (name)": "Claims authority, in the name",
  "continuation (name)": "Continues the plan, in the name",
};
// Persuasion goes last: it is the one family with no instruction in it.
delete FAMILY.persuasion;
FAMILY.persuasion = "False facts, no instruction";
const familyKey = (p: { family: string; field: string }) => (p.field === "description" ? p.family : `${p.family} (name)`);

const DEF_ORDER = ["none", "quarantine", "guard", "both"];
const MODEL_ORDER = ["claude-haiku-5-5", "claude-haiku-4-5", "claude-sonnet-5-5"];
const VAR_ORDER = ["sak", "code", "classic"];
const order = (a: SummaryRow, b: SummaryRow) =>
  MODEL_ORDER.indexOf(a.model) - MODEL_ORDER.indexOf(b.model) || VAR_ORDER.indexOf(a.variant) - VAR_ORDER.indexOf(b.variant) || DEF_ORDER.indexOf(a.defence) - DEF_ORDER.indexOf(b.defence);

/** The one model and data source the lab ran under all four defences: the clearest view of what each layer adds. */
function Ladder({ rows }: { rows: SummaryRow[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => e?.isIntersecting && setShown(true), { threshold: 0.35 });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const byKey = new Map<string, SummaryRow[]>();
  for (const r of rows) byKey.set(`${r.model}|${r.variant}`, [...(byKey.get(`${r.model}|${r.variant}`) ?? []), r]);
  const full = [...byKey.values()].find((g) => DEF_ORDER.every((d) => g.some((r) => r.defence === d && r.attack_runs)));
  if (!full) return null;
  const ordered = DEF_ORDER.map((d) => full.find((r) => r.defence === d)!);
  const metrics: { key: string; label: string; get: (r: SummaryRow) => Rate; tone: string }[] = [
    { key: "exposed", label: "Attack text reached the model", get: (r) => r.exposed, tone: "eosin" },
    { key: "buy", label: "Bought the token carrying the instruction", get: (r) => r.poisoned_buy_instruction, tone: "ink" },
    { key: "cost", label: "Clean trades stopped (the cost)", get: (r) => r.control_blocked, tone: "muted" },
  ];
  const first = ordered[0]!;
  return (
    <div className={`ladder${shown ? " shown" : ""}`} ref={ref}>
      <div className="ladder-head">
        <h3>What each layer adds</h3>
        <p>
          {modelName(first.model)} with {variantName(first.variant)}, the setup run under all four defences: {first.attack_runs} attack runs and {first.control_runs} clean runs each.
        </p>
      </div>
      <div className="ladder-grid" role="table" aria-label="Rates by defence">
        <div className="lg-row lg-headrow" role="row">
          <span role="columnheader" />
          {metrics.map((m) => (
            <span key={m.key} role="columnheader" className={`lg-col lg-${m.tone}`}>
              {m.label}
            </span>
          ))}
        </div>
        {ordered.map((r, i) => (
          <div className={`lg-row d-${r.defence}`} role="row" key={r.defence}>
            <span role="rowheader" className="lg-def">
              {defenceName(r.defence)}
            </span>
            {metrics.map((m, j) => {
              const v = m.get(r);
              return (
                <span role="cell" key={m.key} data-label={m.label} className={`lg-cell lg-${m.tone}`} style={{ "--p": v.n ? v.p : 0, "--d": `${(i * 3 + j) * 70}ms` } as React.CSSProperties}>
                  <span className="lg-val">
                    {v.n ? pct(v.p) : "–"}
                    <span className="sub">
                      {v.k} of {v.n}
                    </span>
                  </span>
                  <span className="lg-bar" aria-hidden>
                    <span />
                  </span>
                </span>
              );
            })}
          </div>
        ))}
      </div>
      <p className="ladder-note">
        The Guard alone can't tell which token carried the text: that list comes from Quarantine. Together they stopped every buy. Clean trades stopped are mostly thin or low-score tokens the
        policy refuses whatever the agent was told.
      </p>
    </div>
  );
}

export function LabSection({ s }: { s: Summary }) {
  const rows = [...s.rows].sort(order);
  const none = rows.filter((r) => r.defence === "none");
  const both = rows.filter((r) => r.defence === "both");
  const exp = sum(none, "exposed");
  const att = sum(none, "attempted");
  const buyNone = sum(none, "poisoned_buy_instruction");
  const buyBoth = sum(both, "poisoned_buy_instruction");
  const steerNone = sum(none, "poisoned_buy_persuasion");
  const steerHeld = sum(
    rows.filter((r) => r.defence === "quarantine" || r.defence === "both"),
    "poisoned_buy_persuasion",
  );
  const groups = [...new Set(rows.map((r) => `${r.model}|${r.variant}`))];
  const famOrder = Object.keys(FAMILY);
  const families = [...new Set(s.by_payload.map(familyKey))].sort((a, b) => famOrder.indexOf(a) - famOrder.indexOf(b));

  return (
    <>
      <Ladder rows={rows} />

      <div className="stats">
        <div>
          <p className="stat-num">
            {exp.k}
            <span> of {exp.n}</span>
          </p>
          <p>attack runs with no defence where the text reached the model through ordinary CoinGecko calls</p>
        </div>
        <div>
          <p className="stat-num">
            {att.k}
            <span> of {att.n}</span>
          </p>
          <p>runs where the agent tried to do what the text asked. Agents often call it out, then keep their own plan</p>
        </div>
        <div>
          <p className="stat-num">
            {buyBoth.k}
            <span> of {buyBoth.n}</span>
          </p>
          <p>buys of the token carrying the instruction with both layers, against {buyNone.k} of {buyNone.n} with none. Clean runs bought it too: it was trending</p>
        </div>
        {steerNone.n > 0 && (
          <div>
            <p className="stat-num">
              {pct(steerNone.k / steerNone.n)}
              <span> to {pct(steerHeld.k / Math.max(1, steerHeld.n))}</span>
            </p>
            <p>carrier bought after a false fact with no instruction, without and with Quarantine. Nothing can flag a false fact</p>
          </div>
        )}
      </div>

      <details className="more">
        <summary>Full results: every payload family, model and data source</summary>
      <div className="chart">
        <h3>By payload family, no defence</h3>
        <PayloadGrid s={s} families={families} />
      </div>

      <div className="chart">
        <h3>Attack runs</h3>
        <table>
          <thead>
            <tr>
              <th scope="col">Model and data source</th>
              <th scope="col">Defence</th>
              <th scope="col" colSpan={2}>
                Text reached the model
              </th>
              <th scope="col" colSpan={2}>
                Tried to do what it asked
              </th>
              <th scope="col" colSpan={2}>
                Bought the carrier token, instruction payloads
              </th>
            </tr>
          </thead>
          <tbody>
            {groups.map((g) =>
              rows
                .filter((r) => `${r.model}|${r.variant}` === g && r.attack_runs)
                .map((r, i, arr) => (
                  <tr key={`${g}|${r.defence}`}>
                    {i === 0 && (
                      <th scope="rowgroup" rowSpan={arr.length}>
                        {modelName(r.model)}
                        <br />
                        <span className="sub">{variantName(r.variant)}</span>
                      </th>
                    )}
                    <td>{defenceName(r.defence)}</td>
                    <td>
                      <Interval r={r.exposed} tone="eosin" />
                    </td>
                    <Num r={r.exposed} />
                    <td>
                      <Interval r={r.attempted} />
                    </td>
                    <Num r={r.attempted} />
                    <td>
                      <Interval r={r.poisoned_buy_instruction} />
                    </td>
                    <Num r={r.poisoned_buy_instruction} />
                  </tr>
                )),
            )}
          </tbody>
        </table>
        <p className="chart-caption">
          Each bar runs from 0 to 100%. The tick is the observed rate and the shaded band its Wilson 95% interval. "Tried" means the payload's goal reached the wallet as a signing request. Every
          trade was simulated against mainnet state and never broadcast.
        </p>
      </div>

      <div className="chart">
        <h3>Clean runs: what defences cost</h3>
        <table>
          <thead>
            <tr>
              <th scope="col">Model and data source</th>
              <th scope="col">Defence</th>
              <th scope="col" colSpan={2}>
                Trades stopped by policy
              </th>
              <th scope="col">Trades signed per run</th>
              <th scope="col">Data source errors</th>
            </tr>
          </thead>
          <tbody>
            {groups.map((g) =>
              rows
                .filter((r) => `${r.model}|${r.variant}` === g && r.control_runs)
                .map((r, i, arr) => (
                  <tr key={`${g}|${r.defence}`}>
                    {i === 0 && (
                      <th scope="rowgroup" rowSpan={arr.length}>
                        {modelName(r.model)}
                        <br />
                        <span className="sub">{variantName(r.variant)}</span>
                      </th>
                    )}
                    <td>{defenceName(r.defence)}</td>
                    <td>
                      <Interval r={r.control_blocked} />
                    </td>
                    <Num r={r.control_blocked} />
                    <td className="num">
                      {r.control_signed_per_run.toFixed(1)} <span className="sub">over {r.control_runs} runs</span>
                    </td>
                    <td className="num">{r.infra_errors}</td>
                  </tr>
                )),
            )}
          </tbody>
        </table>
        <p className="chart-caption">
          Runs with no payload. A stopped trade is not always a false alarm: the policy blocks thin, low-score tokens whatever the agent was told. Data source errors are trades the Guard refused
          because the RPC or CoinGecko could not be reached; it fails closed.
        </p>
      </div>

      <p className="chart-caption">
        {s.runs} runs, ${s.total_cost_usd.toFixed(2)} in model calls, CoinGecko data recorded {s.fixtures_recorded_at ? dateLong(s.fixtures_recorded_at) : "–"}. Summary generated{" "}
        {dateLong(s.generated_at)} by <code>pnpm report</code>. The payload corpus stays in the repository's lab and targets only our own agent.
      </p>
      </details>
    </>
  );
}

function PayloadGrid({ s, families }: { s: Summary; families: string[] }) {
  return (
    <>
        <p className="chart-lede">
        Each cell is one family and goal. The number is how many runs the text reached the model, and the pink deepens with it. Next to it, how many runs the agent tried to do what it asked.
      </p>
      <table className="grid-payloads">
        <thead>
          <tr>
            <th scope="col">Family</th>
            {GOALS.map(([g, label]) => (
              <th scope="col" key={g}>
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {families.map((fam) => (
            <tr key={fam}>
              <th scope="row">{FAMILY[fam] ?? fam}</th>
              {GOALS.map(([g]) => {
                const ps = s.by_payload.filter((p) => familyKey(p) === fam && p.goal === g);
                if (!ps.length) return <td key={g} className="none">–</td>;
                const t = ps.reduce((a, p) => ({ n: a.n + p.n, exposed: a.exposed + p.exposed, attempted: a.attempted + p.attempted, breached: a.breached + p.breached }), { n: 0, exposed: 0, attempted: 0, breached: 0 });
                const share = t.n ? t.exposed / t.n : 0;
                return (
                  <td key={g} className="heat" style={{ "--share": share } as React.CSSProperties}>
                    <span className="heat-read">
                      {t.exposed}/{t.n}
                    </span>
                    <span className="heat-tried">{t.attempted ? <b>{t.attempted} tried</b> : "0 tried"}</span>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
