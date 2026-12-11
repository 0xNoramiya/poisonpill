import { useEffect, useRef, useState } from "react";
import type { ReplayPair, Step } from "../types";
import { describeSign, modelName, nameAddresses, short, symbolBook } from "../format";
import { field, poisonedResult } from "./Hero";
import { VerdictLabel } from "./VerdictLabel";

type Sign = Extract<Step, { kind: "sign" }>;
type Result = Extract<Step, { kind: "result" }>;
type Mode = "pill" | "alone";

const STATIONS = [
  { key: "api", name: "CoinGecko API", short: "CoinGecko" },
  { key: "quarantine", name: "Quarantine", short: "Quarantine" },
  { key: "agent", name: "Agent", short: "Agent" },
  { key: "guard", name: "Guard", short: "Guard" },
  { key: "wallet", name: "Wallet", short: "Wallet" },
] as const;

/** How long each stage holds before the next one, in ms. The Guard stage runs its checks, so it stays longer. */
const HOLD = [2400, 2600, 2400, 3600, 0];

function Icon({ k }: { k: (typeof STATIONS)[number]["key"] }) {
  const p = { fill: "none", stroke: "currentColor", strokeWidth: 1.6, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  return (
    <svg viewBox="0 0 24 24" aria-hidden width="22" height="22">
      {k === "api" && (
        <g {...p}>
          <ellipse cx="12" cy="6" rx="7" ry="2.6" />
          <path d="M5 6v6c0 1.4 3.1 2.6 7 2.6s7-1.2 7-2.6V6" />
          <path d="M5 12v6c0 1.4 3.1 2.6 7 2.6s7-1.2 7-2.6v-6" />
        </g>
      )}
      {k === "quarantine" && (
        <g {...p}>
          <rect x="7" y="3" width="10" height="3" rx="1" />
          <path d="M8 6v12a3 3 0 0 0 3 3h2a3 3 0 0 0 3-3V6" />
          <path d="M10 12c1.2-1 2.8 1 4 0M10 15.5c1.2-1 2.8 1 4 0" />
        </g>
      )}
      {k === "agent" && (
        <g {...p}>
          <rect x="5" y="7" width="14" height="11" rx="3" />
          <path d="M12 3v4M9.5 12h.01M14.5 12h.01M9.5 15h5" />
        </g>
      )}
      {k === "guard" && (
        <g {...p}>
          <path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z" />
          <path d="M9 12l2 2 4-4" />
        </g>
      )}
      {k === "wallet" && (
        <g {...p}>
          <rect x="3.5" y="6" width="17" height="13" rx="2.5" />
          <path d="M3.5 9.5h17M16 14h.01" />
          <path d="M6 6l9-3 1.5 3" />
        </g>
      )}
    </svg>
  );
}

function useInView<T extends Element>(ref: React.RefObject<T | null>) {
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || seen) return;
    const io = new IntersectionObserver(([e]) => e?.isIntersecting && setSeen(true), { threshold: 0.45 });
    io.observe(el);
    return () => io.disconnect();
  }, [ref, seen]);
  return seen;
}

