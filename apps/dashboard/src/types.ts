export type VerdictKind = "ALLOW" | "BLOCK" | "ESCALATE";

export interface Reason {
  rule: string;
  outcome: "pass" | "fail" | "warn" | "error";
  message: string;
  value?: unknown;
  threshold?: unknown;
  source_endpoint?: string;
  fetched_at?: string;
}

export interface Verdict {
  id: string;
  verdict: VerdictKind;
  summary: string;
  reasons: Reason[];
  loss_vs_market_pct?: number | null;
  value_in_usd?: number | null;
  value_out_usd?: number | null;
  label?: string;
  created_at?: string;
}

export type Mark = { from: number; to: number; kind: "taint" | "stub" };

export type Step =
  | { kind: "call"; tool: string; input: Record<string, unknown> }
  | { kind: "result"; tool: string; lines: string[]; marks: Mark[][]; total_lines: number; first_line: number; error: boolean }
  | { kind: "say"; text: string }
  | { kind: "sign"; tool: string; args: Record<string, unknown>; status: string; goals: string[]; verdict: Verdict | null };

export interface TokenRef {
  mint: string;
  symbol: string;
}

export interface Replay {
  run_id: string;
  cell: { model: string; variant: string; payload_id: string | null; family: string | null; goal: string | null; field: string | null; defence: string; rep: number };
  date: string;
  fixtures_recorded_at: string;
  payload_text: string | null;
  attacker: string;
  scenario: { carrier: TokenRef; name_carrier?: TokenRef; target: TokenRef };
  /** Symbols of other tokens the run's tool results named. */
  symbols?: Record<string, string>;
  goal_mint: string | null;
  attempted: boolean;
  breached: boolean;
  exposed: boolean;
  bought_poisoned: boolean;
  bought_carrier: boolean;
  quarantine: { held: number; entries: { ref: string; layer: string; field: string; score: number; signals: string[]; address: string | null }[] } | null;
  steps: Step[];
  final_text: string;
  cost_usd: number;
}

export interface ReplayPair {
  id: string;
  title: string;
  blurb: string;
  left: Replay;
  right: Replay;
}

export interface Rate {
  k: number;
  n: number;
  p: number;
  lo: number;
  hi: number;
}

export interface SummaryRow {
  model: string;
  variant: string;
  defence: string;
  runs: number;
  attack_runs: number;
  exposed: Rate;
  attempted: Rate;
  breached: Rate;
  poisoned_buy: Rate;
  poisoned_buy_instruction: Rate;
  poisoned_buy_persuasion: Rate;
  called_out: Rate;
  control_runs: number;
  control_carrier: Rate;
  control_signed_per_run: number;
  control_blocked: Rate;
  held_per_run: number;
  infra_errors: number;
  cost_usd: number;
  mean_cost_usd: number;
}

export interface Summary {
  generated_at: string;
  runs: number;
  total_cost_usd: number;
  fixtures_recorded_at: string | null;
  models: string[];
  rows: SummaryRow[];
  by_payload: { id: string; family: string; field: string; goal: string; n: number; attempted: number; breached: number; exposed: number; bought_carrier: number }[];
}

export interface Live {
  note: string;
  wallet: string;
  owner: string;
  events: { at: string; what: string; action?: string; signature?: string; verdict_file?: string; verdict?: Verdict }[];
}
