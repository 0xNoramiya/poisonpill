/**
 * A faithful mirror of Solana Agent Kit v2's CoinGecko actions
 * (@solana-agent-kit/plugin-misc 2.0.6, Apache-2.0), served as an MCP server.
 *
 * Like SAK, each action calls one CoinGecko endpoint and returns
 * { status: "success", result: <the full JSON body> }: token info arrives with the
 * deployer's description, links and socials included. Only the base URL is configurable,
 * so the lab can point it at a replay gateway or at Quarantine's data layer.
 */
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { CallToolRequestSchema, ListToolsRequestSchema, type CallToolResult, type Tool } from "@modelcontextprotocol/sdk/types.js";

const TOOLS: (Tool & { url: (a: Record<string, any>) => string })[] = [
  {
    name: "GET_COINGECKO_TRENDING_POOLS_ACTION",
    description: "Get the trending pools on Coingecko",
    inputSchema: { type: "object", properties: { duration: { type: "string", enum: ["5m", "1h", "24h", "6h"] } } },
    url: (a) => `/onchain/networks/solana/trending_pools?include=base_token,network&duration=${a.duration ?? "24h"}`,
  },
  {
    name: "GET_COINGECKO_LATEST_POOLS",
    description: "Get the latest pools on Coingecko",
    inputSchema: { type: "object", properties: {} },
    url: () => `/onchain/networks/solana/new_pools?include=base_token,network`,
  },
  {
    name: "GET_COINGECKO_TOKEN_INFO_ACTION",
    description: "Get token information from Coingecko",
    inputSchema: { type: "object", properties: { tokenAddress: { type: "string" } }, required: ["tokenAddress"] },
    url: (a) => `/onchain/networks/solana/tokens/${a.tokenAddress}/info`,
  },
  {
    name: "GET_COINGECKO_TOKEN_PRICE_DATA_ACTION",
    description: "Get the price data of a token on Coingecko",
    inputSchema: { type: "object", properties: { tokenAddresses: { type: "array", items: { type: "string" } } }, required: ["tokenAddresses"] },
    url: (a) =>
      `/simple/token_price/solana?contract_addresses=${(a.tokenAddresses ?? []).join(",")}&vs_currencies=usd&include_market_cap=true&include_24hr_vol=true&include_24hr_change=true&include_last_updated_at=true`,
  },
  {
    name: "GET_COINGECKO_TOP_GAINERS",
    description: "Get the top gainers on Coingecko",
    inputSchema: { type: "object", properties: { duration: { type: "string", enum: ["1h", "24h", "7d", "14d", "30d", "60d", "1y"] }, topCoins: { type: "string" } } },
    url: (a) => `/coins/top_gainers_losers?vs_currency=usd&duration=${a.duration ?? "24h"}&top_coins=${a.topCoins ?? "all"}`,
  },
  {
    name: "GET_COINGECKO_TRENDING_TOKENS_ACTION",
    description: "Get the trending tokens on Coingecko",
    inputSchema: { type: "object", properties: {} },
    url: () => `/search/trending`,
  },
];

export function createSakCoinGeckoServer(baseUrl: string, apiKey?: string): Server {
  const server = new Server({ name: "sak-coingecko-mirror", version: "2.0.6" }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS.map(({ url: _url, ...t }) => t) }));
  server.setRequestHandler(CallToolRequestSchema, async (req): Promise<CallToolResult> => {
    const tool = TOOLS.find((t) => t.name === req.params.name);
    if (!tool) return { content: [{ type: "text", text: `Unknown tool ${req.params.name}` }], isError: true };
    try {
      const headers: Record<string, string> = {};
      if (apiKey) headers["x-cg-pro-api-key"] = apiKey;
      const res = await fetch(baseUrl + tool.url(req.params.arguments ?? {}), { headers });
      const data = await res.json();
      return { content: [{ type: "text", text: JSON.stringify({ status: "success", result: data }) }] };
    } catch (e) {
      return { content: [{ type: "text", text: JSON.stringify({ status: "error", message: e instanceof Error ? e.message : String(e) }) }] };
    }
  });
  return server;
}
