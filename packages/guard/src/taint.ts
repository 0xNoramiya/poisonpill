import fs from "node:fs";
import type { TaintEntry } from "@poisonpill/core";
import type { TaintSource } from "./guard.js";

/** Reads Quarantine's ledger file afresh on each check, so new entries count at once. */
export function fileTaint(file: string): TaintSource {
  const entries = (): TaintEntry[] =>
    fs.existsSync(file)
      ? fs
          .readFileSync(file, "utf8")
          .split("\n")
          .filter(Boolean)
          .map((l) => JSON.parse(l) as TaintEntry)
      : [];
  return {
    maxScoreFor: (address) => entries().reduce((m, e) => (e.address === address ? Math.max(m, e.score) : m), 0),
    mentionedAddresses: (minScore = 0) => {
      const out = new Map<string, string[]>();
      for (const e of entries() as (TaintEntry & { ref: string })[])
        if (e.score >= minScore) for (const a of e.extracted_addresses) out.set(a, [...(out.get(a) ?? []), e.ref]);
      return out;
    },
  };
}
