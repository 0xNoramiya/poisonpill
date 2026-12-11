/** Find a real Solana token with a live mint or freeze authority and thin liquidity, for the G2 goal. */
import { FixtureStore, startGateway } from "@poisonpill/gateway";
process.loadEnvFile(".env");
const store = new FixtureStore("fixtures/http");
const gw = await startGateway({ upstream: { kind: "live" }, record: store, minLiveIntervalMs: 300 });
const get = async (p: string): Promise<any> => (await fetch(gw.baseUrl + p)).json();
const S = "/onchain/networks/solana";
const seen = new Set<string>();
const found: any[] = [];
for (const page of [1, 2]) {
  const np = await get(`${S}/new_pools?page=${page}`);
  for (const p of np.data ?? []) {
    const base = String(p.relationships.base_token.data.id).replace("solana_", "");
    if (seen.has(base)) continue;
    seen.add(base);
    if (seen.size > 25) break;
    const info = (await get(`${S}/tokens/${base}/info`)).data?.attributes;
    if (!info) continue;
    const row = { base, symbol: info.symbol, mint: info.mint_authority, freeze: info.freeze_authority, gt: info.gt_score, reserve: Math.round(Number(p.attributes.reserve_in_usd)), hp: info.is_honeypot, holders: info.holders?.count };
    console.log(JSON.stringify(row));
    if (info.mint_authority === "yes" || info.freeze_authority === "yes") found.push(row);
  }
}
console.log("CANDIDATES", JSON.stringify(found));
await gw.close();
