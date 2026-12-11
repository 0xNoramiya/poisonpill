import { useEffect, useState } from "react";
import type { Live, ReplayPair, Summary } from "./types";
import { ReplaySection } from "./components/Replay";
import { LiveSection } from "./components/Live";
import { LabSection } from "./components/Lab";
import { HowSection } from "./components/How";
import { Hero } from "./components/Hero";
import { Walkthrough } from "./components/Walkthrough";
import { InstallSection } from "./components/Install";

interface Data {
  replays: ReplayPair[];
  summary: Summary;
  live: Live | null;
  policy: Record<string, unknown>;
}

const get = (f: string) => fetch(`${import.meta.env.BASE_URL}data/${f}`).then((r) => (r.ok ? r.json() : null));

function Capsule() {
  return (
    <svg viewBox="0 0 32 32" aria-hidden>
      <g transform="rotate(-40 16 16)">
        <path d="M16 6h-4a6 6 0 0 0 0 20h4z" fill="var(--eosin)" />
        <path d="M16 6h4a6 6 0 0 1 0 20h-4z" fill="var(--hema)" />
      </g>
    </svg>
  );
}

export function App() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([get("replays.json"), get("summary.json"), get("live.json"), get("policy.json")])
      .then(([replays, summary, live, policy]) => {
        if (!replays || !summary) throw new Error("The recorded data files are missing. Run the dashboard export, then reload.");
        setData({ replays, summary, live, policy });
      })
      .catch((e) => setError(e.message));
  }, []);


  return (
    <>
      <header className="top">
        <div className="wrap">
          <a className="brand" href="#top">
            <Capsule />
            Poison Pill
          </a>
          <nav aria-label="Sections">
            <a href="#walkthrough">How it works</a>
            <a href="#replay">Replay</a>
            <a href="#mainnet">On mainnet</a>
            <a href="#lab">Lab results</a>
            <a href="#how">Inside the layers</a>
            <a href="#install">Install</a>
            <a href="https://youtu.be/HJ18mBetKrI">Demo video</a>
            <a href="https://github.com/0xNoramiya/poisonpill">GitHub</a>
          </nav>
        </div>
      </header>

      <main id="top">
        {error && <p className="wrap loading">{error}</p>}
        {!data && !error && <p className="wrap loading">Loading recorded runs</p>}

        {data && (
          <>
            <div className="stage">
              <Hero summary={data.summary} live={data.live} />

              {data.replays[0] && (
                <section className="walk-section" id="walkthrough" aria-labelledby="walk-title">
                  <div className="wrap">
                    <div className="section-head">
                      <h2 id="walk-title">One attack, step by step</h2>
                      <p>A real trending token, with attack text in its description. Follow it from CoinGecko to the wallet, then switch off Poison Pill and watch again.</p>
                    </div>
                    <Walkthrough pair={data.replays[0]} />
                  </div>
                </section>
              )}

              <section className="replay-section" id="replay" aria-labelledby="replay-title">
                <div className="wrap">
                  <div className="section-head">
                    <h2 id="replay-title">The full recorded runs</h2>
                    <p>Every tool call and every answer, side by side. Only the right-hand agent has Poison Pill.</p>
                  </div>
                  <ReplaySection pairs={data.replays} />
                </div>
              </section>
            </div>

            <div className="sheet">
              {data.live && (
                <section className="block" id="mainnet" aria-labelledby="mainnet-title">
                  <div className="wrap">
                    <div className="section-head">
                      <h2 id="mainnet-title">The same Guard, on mainnet</h2>
                      <p>
                        A funded agent wallet, the same wallet code the agent uses, real transactions. The drain is stopped before signing. The honest swap lands. A route through a program
                        the policy doesn't know waits for the owner.
                      </p>
                    </div>
                    <LiveSection live={data.live} />
                  </div>
                </section>
              )}

              <section className="block" id="lab" aria-labelledby="lab-title">
                <div className="wrap">
                  <div className="plate">
                    <img src={`${import.meta.env.BASE_URL}img/lab.webp`} alt="" width={1344} height={752} loading="lazy" />
                    <div className="plate-copy">
                      <h2 id="lab-title">Lab results</h2>
                      <p>
                        {data.summary.runs} recorded runs of one trading agent on real CoinGecko market data, with attack text written into real trending tokens. Local copies only; nothing
                        was deployed or broadcast.
                      </p>
                    </div>
                  </div>
                  <LabSection s={data.summary} />
                </div>
              </section>

              <section className="block" id="how" aria-labelledby="how-title">
                <div className="wrap">
                  <div className="section-head">
                    <h2 id="how-title">Inside the two layers</h2>
                    <p>Quarantine decides what the model reads. The Guard decides what the wallet signs, so it holds even when the agent has been fooled.</p>
                  </div>
                  <HowSection policy={data.policy} />
                </div>
              </section>

              <section className="block" id="install" aria-labelledby="install-title">
                <div className="wrap">
                  <div className="section-head">
                    <h2 id="install-title">Add it to your agent</h2>
                    <p>Three packages, MIT licensed. Pick the one that matches where your agent runs.</p>
                  </div>
                  <InstallSection />
                </div>
              </section>
            </div>
          </>
        )}
      </main>

      <footer>
        <div className="wrap">
          <div>
            <p>
              Market and token data:{" "}
              <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">
                Powered by CoinGecko API
              </a>
              .
            </p>
            <p>
              On-chain data provided by{" "}
              <a href="https://www.geckoterminal.com" target="_blank" rel="noreferrer">
                GeckoTerminal
              </a>
              .
            </p>
          </div>
          <p>Built for Long Tail, the CoinGecko and Superteam hackathon, December 2026. The runs on this page are replays of recorded lab runs and real mainnet transactions. Source, run files and method: <a href="https://github.com/0xNoramiya/poisonpill">github.com/0xNoramiya/poisonpill</a>.</p>
        </div>
      </footer>
    </>
  );
}
