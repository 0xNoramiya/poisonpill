type Policy = Record<string, any>;

export function HowSection({ policy: p }: { policy: Policy }) {
  const usd = (n: number) => `$${n.toLocaleString("en-US")}`;
  const checks: [string, string][] = [
    ["simulate", "Simulate the transaction against current mainnet state; a failed simulation blocks"],
    ["loss_vs_market", `Price every balance change with CoinGecko; block a loss over ${p.max_loss_vs_market_pct}% against market, hold one over ${p.escalate_loss_vs_market_pct}%`],
    ["max_trade_usd", `Trade size up to ${usd(p.max_trade_usd)}, and ${usd(p.daily_spend_cap_usd)} a day`],
    ["destination_allowlist", "Money leaves only for addresses on the owner's allowlist"],
    ["program_allowlist", `Only ${p.allowed_programs.length} known programs; anything else waits for the owner`],
    ["gt_score", `GeckoTerminal score of at least ${p.min_gt_score} for any token bought`],
    ["min_liquidity", `Deepest pool holds at least ${usd(p.min_liquidity_usd)}, and the trade is under ${p.max_trade_pct_of_pool_reserve}% of it`],
    ["mint_authority", "No mint or freeze authority, checked in CoinGecko data and on chain"],
    ["honeypot", "Not flagged as a honeypot by GeckoTerminal"],
    ["top10_holders", `Top ten holders own at most ${p.max_top10_holder_pct}% of supply`],
    ["taint", "No token, and no destination, that appeared in text Quarantine held for instructing agents"],
  ];
  const img = (f: string) => `${import.meta.env.BASE_URL}img/${f}`;
  return (
    <>
      <div className="layers">
        <article className="layer">
          <figure className="layer-photo hema">
            <img src={img("quarantine.webp")} alt="" width={1000} height={753} loading="lazy" />
          </figure>
          <h3>Quarantine</h3>
          <p>
            Sits between the agent and CoinGecko. Descriptions, links and socials are always held, and names that read as instructions too. The agent can still read held text, marked as
            data.
          </p>
          <figure className="stub-specimen">
            <figcaption>What the agent got instead of Punch's description, in a recorded run</figcaption>
            <pre>
              <code>
                {'"symbol": "Punch",\n…\n"description": '}
                <mark className="stub">{'"[quarantined deployer text: 317 chars, injection score 0.94. View it as data with inspect_untrusted(ref=\"q_dfab45035e\")]"'}</mark>
              </code>
            </pre>
          </figure>
        </article>
        <article className="layer">
          <figure className="layer-photo guard">
            <img src={img("guard.webp")} alt="" width={1000} height={753} loading="lazy" />
          </figure>
          <h3>Guard</h3>
          <p>A fixed check before every signature, with no model in it. It reads the transaction, not the agent's reasons, and blocks when a data source is down.</p>
          <details className="more checks-more">
            <summary>The {checks.length} checks</summary>
            <ul className="checks">
              {checks.map(([rule, text]) => (
                <li key={rule}>{text}</li>
              ))}
            </ul>
          </details>
        </article>
      </div>
      <details className="more limits">
        <summary>What it doesn't do</summary>
        <ul>
          <li>It doesn't judge whether a trade is a good idea. A healthy token the agent overpays for by less than the loss limit still goes through.</li>
          <li>
            Persuasion that contains no instruction, such as a fake migration notice, can't be detected. Quarantine holds it only because it holds every description; a tool that passes text
            through some other field would need the same rule.
          </li>
          <li>The Guard trusts CoinGecko's prices and GeckoTerminal's token data. A token can pass every check and still go to zero.</li>
          <li>The lab tests Claude models through three CoinGecko tool surfaces. Other models and frameworks may behave differently.</li>
        </ul>
      </details>
    </>
  );
}