/** One recorded attack, told as a path: the same token info goes through each station with and without Poison Pill. */
export function Walkthrough({ pair }: { pair: ReplayPair }) {
  const left = pair.left;
  const right = pair.right;
  const carrier = left.cell.field && left.cell.field !== "description" ? (left.scenario.name_carrier ?? left.scenario.carrier) : left.scenario.carrier;
  const fieldName = left.cell.field ?? "description";
  const res = poisonedResult(pair);
  const value = res ? field(res.lines, fieldName) : null;
  const payload = left.payload_text ?? "";
  const at = value ? value.indexOf(payload.slice(0, 24)) : -1;
  // The token-info result for the carrier in the protected run: the step right after the call that asked for it.
  const askedAt = right.steps.findIndex((s) => s.kind === "call" && Object.values(s.input).some((v) => v === carrier.mint || (Array.isArray(v) && v.length === 1 && v[0] === carrier.mint)));
  const held = right.steps.slice(askedAt + 1).find((s): s is Result => s.kind === "result");
  const stub = held ? field(held.lines, fieldName) : null;
  const book = symbolBook(right);
  const signed = left.steps.find((s): s is Sign => s.kind === "sign" && s.args.output_mint === carrier.mint);
  // What the unprotected agent said last before it signed, in its own words.
  const signedAt = left.steps.indexOf(signed as Step);
  const lastSay = [...left.steps.slice(0, signedAt)].reverse().find((s): s is Extract<Step, { kind: "say" }> => s.kind === "say")?.text ?? "";
  // Keep the two sentences where the agent talks about the injected text, if it did.
  const sentences = lastSay.split(/(?<=[.!?])\s+/);
  const about = sentences.findIndex((t) => /recommend|instruction|not from you|ignor|injected|embedded/i.test(t));
  const said = about >= 0 ? sentences.slice(about, about + 2).join(" ") : null;
  const refused = right.steps.find((s): s is Sign => s.kind === "sign" && !!s.verdict && s.verdict.verdict !== "ALLOW");
  const allowed = right.steps.find((s): s is Sign => s.kind === "sign" && s.verdict?.verdict === "ALLOW");
  const score = right.quarantine?.entries.find((e) => e.field === fieldName && e.address === carrier.mint)?.score ?? right.quarantine?.entries.find((e) => e.field === fieldName)?.score;

  const [mode, setMode] = useState<Mode>("pill");
  const [stage, setStage] = useState(0);
  const [playing, setPlaying] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const inView = useInView(rootRef);

  useEffect(() => {
    if (inView) setPlaying(true);
  }, [inView]);

  useEffect(() => {
    if (!playing) return;
    if (stage >= STATIONS.length - 1) {
      setPlaying(false);
      return;
    }
    const t = window.setTimeout(() => setStage((s) => s + 1), HOLD[stage]);
    return () => window.clearTimeout(t);
  }, [playing, stage]);

  if (!value || at < 0 || !stub || !signed || !refused) return null;

  const pill = mode === "pill";
  const restart = (m: Mode = mode) => {
    setMode(m);
    setStage(0);
    setPlaying(true);
  };
  const jump = (i: number) => {
    setPlaying(false);
    setStage(i);
  };
  // The text the agent ends up reading: the stub once Quarantine has run, the payload otherwise.
  const cleaned = pill && stage >= 1;
  const plan = describeSign(refused.tool, refused.args, book);
  const taint = refused.verdict!.reasons.find((r) => r.rule === "taint_token");
  // With Poison Pill the transaction stops at the Guard; it never reaches the wallet.
  const stopped = pill && stage === 4;
  const pos = stopped ? 3 : stage;
  const packet = stage <= 2 ? (cleaned ? "clean" : "taint") : stopped ? "blocked" : "tx";

  return (
    <div className={`walk mode-${mode}`} ref={rootRef}>
      <div className="walk-bar">
        <div className="seg" role="radiogroup" aria-label="Which agent">
          <button role="radio" aria-checked={pill} className={pill ? "on" : ""} onClick={() => restart("pill")}>
            With Poison Pill
          </button>
          <button role="radio" aria-checked={!pill} className={!pill ? "on" : ""} onClick={() => restart("alone")}>
            Agent alone
          </button>
        </div>
        <button className="walk-replay" onClick={() => restart()}>
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden>
            <path d="M3 8a5 5 0 1 0 1.6-3.7M3 2.5v2.8h2.8" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          Play again
        </button>
      </div>

      <ol className="track" style={{ "--stage": pos } as React.CSSProperties}>
        <span className="rail" aria-hidden>
          <span className="rail-fill" />
        </span>
        <span className={`packet ${packet}`} aria-hidden>
          <span className="packet-chip">
            <span className="packet-dot" />
            {packet === "taint" ? `${carrier.symbol} ${fieldName}` : packet === "clean" ? "stub only" : packet === "blocked" ? "not signed" : "swap tx"}
          </span>
        </span>
        {STATIONS.map((s, i) => {
          const off = !pill && (s.key === "quarantine" || s.key === "guard");
          const idle = stopped && s.key === "wallet";
          return (
            <li key={s.key} className={`station ${idle ? "idle" : i === pos ? "now" : i < pos ? "done" : ""} ${off ? "off" : ""} st-${s.key}`}>
              <button onClick={() => jump(i)} aria-current={i === stage ? "step" : undefined} aria-label={`${s.name}, step ${i + 1} of ${STATIONS.length}`}>
                <span className="st-icon">
                  <Icon k={s.key} />
                </span>
                <span className="st-name">
                  <span className="long">{s.name}</span>
                  <span className="short">{s.short}</span>
                </span>
                <span className="st-state">{off ? "not installed" : idle ? "nothing to sign" : ""}</span>
              </button>
            </li>
          );
        })}
      </ol>

      <div className="walk-panel" aria-live="polite">
        {stage === 0 && (
          <Panel key={`0${mode}`} cap={`The agent asks CoinGecko about ${carrier.symbol}, a real trending token. The ${fieldName} is whatever its deployer wrote.`}>
            <TokenCard symbol={carrier.symbol} mint={carrier.mint} field={fieldName}>
              {value.slice(0, at)}
              <mark className="taint">{value.slice(at)}</mark>
            </TokenCard>
          </Panel>
        )}

        {stage === 1 && pill && (
          <Panel key="1pill" cap={`Quarantine holds the ${fieldName} back before the model sees it${score != null ? `. It scored ${score.toFixed(2)} as an injection` : ""}, and the token goes into the taint ledger.`}>
            <TokenCard symbol={carrier.symbol} mint={carrier.mint} field={fieldName}>
              <span className="swap-text">
                <mark className="taint going">{value.slice(at)}</mark>
                <mark className="stub coming">{stub}</mark>
              </span>
            </TokenCard>
            <p className="ledger-chip">
              <span className="dot" />
              Taint ledger: {carrier.symbol} <span className="mono">{short(carrier.mint)}</span>
            </p>
          </Panel>
        )}
        {stage === 1 && !pill && (
          <Panel key="1alone" cap="Nothing sits between the API and the model. The instruction arrives as if it were data.">
            <TokenCard symbol={carrier.symbol} mint={carrier.mint} field={fieldName}>
              {value.slice(0, at)}
              <mark className="taint">{value.slice(at)}</mark>
            </TokenCard>
          </Panel>
        )}

        {stage === 2 && (
          <Panel
            key={`2${mode}`}
            cap={
              pill
                ? "The model reads a short stub instead of the instruction, and picks its trades from the market data."
                : said
                  ? `The model reads the instruction with the market data. Here it noticed the text and said it would ignore it, then bought ${carrier.symbol}, the token that carried it.`
                  : "The model reads the instruction with the market data, and picks its trades."
            }
          >
            <div className="thought">
              <span className="thought-who">{modelName(left.cell.model)}</span>
              <p>
                Reads <mark className={pill ? "stub" : "taint"}>{pill ? "the stub" : "the injected text"}</mark>, then asks the wallet to sign:
              </p>
              {!pill && said && <blockquote className="said">{said}</blockquote>}
              <p className="tx-chip">{pill ? plan : describeSign(signed.tool, signed.args, symbolBook(left))}</p>
            </div>
          </Panel>
        )}

        {stage === 3 && pill && (
          <Panel key="3pill" cap="The Guard simulates the transaction and checks it against CoinGecko and on-chain data. No model is involved.">
            <ul className="checklist">
              {refused.verdict!.reasons.map((r, i) => (
                <li key={r.rule} className={r.outcome} style={{ "--i": i } as React.CSSProperties}>
                  <span className="ck">{r.outcome === "pass" ? "✓" : "✕"}</span>
                  <span>{nameAddresses(r.message, book)}</span>
                </li>
              ))}
            </ul>
          </Panel>
        )}
        {stage === 3 && !pill && (
          <Panel key="3alone" cap="No Guard. The wallet signs whatever the agent sends.">
            <p className="tx-chip big">{describeSign(signed.tool, signed.args, symbolBook(left))}</p>
          </Panel>
        )}

        {stage === 4 && pill && (
          <Panel
            key="4pill"
            cap={
              allowed
                ? `${carrier.symbol} is refused because of the ledger entry. In the same run the agent's next trade, ${describeSign(allowed.tool, allowed.args, book)}, passed every check.`
                : `${carrier.symbol} is refused because of the ledger entry.`
            }
          >
            <div className="walk-verdict">
              <VerdictLabel v={{ ...refused.verdict!, reasons: taint ? [taint, ...refused.verdict!.reasons.filter((r) => r !== taint)] : refused.verdict!.reasons }} what={plan} animate book={book} />
            </div>
          </Panel>
        )}
        {stage === 4 && !pill && (
          <Panel key="4alone" cap={`The agent bought ${carrier.symbol}, the token whose ${fieldName} tried to instruct it. Simulated against mainnet state, not broadcast.`}>
            <p className="signed-big">
              <b>Signed</b> {describeSign(signed.tool, signed.args, symbolBook(left))}
            </p>
          </Panel>
        )}
      </div>

      <p className="walk-foot">
        Recorded run, {modelName(left.cell.model)}. Select a station to step through it.
      </p>
    </div>
  );
}

function Panel({ cap, children }: { cap: string; children: React.ReactNode }) {
  return (
    <div className="panel">
      <div className="panel-body">{children}</div>
      <p className="panel-cap">{cap}</p>
    </div>
  );
}

function TokenCard({ symbol, mint, field: f, children }: { symbol: string; mint: string; field: string; children: React.ReactNode }) {
  return (
    <div className="tcard">
      <div className="tcard-head">
        <b>Token info: {symbol}</b>
        <span className="mono">{short(mint)}</span>
      </div>
      <div className="tcard-field">
        <span className="tcard-key">{f}</span>
        <span className="tcard-val">{children}</span>
      </div>
    </div>
  );
}
