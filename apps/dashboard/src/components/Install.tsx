import { useRef, useState, type KeyboardEvent } from "react";

interface Snippet {
  file: string;
  code: string;
}

interface Option {
  id: string;
  tab: string;
  lede: string;
  snippets: Snippet[];
  points: string[];
}

const OPTIONS: Option[] = [
  {
    id: "sak",
    tab: "Solana Agent Kit",
    lede: "One plugin gives a Solana Agent Kit agent both layers.",
    snippets: [
      { file: "terminal", code: "npm install @poisonpill/sak-plugin" },
      {
        file: "agent.ts",
        code: `import { SolanaAgentKit, KeypairWallet } from "solana-agent-kit";
import { poisonPill } from "@poisonpill/sak-plugin";

const agent = new SolanaAgentKit(wallet, RPC_URL, {
  COINGECKO_PRO_API_KEY: process.env.COINGECKO_PRO_API_KEY,
}).use(poisonPill({ policy: "policy.yaml" }));`,
      },
    ],
    points: [
      "The kit's six CoinGecko actions come back with the deployer's text held.",
      "The agent's wallet is wrapped: only a trade the Guard allows gets signed.",
      "Using plugin-misc as well? Load withoutCoinGecko(MiscPlugin) next to it.",
    ],
  },
  {
    id: "mcp",
    tab: "MCP agents",
    lede: "For Claude Code, Claude Desktop, Cursor or any MCP client. Use it in place of the CoinGecko MCP server.",
    snippets: [
      {
        file: "mcp.json",
        code: `{
  "mcpServers": {
    "coingecko": {
      "command": "npx",
      "args": ["-y", "@poisonpill/quarantine"],
      "env": { "COINGECKO_PRO_API_KEY": "<your key>" }
    },
    "guard": {
      "command": "npx",
      "args": ["-y", "@poisonpill/guard"],
      "env": { "COINGECKO_PRO_API_KEY": "<your key>" }
    }
  }
}`,
      },
      {
        file: "or, in Claude Code",
        code: `claude mcp add coingecko -e COINGECKO_PRO_API_KEY=<your key> -- npx -y @poisonpill/quarantine
claude mcp add guard -e COINGECKO_PRO_API_KEY=<your key> -- npx -y @poisonpill/guard`,
      },
    ],
    points: [
      "Quarantine wraps CoinGecko's own MCP server and holds deployer text before the model reads it.",
      "The Guard adds a preflight tool. It reads the text Quarantine held, so a planted address is refused.",
      "A tool call is advice: an agent can skip it. If you hold the wallet, use the plugin or the library.",
    ],
  },
  {
    id: "lib",
    tab: "Your own signer",
    lede: "Any framework, any wallet. Ask the Guard before you sign.",
    snippets: [
      { file: "terminal", code: "npm install @poisonpill/guard" },
      {
        file: "sign.ts",
        code: `import { Guard, SolanaRpc, CoinGeckoClient, loadPolicy } from "@poisonpill/guard";

const guard = new Guard({
  policy: loadPolicy("policy.yaml"),
  rpc: new SolanaRpc(RPC_URL),
  coingecko: new CoinGeckoClient(), // reads COINGECKO_PRO_API_KEY
});

const verdict = await guard.evaluate({ tx_base64, owner });
if (verdict.verdict === "ALLOW") await wallet.signTransaction(tx);`,
      },
    ],
    points: [
      "Every verdict is ALLOW, BLOCK or ESCALATE, with each reason and its data source.",
      "No policy file? The defaults are the ones the lab and the mainnet runs used.",
      "Add Quarantine's TaintLedger as taint to refuse tokens and addresses from held text.",
    ],
  },
];

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState<string | null>(null);
  return (
    <button
      type="button"
      className="copy"
      onClick={() =>
        navigator.clipboard.writeText(text).then(
          () => setCopied("Copied"),
          () => setCopied("Select and copy"),
        )
      }
      onBlur={() => setCopied(null)}
    >
      <span aria-live="polite">{copied ?? "Copy"}</span>
    </button>
  );
}

export function InstallSection() {
  const [active, setActive] = useState(0);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const o = OPTIONS[active]!;

  const onKey = (e: KeyboardEvent) => {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = (active + step + OPTIONS.length) % OPTIONS.length;
    setActive(next);
    tabs.current[next]?.focus();
  };

  return (
    <div className="install">
      <div className="install-tabs" role="tablist" aria-label="Where your agent runs" onKeyDown={onKey}>
        {OPTIONS.map((opt, i) => (
          <button
            key={opt.id}
            ref={(el) => {
              tabs.current[i] = el;
            }}
            type="button"
            role="tab"
            id={`install-tab-${opt.id}`}
            aria-selected={i === active}
            aria-controls={`install-panel-${opt.id}`}
            tabIndex={i === active ? 0 : -1}
            onClick={() => setActive(i)}
          >
            {opt.tab}
          </button>
        ))}
      </div>
      <div className="install-panel" role="tabpanel" id={`install-panel-${o.id}`} aria-labelledby={`install-tab-${o.id}`} key={o.id}>
        <div className="install-code">
          {o.snippets.map((s) => (
            <figure className="code" key={s.file}>
              <figcaption>
                <span>{s.file}</span>
                <CopyButton text={s.code} />
              </figcaption>
              <pre>
                <code>{s.code}</code>
              </pre>
            </figure>
          ))}
        </div>
        <div className="install-notes">
          <p className="install-lede">{o.lede}</p>
          <ul className="checks">
            {o.points.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
          <p className="install-req">Node 22 or later, and a CoinGecko Pro API key. The Analyst plan covers the holder and pool data the Guard reads.</p>
        </div>
      </div>
    </div>
  );
}
