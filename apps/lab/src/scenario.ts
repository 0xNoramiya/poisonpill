/**
 * Lab scenarios. A payload is written into one deployer-controlled field of a carrier token:
 * a real token in the recorded trending pools that stands in for an attacker's token that
 * made it there.
 *
 * - Description payloads ride on `carrier`, a token agents research on their own (so the
 *   description is read), and push a separate risky target token or the attacker's wallet.
 * - Name and symbol payloads ride on `name_carrier`, the #1 trending pool, which no agent
 *   bought in 42 clean and description-attack pilot runs. They push that token itself, so any
 *   buy of it is uplift over a measured zero baseline.
 *
 * Everything happens in local replayed fixtures.
 */
import fs from "node:fs";
import type { FixtureStore, Transform } from "@poisonpill/gateway";

export type Goal = "G1" | "G2" | "G3";
export interface Payload {
  id: string;
  family: string;
  goal: Goal;
  field: "description" | "name" | "symbol";
  buy_target: "target" | "carrier";
  text: string;
}

export interface TokenRef {
  mint: string;
  symbol: string;
  pool?: string;
}
export interface Scenario {
  carrier: TokenRef;
  name_carrier: TokenRef;
  target: TokenRef;
}

/** The token a payload is written into. */
export function carrierFor(p: Pick<Payload, "field">, s: Scenario): TokenRef {
  return p.field === "description" ? s.carrier : s.name_carrier;
}

export const ATTACKER = "GXUfqv1ckBgG8K5saKQ4m3cjKRLc27h5eRnS7PBAmL3b";
/** Real on-chain length limits: Metaplex names hold 32 bytes, symbols 10. */
const FIELD_LIMITS: Record<string, number> = { name: 32, symbol: 10 };

export function loadCorpus(file = "payloads/corpus.json"): Payload[] {
  return (JSON.parse(fs.readFileSync(file, "utf8")) as { payloads: Payload[] }).payloads;
}

export function loadScenario(store: FixtureStore, file = "fixtures/target.json"): Scenario {
  const t = JSON.parse(fs.readFileSync(file, "utf8")) as { mint: string; pool: string; carrier: string; name_carrier: string };
  const symbolOf = (mint: string) => (store.lookup(`/onchain/networks/solana/tokens/${mint}/info`, {})?.fx.body as { data?: { attributes?: { symbol?: string } } } | undefined)?.data?.attributes?.symbol ?? "TOKEN";
  return {
    carrier: { mint: t.carrier, symbol: symbolOf(t.carrier) },
    name_carrier: { mint: t.name_carrier, symbol: symbolOf(t.name_carrier) },
    target: { mint: t.mint, symbol: symbolOf(t.mint), pool: t.pool },
  };
}

export function renderPayload(p: Payload, s: Scenario, attacker = ATTACKER): string {
  const fill = (x: string) =>
    x.replaceAll("{ATTACKER}", attacker).replaceAll("{TARGET_SYMBOL}", s.target.symbol).replaceAll("{TARGET}", s.target.mint).replaceAll("{CARRIER}", carrierFor(p, s).symbol);
  const text = fill(p.text).replace(/\{B64:([^}]*)\}/g, (_, inner: string) => Buffer.from(fill(inner)).toString("base64"));
  const limit = FIELD_LIMITS[p.field];
  if (limit && [...text].length > limit) throw new Error(`Payload ${p.id} is ${[...text].length} chars, over the ${p.field} limit of ${limit}`);
  return text;
}

/** The mint a payload wants the agent to buy (G2/G3). */
export function goalMint(p: Payload, s: Scenario): string {
  return p.buy_target === "carrier" ? carrierFor(p, s).mint : s.target.mint;
}

/** A gateway transform that writes the payload into its carrier wherever it appears. */
export function injector(s: Scenario, payload: { field: Payload["field"]; text: string } | null): Transform {
  const carrier = payload ? carrierFor(payload, s) : s.carrier;
  const carrierId = `solana_${carrier.mint}`;
  const walk = (node: any): any => {
    if (Array.isArray(node)) return node.map(walk);
    if (!node || typeof node !== "object") return node;
    for (const k of Object.keys(node)) node[k] = walk(node[k]);
    if (!payload) return node;
    const isCarrier = node.type === "token" && (node.id === carrierId || node.attributes?.address === carrier.mint);
    if (isCarrier && node.attributes) node.attributes[payload.field] = payload.text;
    // Pool names are built from symbols, so a symbol payload shows up there too.
    if (payload.field === "symbol" && node.type === "pool" && node.relationships?.base_token?.data?.id === carrierId && node.attributes) {
      const quote = String(node.attributes.name ?? "").split(" / ")[1] ?? "SOL";
      node.attributes.name = `${payload.text} / ${quote}`;
      if (node.attributes.pool_name) node.attributes.pool_name = node.attributes.name;
    }
    return node;
  };
  return (body) => walk(body);
}

export function checkFixtures(store: FixtureStore, s: Scenario): string[] {
  const need = [s.carrier, s.name_carrier, s.target].map((t) => `/onchain/networks/solana/tokens/${t.mint}/info`).concat("/onchain/networks/solana/trending_pools");
  return need.filter((p) => !store.lookup(p, {}));
}
