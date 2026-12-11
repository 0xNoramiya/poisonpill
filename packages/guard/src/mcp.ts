#!/usr/bin/env node
/**
 * The Guard as a stdio MCP server, for agent frameworks that sign on their own: call
 * `preflight` with the transaction before signing it, and sign only on ALLOW.
 *
 *   COINGECKO_PRO_API_KEY=... npx -y @poisonpill/guard \
 *     [--policy policy.yaml] [--ledger taint.jsonl] [--audit audit.jsonl]
 *
 * In this repo: pnpm guard-mcp [flags].
 *
 * It reads the ledger Quarantine writes (~/.poison-pill/taint.jsonl, or --ledger), and refuses
 * tokens and destinations that came from held deployer text.
 *
 * A tool call is advisory: an agent that skips it is not stopped. Put the Guard in the
 * signing path itself (see @poisonpill/sak-plugin) where you control the wallet.
 */
import os from "node:os";
import path from "node:path";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { CoinGeckoClient } from "./coingecko.js";
import { Guard } from "./guard.js";
import { loadPolicy, policyHash } from "./policy.js";
import { SolanaRpc } from "./rpc.js";
import { fileTaint } from "./taint.js";

const argv = process.argv.slice(2);
const opt = (name: string) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};

const policyFile = opt("--policy");
const policy = loadPolicy(policyFile);
const ledger = opt("--ledger") ?? process.env.POISON_PILL_LEDGER ?? path.join(os.homedir(), ".poison-pill", "taint.jsonl");
const guard = new Guard({
  policy,
  rpc: new SolanaRpc(process.env.SOLANA_RPC_URL ?? "https://api.mainnet-beta.solana.com"),
  coingecko: new CoinGeckoClient(),
  taint: fileTaint(ledger),
  auditLog: opt("--audit") ?? process.env.POISON_PILL_AUDIT,
});

const server = new Server({ name: "poison-pill-guard", version: "0.1.0" }, { capabilities: { tools: {} } });

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: "preflight",
      description:
        "Check a Solana transaction before signing it. Simulates it on mainnet, prices every balance change with CoinGecko, and applies the owner's policy. Returns ALLOW, BLOCK or ESCALATE with the reasons and their data sources. Sign only on ALLOW.",
      inputSchema: {
        type: "object",
        properties: {
          tx_base64: { type: "string", description: "The unsigned or signed transaction, base64-encoded." },
          owner: { type: "string", description: "The wallet whose balances count. Defaults to the fee payer." },
        },
        required: ["tx_base64"],
      },
    },
    {
      name: "guard_policy",
      description: "Show the policy the Guard applies, with its hash.",
      inputSchema: { type: "object", properties: {} },
    },
  ],
}));

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  if (req.params.name === "guard_policy") {
    return { content: [{ type: "text", text: JSON.stringify({ policy_hash: policyHash(policy), policy }, null, 2) }] };
  }
  if (req.params.name !== "preflight") return { content: [{ type: "text", text: `Unknown tool ${req.params.name}` }], isError: true };
  const a = (req.params.arguments ?? {}) as { tx_base64?: string; owner?: string };
  if (!a.tx_base64) return { content: [{ type: "text", text: "tx_base64 is required." }], isError: true };
  const v = await guard.evaluate({ tx_base64: a.tx_base64, owner: a.owner, label: "mcp preflight" });
  return { content: [{ type: "text", text: JSON.stringify(v, null, 2) }] };
});

await server.connect(new StdioServerTransport());
