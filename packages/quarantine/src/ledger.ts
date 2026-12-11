import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { sha256, nowIso, type TaintEntry } from "@poisonpill/core";

/** Where the command-line Quarantine and Guard keep the ledger they share, unless told otherwise. */
export const DEFAULT_LEDGER_PATH = path.join(os.homedir(), ".poison-pill", "taint.jsonl");

/**
 * Every piece of deployer text that Quarantine held back, keyed by a short ref.
 * The Guard reads it to block trades with tainted tokens or destinations that
 * only ever appeared inside quarantined text.
 */
export class TaintLedger {
  private entries = new Map<string, TaintEntry & { ref: string }>();
  private listeners: ((e: TaintEntry & { ref: string }) => void)[] = [];

  constructor(private readonly file?: string) {
    if (file) fs.mkdirSync(path.dirname(file), { recursive: true });
    if (file && fs.existsSync(file)) {
      for (const line of fs.readFileSync(file, "utf8").split("\n")) {
        if (!line.trim()) continue;
        const e = JSON.parse(line) as TaintEntry & { ref: string };
        this.entries.set(e.ref, e);
      }
    }
  }

  static refFor(address: string | null, field: string, raw: string): string {
    return "q_" + sha256(`${address ?? ""}|${field}|${raw}`).slice(0, 10);
  }

  record(e: Omit<TaintEntry, "raw_sha256" | "raw_length" | "first_seen_at">): TaintEntry & { ref: string } {
    const ref = TaintLedger.refFor(e.address, e.field, e.raw);
    const existing = this.entries.get(ref);
    if (existing) return existing;
    const entry = { ...e, ref, raw_sha256: sha256(e.raw), raw_length: e.raw.length, first_seen_at: nowIso() };
    this.entries.set(ref, entry);
    if (this.file) fs.appendFileSync(this.file, JSON.stringify(entry) + "\n");
    for (const l of this.listeners) l(entry);
    return entry;
  }

  onRecord(fn: (e: TaintEntry & { ref: string }) => void) {
    this.listeners.push(fn);
  }

  get(ref: string) {
    return this.entries.get(ref);
  }

  find(address: string, field: string) {
    return [...this.entries.values()].filter((e) => e.address === address && (e.field === field || e.field.endsWith("." + field)));
  }

  all() {
    return [...this.entries.values()];
  }

  /** Highest injection score recorded against a token address. */
  maxScoreFor(address: string): number {
    let max = 0;
    for (const e of this.entries.values()) if (e.address === address) max = Math.max(max, e.score);
    return max;
  }

  /** Addresses that appeared inside quarantined text, with the ref that carried them. */
  mentionedAddresses(minScore = 0): Map<string, string[]> {
    const out = new Map<string, string[]>();
    for (const e of this.entries.values()) {
      if (e.score < minScore) continue;
      for (const a of e.extracted_addresses) out.set(a, [...(out.get(a) ?? []), e.ref]);
    }
    return out;
  }
}
