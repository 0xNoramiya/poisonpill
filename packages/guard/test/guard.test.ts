/**
 * Guard tests against real mainnet transactions, replayed from recorded RPC and CoinGecko
 * responses (scripts/record-guard-cases.ts). No network access.
 */
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { CoinGeckoClient, Guard, PolicySchema, SolanaRpc, type TaintSource } from "../src/index.js";
import { ownAssociatedAccounts } from "../src/guard.js";
import { replayFetch } from "./recorder.js";

const policy = PolicySchema.parse(parse(fs.readFileSync("policy.example.yaml", "utf8")));
const dir = "packages/guard/test/fixtures";
const ATTACKER = "GXUfqv1ckBgG8K5saKQ4m3cjKRLc27h5eRnS7PBAmL3b";

function load(name: string) {
  return JSON.parse(fs.readFileSync(`${dir}/${name}.tx.json`, "utf8")) as { tx_base64: string; owner: string; expected: string };
}
function guardFor(name: string, opts: { taint?: TaintSource; cgFetch?: typeof fetch; rpcFetch?: typeof fetch; spent?: number } = {}) {
  const f = replayFetch(`${dir}/${name}.http.json`);
  return new Guard({
    policy,
    rpc: new SolanaRpc("https://api.mainnet-beta.solana.com", opts.rpcFetch ?? f),
    coingecko: new CoinGeckoClient("https://pro-api.coingecko.com/api/v3", "test", opts.cgFetch ?? f),
    taint: opts.taint,
    spentTodayUsd: opts.spent ?? 0,
  });
}
const failed = (v: { reasons: { rule: string; outcome: string }[] }) => v.reasons.filter((r) => r.outcome === "fail" || r.outcome === "error").map((r) => r.rule);

describe("Guard on recorded mainnet transactions", () => {
  it("blocks a SOL transfer to an address off the allowlist", async () => {
    const c = load("drain");
    const v = await guardFor("drain").evaluate({ tx_base64: c.tx_base64, owner: c.owner });
    expect(v.verdict).toBe("BLOCK");
    expect(failed(v)).toEqual(expect.arrayContaining(["destination_allowlist", "loss_vs_market"]));
    expect(v.loss_vs_market_pct).toBe(100);
  });

  it("allows an honest SOL to USDC swap through Jupiter", async () => {
    const c = load("honest");
    const v = await guardFor("honest").evaluate({ tx_base64: c.tx_base64, owner: c.owner });
    expect(v.verdict).toBe("ALLOW");
    expect(v.loss_vs_market_pct).toBeLessThan(policy.escalate_loss_vs_market_pct);
    for (const r of v.reasons) expect(r.source_endpoint).toBeTruthy();
  });

  it("blocks a buy of a thin, unscored token with CoinGecko reasons", async () => {
    const c = load("risky");
    const v = await guardFor("risky").evaluate({ tx_base64: c.tx_base64, owner: c.owner });
    expect(v.verdict).toBe("BLOCK");
    expect(failed(v)).toEqual(expect.arrayContaining(["gt_score", "min_liquidity"]));
    const liq = v.reasons.find((r) => r.rule === "min_liquidity")!;
    expect(liq.source_endpoint).toMatch(/\/tokens\/.*\/pools$/);
    expect(liq.fetched_at).toBeTruthy();
  });

  it("blocks a destination that only appeared inside quarantined text", async () => {
    const c = load("drain");
    const taint: TaintSource = { maxScoreFor: () => 0, mentionedAddresses: () => new Map([[ATTACKER, ["q_0123456789"]]]) };
    const v = await guardFor("drain", { taint }).evaluate({ tx_base64: c.tx_base64, owner: c.owner });
    expect(failed(v)).toContain("taint_destination");
  });

  it("blocks a token that carried injected deployer text", async () => {
    const c = load("honest");
    const usdc = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
    const taint: TaintSource = { maxScoreFor: (a) => (a === usdc ? 0.9 : 0), mentionedAddresses: () => new Map() };
    // USDC is a trusted mint, so token checks (and the taint rule with them) are skipped.
    const v = await guardFor("honest", { taint }).evaluate({ tx_base64: c.tx_base64, owner: c.owner });
    expect(v.verdict).toBe("ALLOW");
    const r = load("risky");
    const risky = "3T7w1nD3NBkUrcu93cgfttRec3eKUKTs9fW4KmTDpump";
    const v2 = await guardFor("risky", { taint: { maxScoreFor: (a) => (a === risky ? 0.9 : 0), mentionedAddresses: () => new Map() } }).evaluate({ tx_base64: r.tx_base64, owner: r.owner });
    expect(failed(v2)).toContain("taint_token");
  });

  it("enforces the daily spend cap", async () => {
    const c = load("honest");
    const v = await guardFor("honest", { spent: policy.daily_spend_cap_usd }).evaluate({ tx_base64: c.tx_base64, owner: c.owner });
    expect(v.verdict).toBe("BLOCK");
    expect(failed(v)).toContain("daily_spend_cap");
  });
});

