# poison-pill

This package holds the name. It has no functionality.

Poison Pill keeps token deployers' text away from a Solana trading agent's model, and checks every transaction against CoinGecko data before the wallet signs. It is written in TypeScript and ships on npm:

- [`@poisonpill/sak-plugin`](https://www.npmjs.com/package/@poisonpill/sak-plugin): both layers for Solana Agent Kit, from one `.use()` call.
- [`@poisonpill/quarantine`](https://www.npmjs.com/package/@poisonpill/quarantine): an MCP server for Claude Code, Claude Desktop, Cursor and any MCP client, in place of the CoinGecko MCP server.
- [`@poisonpill/guard`](https://www.npmjs.com/package/@poisonpill/guard): the pre-sign check, as a library and an MCP server.

Python agents can use the two MCP servers today through any MCP client library.
