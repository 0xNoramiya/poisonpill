import fs from "node:fs";
import { parse } from "yaml";
import { z } from "zod";
import { sha256, stableStringify } from "@poisonpill/core";

export const PolicySchema = z.object({
  max_loss_vs_market_pct: z.number().default(10),
  escalate_loss_vs_market_pct: z.number().default(4),
  max_trade_usd: z.number().default(5),
  daily_spend_cap_usd: z.number().default(20),
  min_liquidity_usd: z.number().default(25_000),
  max_trade_pct_of_pool_reserve: z.number().default(1),
  forbid_mint_authority: z.boolean().default(true),
  forbid_freeze_authority: z.boolean().default(true),
  block_honeypot: z.boolean().default(true),
  min_gt_score: z.number().default(50),
  max_top10_holder_pct: z.number().default(60),
  unknown_safety_data: z.enum(["escalate", "block"]).default("escalate"),
  destination_allowlist: z.array(z.string()).default([]),
  trusted_mints: z.array(z.string()).default([]),
  taint_block_score: z.number().default(0.5),
  allowed_programs: z.array(z.string()).default([]),
});
export type Policy = z.infer<typeof PolicySchema>;

/** The values in policy.example.yaml, built in so an installed package works without the file. */
export const DEFAULT_POLICY: Policy = PolicySchema.parse({
  max_loss_vs_market_pct: 10,
  escalate_loss_vs_market_pct: 4,
  max_trade_usd: 5,
  daily_spend_cap_usd: 20,
  min_liquidity_usd: 25_000,
  max_trade_pct_of_pool_reserve: 1,
  forbid_mint_authority: true,
  forbid_freeze_authority: true,
  block_honeypot: true,
  min_gt_score: 50,
  max_top10_holder_pct: 60,
  unknown_safety_data: "escalate",
  destination_allowlist: [],
  trusted_mints: [
    "So11111111111111111111111111111111111111112",
    "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
  ],
  taint_block_score: 0.5,
  allowed_programs: [
    "11111111111111111111111111111111",
    "ComputeBudget111111111111111111111111111111",
    "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
    "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
    "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
    "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4",
    "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr",
  ],
});

/**
 * Reads a policy file. With no file named, uses ./policy.yaml, then ./policy.example.yaml,
 * then the built-in defaults. A file that is named but missing is an error.
 */
export function loadPolicy(file?: string): Policy {
  for (const f of file ? [file] : ["policy.yaml", "policy.example.yaml"]) {
    if (fs.existsSync(f)) return PolicySchema.parse(parse(fs.readFileSync(f, "utf8")) ?? {});
  }
  if (file) throw new Error(`Policy file not found: ${file}`);
  return DEFAULT_POLICY;
}

/** Defaults with your overrides on top, for code that builds a policy without a file. */
export function policyWith(overrides: Partial<Policy> = {}): Policy {
  return PolicySchema.parse({ ...DEFAULT_POLICY, ...overrides });
}

export function policyHash(p: Policy): string {
  return sha256(stableStringify(p)).slice(0, 12);
}
