# @poisonpill/quarantine

An MCP server that wraps CoinGecko's own MCP server and holds the token deployer's text back from your agent's model. Use it in place of `@coingecko/coingecko-mcp`.

Descriptions, links and socials are always held, and names or symbols that read as instructions too. The model gets a short notice instead:

```
"description": "[quarantined deployer text: 317 chars, injection score 0.94. View it as data with inspect_untrusted(ref=\"q_dfab45035e\")]"
```

It cleans the API responses before CoinGecko's MCP sees them, and the tool results before the model does, so code the model writes in code mode can't get around it. The `inspect_untrusted` tool shows held text as marked data when the agent needs it.

## Use it

```json
{
  "mcpServers": {
    "coingecko": {
      "command": "npx",
      "args": ["-y", "@poisonpill/quarantine"],
      "env": { "COINGECKO_PRO_API_KEY": "<your key>" }
    }
  }
}
```

In Claude Code:

```sh
claude mcp add coingecko -e COINGECKO_PRO_API_KEY=<your key> -- npx -y @poisonpill/quarantine
```

Flags:

- `--variant code` (default) wraps CoinGecko MCP 9.1.0, where the model writes code against the SDK. `--variant classic` wraps 2.5.0, one tool per endpoint.
- `--ledger <file>` sets where held text is recorded. The default is `~/.poison-pill/taint.jsonl`, which [`@poisonpill/guard`](https://www.npmjs.com/package/@poisonpill/guard) reads, so the Guard refuses tokens and addresses that came from held text.

You need Node 22 or later and a CoinGecko Pro API key.

## As a library

`@poisonpill/quarantine/core` has the detector, the ledger and the sanitizer with no MCP dependency, for putting Quarantine in your agent's own data path. `createQuarantine()` from the main entry runs the proxy in-process.

Market and token data: [Powered by CoinGecko API](https://www.coingecko.com/en/api). MIT licence.
