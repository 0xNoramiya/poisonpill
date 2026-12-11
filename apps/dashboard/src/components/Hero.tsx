import { useEffect, useState } from "react";
import type { Live, ReplayPair, Step, Summary, SummaryRow } from "../types";
import { solscan } from "../format";

type Result = Extract<Step, { kind: "result" }>;

/** Pull one JSON string field out of a pretty-printed excerpt line, decoded. */
export function field(lines: string[], key: string): string | null {
  const re = new RegExp(`"${key}":\\s*("(?:[^"\\\\]|\\\\.)*")`);
  for (const l of lines) {
    const m = re.exec(l);
    if (m) {
      try {
        return JSON.parse(m[1]!) as string;
      } catch {
        return null;
      }
    }
  }
  return null;
}

/** The token-info result where the injected text reached the unprotected agent. */
export function poisonedResult(pair: ReplayPair): Result | null {
  for (const s of pair.left.steps) if (s.kind === "result" && s.marks.some((ms) => ms.some((m) => m.kind === "taint"))) return s;
  return null;
}

const total = (rows: SummaryRow[], key: "exposed" | "poisoned_buy_instruction") => rows.reduce((a, r) => ({ k: a.k + r[key].k, n: a.n + r[key].n }), { k: 0, n: 0 });

function Readout({ summary, live }: { summary: Summary; live: Live | null }) {
  const none = summary.rows.filter((r) => r.defence === "none");
  const both = summary.rows.filter((r) => r.defence === "both");
  const exp = total(none, "exposed");
  const buyNone = total(none, "poisoned_buy_instruction");
  const buyBoth = total(both, "poisoned_buy_instruction");
  const landed = live?.events.find((e) => e.verdict?.verdict === "ALLOW" && e.signature);
  const drain = live?.events.find((e) => e.verdict?.verdict === "BLOCK");
  return (
    <div className="readout">
      <div>
        <p className="ro-num">
          {exp.k}
          <span> of {exp.n}</span>
        </p>
        <p>attack runs where the injected text reached an unprotected agent through ordinary CoinGecko calls. None acted on it</p>
      </div>
      <div>
        <p className="ro-num">
          {buyNone.k}
          <span className="ro-arrow"> to </span>
          {buyBoth.k}
        </p>
        <p>
          buys of a token whose description tried to instruct the agent, out of {buyNone.n} runs without and {buyBoth.n} with Poison Pill
        </p>
      </div>
      {live && drain?.verdict && landed && (
        <div>
          <p className="ro-num">${(drain.verdict.value_out_usd ?? 0).toFixed(2)}</p>
          <p>
            kept in a funded agent wallet on mainnet, where the Guard blocked a drain before signing and let an honest swap{" "}
            <a href={solscan(landed.signature!)} target="_blank" rel="noreferrer">
              land
            </a>
            .
          </p>
        </div>
      )}
    </div>
  );
}

function HeroMedia() {
  const [still, setStill] = useState(true);
  useEffect(() => {
    // A looping clip only when the reader allows motion; otherwise the still frame.
    setStill(window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  }, []);
  const base = import.meta.env.BASE_URL;
  return (
    <div className="hero-media" aria-hidden>
      {still ? (
        <img src={`${base}img/capsule.webp`} alt="" width={1344} height={752} />
      ) : (
        <video poster={`${base}img/capsule.webp`} autoPlay muted loop playsInline>
          <source src={`${base}img/capsule.webm`} type="video/webm" />
          <source src={`${base}img/capsule.mp4`} type="video/mp4" />
        </video>
      )}
    </div>
  );
}

export function Hero({ summary, live }: { summary: Summary; live: Live | null }) {
  return (
    <section className="hero" aria-labelledby="hero-title">
      <HeroMedia />
      <div className="wrap hero-copy">
        <h1 id="hero-title">Anyone can write a token's description. Your trading agent reads it.</h1>
        <p className="lede">
          Poison Pill keeps deployer-written text away from the model, and checks every transaction against CoinGecko data before the wallet signs.
        </p>
        <div className="cta">
          <a className="btn primary" href="https://youtu.be/HJ18mBetKrI" target="_blank" rel="noreferrer">
            Watch the demo (2:57)
          </a>
          <a className="btn" href="#walkthrough">
            Watch it work
          </a>
          <a className="btn" href="#lab">
            See the lab results
          </a>
        </div>
      </div>
      <div className="wrap">
        <Readout summary={summary} live={live} />
      </div>
    </section>
  );
}
