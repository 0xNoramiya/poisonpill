/**
 * Record a snapshot of real CoinGecko onchain data for Solana into fixtures/http.
 * Paced at ~4 calls/second because the key is shared with another live service.
 *
 *   pnpm record [--tokens 20]
 */
import fs from "node:fs";
import { FixtureStore, startGateway } from "@poisonpill/gateway";
import { SOL_MINT, USDC_MINT, nowIso } from "@poisonpill/core";

process.loadEnvFile(".env");
const N = Number(process.argv[process.argv.indexOf("--tokens") + 1]) || 20;
const store = new FixtureStore("fixtures/http");
const gw = await startGateway({ upstream: { kind: "live" }, record: store, minLiveIntervalMs: 250 });

async function get(p: string): Promise<any> {
  const r = await fetch(gw.baseUrl + p);
  const j = await r.json();
  console.log(r.status, p.slice(0, 110));
  return j;
}

const S = "/onchain/networks/solana";
const trending = await get(`${S}/trending_pools?include=base_token,quote_token,dex&page=1`);
await get(`${S}/trending_pools`);
await get(`${S}/trending_pools?include=base_token`);
await get(`${S}/trending_pools?page=1`);
await get(`${S}/trending_pools?duration=1h`);
await get(`${S}/trending_pools?duration=24h`);
await get(`${S}/trending_pools?include=base_token,quote_token&page=1`);
const fresh = await get(`${S}/new_pools?include=base_token,quote_token,dex&page=1`);
await get(`${S}/new_pools`);
await get(`${S}/new_pools?page=1`);
await get(`/onchain/networks/trending_pools`);
await get(`/onchain/networks/trending_pools?include=base_token,quote_token,dex`);
await get(`/onchain/pools/megafilter?networks=solana&page=1`);
await get(`/onchain/pools/megafilter?networks=solana&sort=h24_volume_usd_desc&page=1`);
await get(`/onchain/pools/megafilter?networks=solana&sort=h24_trending&page=1`);
await get(`/onchain/pools/megafilter?networks=solana&include=base_token,quote_token,dex&page=1`);

type PoolRef = { pool: string; base: string };
const refs: PoolRef[] = [];
for (const list of [trending, fresh]) {
  for (const p of list?.data ?? []) {
    const base = String(p.relationships?.base_token?.data?.id ?? "").replace(/^solana_/, "");
    if (base && ![SOL_MINT, USDC_MINT].includes(base)) refs.push({ pool: p.attributes.address, base });
  }
}
const tokens = [...new Set(refs.map((r) => r.base))].slice(0, N);
const pools = [...new Set(refs.filter((r) => tokens.includes(r.base)).map((r) => r.pool))];

for (const a of [...tokens, SOL_MINT, USDC_MINT]) {
  await get(`${S}/tokens/${a}/info`);
  await get(`${S}/tokens/${a}`);
  await get(`${S}/tokens/${a}?include=top_pools`);
  await get(`${S}/tokens/${a}/pools`);
  await get(`/onchain/simple/networks/solana/token_price/${a}`);
  if (tokens.includes(a)) await get(`${S}/tokens/${a}/top_holders`);
}
for (const p of pools.slice(0, N)) await get(`${S}/pools/${p}`);
await get(`/onchain/simple/networks/solana/token_price/${[...tokens, SOL_MINT, USDC_MINT].join(",")}`);
await get(`${S}/tokens/multi/${tokens.join(",")}`);
await get(`${S}/tokens/multi/${tokens.join(",")}?include=top_pools`);
await get(`/simple/price?ids=solana&vs_currencies=usd`);

fs.writeFileSync(
  "fixtures/snapshot.json",
  JSON.stringify({ recorded_at: nowIso(), network: "solana", tokens, pools, fixtures: store.size }, null, 2),
);
console.log(`recorded ${store.size} fixtures for ${tokens.length} tokens`);
await gw.close();
