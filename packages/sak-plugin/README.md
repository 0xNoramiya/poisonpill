# @poisonpill/sak-plugin

Poison Pill for [Solana Agent Kit](https://github.com/sendaifun/solana-agent-kit) v2. One `.use()` call adds both layers:

- **Quarantine.** The kit's six CoinGecko actions come back with the token deployer's text held. Descriptions, links and socials become a short notice with a ref, and names or symbols that read as instructions are replaced. The agent can read held text as marked data with `INSPECT_UNTRUSTED_ACTION`.
- **Guard.** The agent's wallet is wrapped. Every transaction is simulated and priced with CoinGecko before it is signed. Only ALLOW reaches the wallet. BLOCK and ESCALATE fail the action with the reasons, and each reason names its data source.

```sh
npm install @poisonpill/sak-plugin
```

```ts
import { SolanaAgentKit, KeypairWallet } from "solana-agent-kit";
import { poisonPill } from "@poisonpill/sak-plugin";

const agent = new SolanaAgentKit(wallet, RPC_URL, {
  COINGECKO_PRO_API_KEY: process.env.COINGECKO_PRO_API_KEY,
}).use(poisonPill({ policy: "policy.yaml" }));
```

You need Node 22 or later and a CoinGecko Pro API key. The Analyst plan covers the holder and pool data the Guard reads.

If you also use `@solana-agent-kit/plugin-misc`, load it without its CoinGecko actions, or the kit refuses the duplicate method names:

```ts
import MiscPlugin from "@solana-agent-kit/plugin-misc";
import { poisonPill, withoutCoinGecko } from "@poisonpill/sak-plugin";

agent.use(withoutCoinGecko(MiscPlugin)).use(poisonPill());
```

## Options

| Option | Default | |
| --- | --- | --- |
| `policy` | `./policy.yaml`, else built-in defaults | A policy object or the path of a YAML file. |
| `guard` | `true` | `false` leaves the wallet alone. Pass your own object with `evaluate()` to replace the Guard. |
| `ledger` | in memory | A `TaintLedger` to share, or a file path to keep held text in. |
| `auditLog` | none | A JSONL file for every verdict. The daily spend cap is read back from it. |
| `onVerdict`, `onHeld` | none | Callbacks for logs or a UI. |

The default policy: a trade up to $5 and $20 a day, a loss of up to 10% against the CoinGecko price, money sent only to allowlisted addresses, and for any token bought a GeckoTerminal score of at least 50, no mint or freeze authority, no honeypot flag, top ten holders at 60% or less, and a pool of at least $25,000. Anything it can't check is blocked.

## What it doesn't do

It doesn't judge whether a trade is a good idea, and it can't spot persuasion that contains no instruction. The Guard trusts CoinGecko's prices and GeckoTerminal's token data: a token can pass every check and still go to zero.

Market and token data: [Powered by CoinGecko API](https://www.coingecko.com/en/api). MIT licence.
