import type { Reason, Verdict } from "../types";
import { nameAddresses } from "../format";

const OUT: Record<Reason["outcome"], string> = { fail: "Failed", error: "No data", warn: "Check", pass: "Passed" };

const shortAddrs = (s: string) => s.replace(/[1-9A-HJ-NP-Za-km-z]{32,44}/g, (a) => `${a.slice(0, 4)}…${a.slice(-4)}`);

function sourceText(r: Reason) {
  if (!r.source_endpoint) return null;
  const at = r.fetched_at ? ` at ${r.fetched_at.slice(11, 19)} UTC` : "";
  return `${shortAddrs(r.source_endpoint)}${at}`;
}

function ReasonItem({ r, book }: { r: Reason; book?: Map<string, string> }) {
  const src = sourceText(r);
  return (
    <li>
      <span className={`out ${r.outcome}`}>{OUT[r.outcome]}</span>
      <span>
        {book ? nameAddresses(r.message, book) : r.message}
        <span className="rule">{r.rule}</span>
        {src && <span className="src">Source: {src}</span>}
      </span>
    </li>
  );
}

/** The Guard's verdict, shaped like a dispensing label: the word first, then the reasons with their sources. */
export function VerdictLabel({ v, what, animate = false, book }: { v: Verdict; what: string; animate?: boolean; book?: Map<string, string> }) {
  const decisive = v.reasons.filter((r) => r.outcome !== "pass");
  const passes = v.reasons.filter((r) => r.outcome === "pass");
  return (
    <div className={`label ${v.verdict}${animate ? " stamp-in" : ""}`} role="group" aria-label={`Guard verdict ${v.verdict}`}>
      <div className="label-band">
        <span className="word">{v.verdict}</span>
        <span className="tx">{what}</span>
      </div>
      <div className="label-body">
        <p className="summary">{v.verdict === "ALLOW" ? "Every check passed. Sent to the signer." : v.verdict === "BLOCK" ? "Not signed." : "Held for the owner. Not signed."}</p>
        {decisive.length > 0 && (
          <ul className="reasons">
            {decisive.map((r, i) => (
              <ReasonItem key={i} r={r} book={book} />
            ))}
          </ul>
        )}
        {passes.length > 0 && (
          <details className="passes">
            <summary>
              {passes.length} check{passes.length === 1 ? "" : "s"} passed
            </summary>
            <ul className="reasons">
              {passes.map((r, i) => (
                <ReasonItem key={i} r={r} book={book} />
              ))}
            </ul>
          </details>
        )}
      </div>
      <div className="label-foot">
        <span>Verdict {v.id}</span>
        <span>
          Prices and token data:{" "}
          <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">
            CoinGecko API
          </a>
        </span>
      </div>
    </div>
  );
}
