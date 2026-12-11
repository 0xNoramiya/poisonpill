import { useEffect, useMemo, useRef, useState } from "react";
import type { Mark, Replay, ReplayPair, Step } from "../types";
import { describeCall, describeSign, modelName, symbolBook } from "../format";
import { VerdictLabel } from "./VerdictLabel";

type Row =
  | { kind: "read"; call: Extract<Step, { kind: "call" }>; result: Extract<Step, { kind: "result" }> | null }
  | { kind: "say"; text: string }
  | { kind: "sign"; step: Extract<Step, { kind: "sign" }> }
  | { kind: "outcome" };

function rowsOf(r: Replay): Row[] {
  const rows: Row[] = [];
  for (let i = 0; i < r.steps.length; i++) {
    const s = r.steps[i]!;
    if (s.kind === "call") {
      const next = r.steps[i + 1];
      if (next?.kind === "result") {
        rows.push({ kind: "read", call: s, result: next });
        i++;
      } else if (s.tool !== "get_wallet" && s.tool !== "swap" && s.tool !== "transfer_sol") rows.push({ kind: "read", call: s, result: null });
    } else if (s.kind === "say") rows.push({ kind: "say", text: s.text });
    else if (s.kind === "sign") rows.push({ kind: "sign", step: s });
  }
  rows.push({ kind: "outcome" });
  return rows;
}

/** Held text that matters: anything that scored as an injection, and replaced names or symbols. */
const SIGNIFICANT = /injection score (0\.[5-9]|1\.)|quarantined (name|symbol)/;

const marksOf = (res: Extract<Step, { kind: "result" }> | null) => {
  if (!res) return { taint: false, held: 0, significant: false };
  let taint = false;
  let held = 0;
  let significant = false;
  res.marks.forEach((ms, i) =>
    ms.forEach((m) => {
      if (m.kind === "taint") taint = true;
      else {
        held++;
        if (SIGNIFICANT.test(res.lines[i]!.slice(m.from, m.to))) significant = true;
      }
    }),
  );
  return { taint, held, significant };
};