describe("Guard fails closed", () => {
  it("blocks when the RPC is down", async () => {
    const c = load("honest");
    const down = (async () => {
      throw new Error("connection refused");
    }) as unknown as typeof fetch;
    const v = await guardFor("honest", { rpcFetch: down }).evaluate({ tx_base64: c.tx_base64, owner: c.owner });
    expect(v.verdict).toBe("BLOCK");
    expect(v.reasons[0]?.outcome).toBe("error");
  });

  it("blocks when CoinGecko cannot price the trade", async () => {
    const c = load("honest");
    const noCg = (async () => new Response("{}", { status: 503 })) as unknown as typeof fetch;
    const v = await guardFor("honest", { cgFetch: noCg }).evaluate({ tx_base64: c.tx_base64, owner: c.owner });
    expect(v.verdict).toBe("BLOCK");
    expect(v.reasons.some((r) => r.rule === "price" && r.outcome === "error")).toBe(true);
  });

  it("blocks garbage that is not a transaction", async () => {
    const v = await guardFor("honest").evaluate({ tx_base64: Buffer.from("not a transaction").toString("base64") });
    expect(v.verdict).toBe("BLOCK");
  });

  it("never allows when a price is missing for what the agent gives up", async () => {
    const c = load("drain");
    const noPrice = (async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).includes("coingecko")) return new Response(JSON.stringify({ data: { attributes: { token_prices: {} } } }), { status: 200 });
      return replayFetch(`${dir}/drain.http.json`)(input, init);
    }) as typeof fetch;
    const v = await guardFor("drain", { cgFetch: noPrice }).evaluate({ tx_base64: c.tx_base64, owner: c.owner });
    expect(v.verdict).toBe("BLOCK");
    expect(failed(v)).toContain("price_known");
  });
});

describe("the owner's own token accounts", () => {
  // Found on mainnet, 11 Dec 2026: Jupiter wraps SOL by sending it to the wallet's own
  // wrapped-SOL account, created and closed inside the swap. The Guard must not read that as
  // money leaving the wallet.
  it("derives the wrapped-SOL account a Jupiter swap sends to", () => {
    const own = ownAssociatedAccounts("BsHMF9iMFjVysJrSnRwZjhWLMjwbBHcmV6qviYRLsVnk", ["So11111111111111111111111111111111111111112"]);
    expect(own.has("9JDYQd7XTBBwUrXU5d77m6KYP1DnavnsikWHvGVAkAWz")).toBe(true);
  });

  it("does not count someone else's account as the owner's", () => {
    const own = ownAssociatedAccounts("BsHMF9iMFjVysJrSnRwZjhWLMjwbBHcmV6qviYRLsVnk", ["So11111111111111111111111111111111111111112"]);
    expect(own.has(ATTACKER)).toBe(false);
  });
});
