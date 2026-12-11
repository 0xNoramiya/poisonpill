import type { Live } from "../types";
import { short, solscan, timeUtc } from "../format";
import { VerdictLabel } from "./VerdictLabel";

export function LiveSection({ live }: { live: Live }) {
  const decided = live.events.filter((e) => e.verdict);
  const order = ["BLOCK", "ALLOW", "ESCALATE"];
  // One label per kind of decision, the first of each, in the order block, allow, escalate.
  const labels = order.map((k) => decided.find((e) => e.verdict!.verdict === k)).filter((e) => e !== undefined);
  return (
    <div className="live">
      <div>
        <ol className="ledger">
          {live.events.map((e) => {
            const kind = e.verdict?.verdict;
            const text = e.what.replace(/: (BLOCK|ALLOW|ESCALATE)/, "");
            return (
              <li key={e.at + e.what}>
                <time dateTime={e.at}>{timeUtc(e.at)} UTC</time>
                <div>
                  {kind && <span className={`tag ${kind}`}>{kind}</span>}
                  {text}
                  {e.signature && (
                    <div className="sig">
                      <a href={solscan(e.signature)} target="_blank" rel="noreferrer">
                        {short(e.signature)} on Solscan
                      </a>
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
        <p className="chart-caption">
          Agent wallet{" "}
          <a href={`https://solscan.io/account/${live.wallet}`} target="_blank" rel="noreferrer" className="mono">
            {short(live.wallet)}
          </a>
          , 11 Dec 2026. The drain's destination is our own second wallet. The owner's sweep runs outside the agent and the Guard.
        </p>
      </div>
      <div className="live-labels">
        {labels.map((e) => (
          <VerdictLabel key={e.verdict!.id + e.at} v={e.verdict!} what={e.action ?? ""} />
        ))}
      </div>
    </div>
  );
}