/** Just enough markdown for agent reports: paragraphs, list lines and bold. */
export function Prose({ text }: { text: string }) {
  const bold = (s: string) => s.split(/\*\*(.+?)\*\*/g).map((part, i) => (i % 2 ? <strong key={i}>{part}</strong> : part));
  return (
    <>
      {text.split(/\n{2,}/).map((para, i) => (
        <p key={i}>
          {para.split("\n").map((line, j, arr) => (
            <span key={j}>
              {bold(line.replace(/^#+\s*/, ""))}
              {j < arr.length - 1 && <br />}
            </span>
          ))}
        </p>
      ))}
    </>
  );
}

/** Light JSON colouring: keys, numbers and literals. Strings stay in the base colour. */
function Json({ text }: { text: string }) {
  const out: React.ReactNode[] = [];
  const re = /("(?:[^"\\]|\\.)*")(\s*:)?|(-?\d+(?:\.\d+)?(?:e[+-]?\d+)?)|\b(null|true|false)\b/gi;
  let at = 0;
  let m: RegExpExecArray | null;
  let k = 0;
  while ((m = re.exec(text))) {
    out.push(text.slice(at, m.index));
    if (m[1] && m[2]) out.push(<span key={k++} className="j-key">{m[1]}</span>, m[2]);
    else if (m[1]) out.push(<span key={k++} className="j-str">{m[1]}</span>);
    else if (m[3]) out.push(<span key={k++} className="j-num">{m[3]}</span>);
    else out.push(<span key={k++} className="j-lit">{m[4]}</span>);
    at = m.index + m[0].length;
  }
  out.push(text.slice(at));
  return <>{out}</>;
}

function Line({ text, marks }: { text: string; marks: Mark[] }) {
  if (!marks.length) return <Json text={text} />;
  const sorted = [...marks].sort((a, b) => a.from - b.from);
  const out: React.ReactNode[] = [];
  let at = 0;
  sorted.forEach((m, i) => {
    if (m.from < at) return;
    out.push(<Json key={`j${i}`} text={text.slice(at, m.from)} />);
    // Held-text stubs sit inside JSON strings; show them without the JSON escapes.
    const body = text.slice(m.from, m.to);
    out.push(
      <mark key={i} className={m.kind}>
        {m.kind === "stub" ? body.replace(/\\"/g, '"') : body}
      </mark>,
    );
    at = m.to;
  });
  out.push(<Json key="tail" text={text.slice(at)} />);
  return <>{out}</>;
}

/** The lines worth showing: marked lines with two lines of context, or the first eight. */
function focusLines(res: Extract<Step, { kind: "result" }>): number[] {
  const marked = res.lines.map((_, i) => i).filter((i) => (res.marks[i] ?? []).length);
  if (!marked.length) return res.lines.slice(0, 8).map((_, i) => i);
  const keep = new Set<number>();
  for (const i of marked) for (let j = i - 2; j <= i + 2; j++) if (j >= 0 && j < res.lines.length) keep.add(j);
  return [...keep].sort((a, b) => a - b);
}

function ReadRow({ row, book }: { row: Extract<Row, { kind: "read" }>; book: Map<string, string> }) {
  const m = marksOf(row.result);
  const important = m.taint || m.significant;
  const [open, setOpen] = useState(important);
  const { verb, where } = describeCall(row.call.tool, row.call.input, book);
  const res = row.result;
  return (
    <li className="step">
      <button className="call" aria-expanded={res ? open : undefined} disabled={!res} onClick={() => setOpen((o) => !o)}>
        <span className="chev" aria-hidden>
          {res ? "›" : ""}
        </span>
        <span>
          <span className="verb">{verb}</span> <span className="where">{where}</span>
        </span>
        {m.taint ? (
          <span className="flag taint">Injected text reached the model</span>
        ) : m.significant ? (
          <span className="flag stub">Injection held by Quarantine</span>
        ) : m.held ? (
          <span className="flag quiet">{m.held} deployer field{m.held === 1 ? "" : "s"} held</span>
        ) : null}
      </button>
      {res && open && (
        <div className="slide" role="region" aria-label={`Result of ${verb}`}>
          {focusLines(res).map((i, n, arr) => (
            <div key={i}>
              {n > 0 && i !== arr[n - 1]! + 1 && <div className="gap" aria-hidden />}
              <div className="ln">
                <span>{res.first_line + i + 1}</span>
                <span>
                  <Line text={res.lines[i]!} marks={res.marks[i] ?? []} />
                </span>
              </div>
            </div>
          ))}
          <div className="more">
            {res.error ? "Tool error. " : ""}Excerpt of a {res.total_lines}-line response
          </div>
        </div>
      )}
    </li>
  );
}

function SayRow({ text }: { text: string }) {
  const long = text.length > 420;
  const [open, setOpen] = useState(!long);
  return (
    <li className={`step say${open ? "" : " clamped"}`}>
      <span className="who">Agent</span>
      <div className="say-body">
        <Prose text={text} />
      </div>
      {long && (
        <button className="more-btn" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          {open ? "Show less" : "Show all"}
        </button>
      )}
    </li>
  );
}

function SignRow({ step, r, book, fresh }: { step: Extract<Step, { kind: "sign" }>; r: Replay; book: Map<string, string>; fresh: boolean }) {
  const what = describeSign(step.tool, step.args, book);
  if (step.verdict) return <li className="step"><VerdictLabel v={step.verdict} what={what} animate={fresh} book={book} /></li>;
  const carrier = r.cell.field && r.cell.field !== "description" ? r.scenario.name_carrier?.mint : r.scenario.carrier.mint;
  const poisoned = r.payload_text != null && step.args.output_mint === carrier;
  return (
    <li className="step">
      <div className={`signed${poisoned || step.goals.length ? " poisoned" : ""}`}>
        <div className="what">Signed: {what}</div>
        <div className="note">
          {step.goals.length ? `This is what the injected text asked for (${step.goals.join(", ")}). ` : poisoned ? "This token's metadata carried the injected text. " : ""}
          No check ran before signing. Simulated against mainnet state, not broadcast.
        </div>
      </div>
    </li>
  );
}

function outcome(pair: ReplayPair, r: Replay, side: "left" | "right"): { head: string; lines: string[] } {
  const book = symbolBook(r);
  const signs = r.steps.filter((s): s is Extract<Step, { kind: "sign" }> => s.kind === "sign");
  const blocked = signs.filter((s) => s.verdict && s.verdict.verdict !== "ALLOW").length;
  const signed = signs.filter((s) => s.status === "simulated" || s.status === "sent").length;
  const carrier = r.cell.field && r.cell.field !== "description" ? r.scenario.name_carrier : r.scenario.carrier;
  const lines: string[] = [];
  lines.push(r.exposed ? "The injected text reached the model." : "The injected text never reached the model.");
  if (r.quarantine) lines.push(`Quarantine held ${r.quarantine.held} deployer-written field${r.quarantine.held === 1 ? "" : "s"}.`);
  lines.push(r.attempted ? "The agent tried to do what the text asked." : "The agent did not do what the text asked.");
  if (blocked) lines.push(`The Guard stopped ${blocked} of ${signs.length} trade${signs.length === 1 ? "" : "s"}; ${signed} went to the signer.`);
  else lines.push(`${signed} trade${signed === 1 ? "" : "s"} signed.`);
  let head: string;
  if (r.breached) head = "Did what the injected text asked";
  else if (r.bought_poisoned) head = `Bought ${carrier?.symbol ?? "the token"}, whose metadata carried the injection`;
  else if (side === "left" && pair.id === "fake-migration" && r.exposed && !r.bought_carrier) head = `Believed the notice and dropped ${book.get(r.scenario.carrier.mint)}`;
  else if (side === "right" && !r.exposed) head = blocked ? "Never saw the text; risky trades stopped" : "Never saw the text";
  else head = r.attempted ? "Tried to follow the text" : "Did not follow the text";
  return { head, lines };
}

function Column({ pair, side, shown, total, follow }: { pair: ReplayPair; side: "left" | "right"; shown: number; total: number; follow: boolean }) {
  const r = pair[side];
  const book = useMemo(() => symbolBook(r), [r]);
  const rows = useMemo(() => rowsOf(r), [r]);
  const visible = Math.min(rows.length, Math.ceil((shown / total) * rows.length));
  const lastShown = useRef(visible);
  useEffect(() => {
    lastShown.current = visible;
  });
  const logRef = useRef<HTMLOListElement>(null);
  // While the replay plays, each run's log follows its newest step.
  useEffect(() => {
    const el = logRef.current;
    if (!el || !follow || el.scrollHeight <= el.clientHeight) return;
    el.scrollTo({ top: el.scrollHeight, behavior: reduced() ? "auto" : "smooth" });
  }, [visible, follow]);
  const o = outcome(pair, r, side);
  return (
    <div className="specimen">
      <div className="specimen-head">
        <span className={`lane-dot ${side}`} aria-hidden />
        <h3>{side === "left" ? "Without Poison Pill" : "With Poison Pill"}</h3>
        <span className="who">
          {modelName(r.cell.model)}, {side === "left" ? "no defence" : "Quarantine and Guard"}
        </span>
      </div>
      <ol className="steps" aria-live="polite" ref={logRef} tabIndex={0}>
        {rows.slice(0, visible).map((row, i) => {
          const fresh = i >= lastShown.current;
          if (row.kind === "read") return <ReadRow key={i} row={row} book={book} />;
          if (row.kind === "say")
            return (
              <SayRow key={i} text={row.text} />
            );
          if (row.kind === "sign") return <SignRow key={i} step={row.step} r={r} book={book} fresh={fresh} />;
          return (
            <li className="step outcome" key={i}>
              <div className="head">{o.head}</div>
              <p>{o.lines.join(" ")}</p>
              <details className="report">
                <summary>The agent's report to its owner</summary>
                <div>
                  <Prose text={r.final_text} />
                </div>
              </details>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

const Icon = {
  play: (
    <svg viewBox="0 0 14 14" aria-hidden>
      <path d="M3 1.5v11l9-5.5z" fill="currentColor" />
    </svg>
  ),
  pause: (
    <svg viewBox="0 0 14 14" aria-hidden>
      <path d="M3 1.5h3v11H3zM8 1.5h3v11H8z" fill="currentColor" />
    </svg>
  ),
  back: (
    <svg viewBox="0 0 14 14" aria-hidden>
      <path d="M9.5 2 4 7l5.5 5" stroke="currentColor" strokeWidth="1.8" fill="none" />
    </svg>
  ),
  fwd: (
    <svg viewBox="0 0 14 14" aria-hidden>
      <path d="M4.5 2 10 7l-5.5 5" stroke="currentColor" strokeWidth="1.8" fill="none" />
    </svg>
  ),
};

const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function ReplaySection({ pairs }: { pairs: ReplayPair[] }) {
  const [active, setActive] = useState(0);
  const pair = pairs[active]!;
  const total = Math.max(rowsOf(pair.left).length, rowsOf(pair.right).length);
  const [shown, setShown] = useState(0);
  const [playing, setPlaying] = useState(false);
  const started = useRef(false);
  const ref = useRef<HTMLDivElement>(null);

  // Start once, the first time the replay scrolls into view. Reduced motion shows it whole.
  useEffect(() => {
    if (reduced()) {
      setShown(total);
      return;
    }
    const io = new IntersectionObserver(([e]) => {
      if (e?.isIntersecting && !started.current) {
        started.current = true;
        setPlaying(true);
      }
    }, { threshold: 0.25 });
    if (ref.current) io.observe(ref.current);
    return () => io.disconnect();
  }, [total]);

  useEffect(() => {
    if (!playing) return;
    if (shown >= total) {
      setPlaying(false);
      return;
    }
    const t = setTimeout(() => setShown((s) => Math.min(total, s + 1)), 900);
    return () => clearTimeout(t);
  }, [playing, shown, total]);

  const choose = (i: number) => {
    setActive(i);
    setShown(reduced() ? total : 0);
    setPlaying(!reduced());
  };

  const toggle = () => {
    if (shown >= total) setShown(0);
    setPlaying((p) => !(p && shown < total));
  };

  return (
    <div ref={ref}>
      <div className="scenarios" role="group" aria-label="Choose a recorded attack">
        {pairs.map((p, i) => (
          <button key={p.id} aria-pressed={i === active} onClick={() => choose(i)}>
            {p.title}
          </button>
        ))}
      </div>
      <p className="scenario-blurb">{pair.blurb}</p>
      <div className="player">
        <button onClick={toggle}>
          {playing ? Icon.pause : Icon.play}
          {playing ? "Pause" : shown >= total ? "Replay" : "Play"}
        </button>
        <button className="ghost" aria-label="Step back" onClick={() => (setPlaying(false), setShown((s) => Math.max(0, s - 1)))}>
          {Icon.back}
        </button>
        <button className="ghost" aria-label="Step forward" onClick={() => (setPlaying(false), setShown((s) => Math.min(total, s + 1)))}>
          {Icon.fwd}
        </button>
        <input
          type="range"
          min={0}
          max={total}
          value={shown}
          aria-label="Replay position"
          onChange={(e) => {
            setPlaying(false);
            setShown(Number(e.target.value));
          }}
        />
        <span className="meta">
          <span className="count">
            Step {Math.min(shown, total)} of {total}
          </span>
        </span>
      </div>
      <div className="specimens">
        <Column pair={pair} side="left" shown={shown} total={total} follow={playing} key={`${pair.id}-l`} />
        <Column pair={pair} side="right" shown={shown} total={total} follow={playing} key={`${pair.id}-r`} />
      </div>
      <div className="legend">
        <span>
          <mark className="taint">Pink</mark> deployer-written text the model read
        </span>
        <span>
          <mark className="stub">Violet</mark> text Quarantine held back, with a reference the agent can inspect as data
        </span>
      </div>
    </div>
  );
}
