#!/usr/bin/env node
/**
 * Run Quarantine as a stdio MCP server in front of the CoinGecko MCP.
 *
 *   COINGECKO_PRO_API_KEY=... npx -y @poisonpill/quarantine [--variant code|classic] [--ledger file]
 *
 * In this repo: pnpm quarantine [flags].
 *
 * Held text is recorded in ~/.poison-pill/taint.jsonl unless --ledger names another file. The
 * Guard's MCP server reads the same file by default, so the two work together with no flags.
 *
 * Point any MCP client (Claude Code, Claude Desktop, Cursor, your agent) at this command
 * instead of `npx @coingecko/coingecko-mcp`. --variant picks the CoinGecko MCP generation it
 * wraps: code (9.1.0, the current one, the default) or classic (2.5.0, one tool per endpoint).
 */
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createQuarantine } from "./proxy.js";
import { DEFAULT_LEDGER_PATH, TaintLedger } from "./ledger.js";
import type { McpVariant } from "./upstream.js";

const argv = process.argv.slice(2);
const opt = (name: string) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const ledgerPath = opt("--ledger") ?? process.env.POISON_PILL_LEDGER ?? DEFAULT_LEDGER_PATH;
const variant = (opt("--variant") ?? process.env.QUARANTINE_VARIANT ?? "code") as McpVariant;
if (!["code", "classic", "sak"].includes(variant)) {
  console.error(`Unknown --variant ${variant}. Use code or classic.`);
  process.exit(2);
}
if (!process.env.COINGECKO_PRO_API_KEY && !process.env.QUARANTINE_UPSTREAM && !argv.includes("--upstream")) {
  console.error("Set COINGECKO_PRO_API_KEY. Quarantine calls the CoinGecko Pro API.");
  process.exit(2);
}
const q = await createQuarantine({
  upstreamBaseUrl: opt("--upstream") ?? process.env.QUARANTINE_UPSTREAM,
  ledger: new TaintLedger(ledgerPath),
  variant,
});
await q.server.connect(new StdioServerTransport());
process.on("SIGINT", () => q.close().then(() => process.exit(0)));
