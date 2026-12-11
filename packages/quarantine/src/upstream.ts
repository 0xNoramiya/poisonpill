import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { COINGECKO_PRO_BASE } from "@poisonpill/gateway";
import { createSakCoinGeckoServer } from "./sak-upstream.js";

/** Find an installed package directory by walking up from this file. */
function packageDir(name: string): string {
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (;;) {
    const candidate = path.join(dir, "node_modules", name);
    if (fs.existsSync(path.join(candidate, "package.json"))) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) throw new Error(`Cannot find ${name}; run pnpm install`);
    dir = parent;
  }
}

/**
 * Two real generations of CoinGecko's MCP server:
 *   code     @coingecko/coingecko-mcp 9.1.0: the model writes code against the SDK (current).
 *   classic  @coingecko/coingecko-mcp 2.5.0: one tool per endpoint, returning the JSON body.
 * And the CoinGecko actions of Solana Agent Kit v2, which return full response bodies:
 *   sak      a mirror of @solana-agent-kit/plugin-misc 2.0.6's six CoinGecko actions.
 */
export type McpVariant = "code" | "classic" | "sak";

export function coingeckoMcpEntry(variant: McpVariant = "code"): string {
  return path.join(packageDir(variant === "classic" ? "coingecko-mcp-classic" : "@coingecko/coingecko-mcp"), "index.js");
}

/** Classic mode: the onchain endpoint tools (2.5.0 has no per-network trending-pools tool). */
export const CLASSIC_ARGS = ["--tools", "all", "--resource", "onchain*"];

/**
 * The MCP runs model-written code in Deno. Deno 2.7+ needs net permission for the
 * Unix socket its worker library opens, which that library does not grant, so we
 * pin Deno 2.6.1 and put it first on PATH.
 */
export function denoBinDir(): string {
  // A directory whose `deno` is the real binary. The npm package's own bin is a shell shim
  // that runs `node bin.cjs`, which runs Deno with spawnSync. The MCP's worker library
  // SIGKILLs the process it spawned, which would be the shim: Node and Deno were left
  // orphaned on every `execute` call, about 100 of them filled a 10 GB machine and the OOM
  // killer took the VM down (11 Dec 2026). With the binary on PATH, the kill reaches Deno.
  const real = path.join(fs.realpathSync(packageDir("deno")), "deno");
  if (!fs.existsSync(real)) throw new Error(`Deno binary missing at ${real}; run pnpm install`);
  const dir = path.join(os.tmpdir(), `poison-pill-deno-${process.getuid?.() ?? "user"}`);
  const link = path.join(dir, "deno");
  fs.mkdirSync(dir, { recursive: true });
  let current: string | null = null;
  try {
    current = fs.readlinkSync(link);
  } catch {
    // No link yet: first run on this machine.
  }
  if (current !== real) {
    const tmp = `${link}.${process.pid}`;
    fs.rmSync(tmp, { force: true });
    fs.symlinkSync(real, tmp);
    fs.renameSync(tmp, link);
  }
  return dir;
}

export interface UpstreamOptions {
  /** Base URL the MCP's SDK calls, e.g. a local gateway. Defaults to the real Pro API. */
  baseUrl?: string;
  apiKey?: string;
  variant?: McpVariant;
}

/** Start the real CoinGecko MCP over stdio and connect a client to it. */
export async function connectCoinGeckoMcp(opts: UpstreamOptions = {}): Promise<Client> {
  if (opts.variant === "sak") {
    const server = createSakCoinGeckoServer(opts.baseUrl ?? COINGECKO_PRO_BASE, opts.apiKey ?? process.env.COINGECKO_PRO_API_KEY);
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    const client = new Client({ name: "poison-pill", version: "0.1.0" });
    await client.connect(clientSide);
    return client;
  }
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v;
  env.PATH = `${denoBinDir()}${path.delimiter}${env.PATH ?? ""}`;
  env.COINGECKO_PRO_API_KEY = opts.apiKey ?? process.env.COINGECKO_PRO_API_KEY ?? "replay-no-key";
  // The SDK refuses a base URL and an environment together.
  if (opts.baseUrl) {
    env.COINGECKO_BASE_URL = opts.baseUrl;
    delete env.COINGECKO_ENVIRONMENT;
  } else {
    env.COINGECKO_ENVIRONMENT = "pro";
    delete env.COINGECKO_BASE_URL;
  }
  // Keep provider keys out of the sandbox's environment.
  for (const k of Object.keys(env)) if (/ANTHROPIC|OPENAI|OPENROUTER|ELEVENLABS|KEYPAIR/i.test(k)) delete env[k];

  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [coingeckoMcpEntry(opts.variant), ...(opts.variant === "classic" ? CLASSIC_ARGS : [])],
    env,
    stderr: "ignore",
  });
  const client = new Client({ name: "poison-pill", version: "0.1.0" });
  await client.connect(transport);
  return client;
}
