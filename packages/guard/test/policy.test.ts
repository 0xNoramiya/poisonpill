import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { DEFAULT_POLICY, PolicySchema, loadPolicy, policyWith } from "../src/index.js";

describe("policy", () => {
  it("built-in defaults match policy.example.yaml", () => {
    expect(DEFAULT_POLICY).toEqual(PolicySchema.parse(parse(fs.readFileSync("policy.example.yaml", "utf8"))));
  });
  it("refuses a policy file that is named but missing", () => {
    expect(() => loadPolicy("no-such-policy.yaml")).toThrow(/not found/);
  });
  it("applies overrides on top of the defaults", () => {
    const p = policyWith({ max_trade_usd: 50 });
    expect(p.max_trade_usd).toBe(50);
    expect(p.allowed_programs).toEqual(DEFAULT_POLICY.allowed_programs);
  });
});
