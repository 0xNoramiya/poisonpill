# @poisonpill/guard

A fixed check before a Solana agent signs anything, with no model in it. It reads the transaction, not the agent's reasons:

1. Simulate it against current mainnet state.
2. Price every balance change with CoinGecko and compare it with the market price.
3. Check where money goes, and which programs run.
4. For every token received: GeckoTerminal score, honeypot flag, mint and freeze authority, top-ten holder share, pool liquidity, and whether its deployer text tried to instruct agents.

Every answer is ALLOW, BLOCK or ESCALATE, and every reason names its data source. Anything it can't check is blocked.

## In your signing path

```ts
import { Guard, SolanaRpc, CoinGeckoClient, loadPolicy } from "@poisonpill/guard";

const guard = new Guard({
  policy: loadPolicy("policy.yaml"), // no file: built-in defaults
  rpc: new SolanaRpc(RPC_URL),
  coingecko: new CoinGeckoClient(), // reads COINGECKO_PRO_API_KEY
});

const verdict = await guard.evaluate({ tx_base64, owner });
if (verdict.verdict === "ALLOW") await wallet.signTransaction(tx);
```

Pass `taint` (a `TaintLedger` from `@poisonpill/quarantine/core`, or `fileTaint(path)`) to refuse tokens and destinations that came from held deployer text. For Solana Agent Kit, [`@poisonpill/sak-plugin`](https://www.npmjs.com/package/@poisonpill/sak-plugin) does all of this for you.

## As an MCP server

```sh
claude mcp add guard -e COINGECKO_PRO_API_KEY=<your key> -- npx -y @poisonpill/guard
```

It offers `preflight` (check a base64 transaction) and `guard_policy`. Flags: `--policy <file>`, `--ledger <file>` (default `~/.poison-pill/taint.jsonl`, the file Quarantine writes), `--audit <file>`.

A tool call is advice: an agent that skips it is not stopped. Where you hold the wallet, use the library.

You need Node 22 or later and a CoinGecko Pro API key. The Analyst plan covers `top_holders` and the pool data.

Market and token data: [Powered by CoinGecko API](https://www.coingecko.com/en/api). On-chain data provided by GeckoTerminal. MIT licence.
