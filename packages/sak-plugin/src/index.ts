/**
 * Poison Pill for Solana Agent Kit v2: both layers from one `.use()` call.
 *
 *   import { SolanaAgentKit, KeypairWallet } from "solana-agent-kit";
 *   import { poisonPill } from "@poisonpill/sak-plugin";
 *
 *   const agent = new SolanaAgentKit(wallet, rpcUrl, { COINGECKO_PRO_API_KEY })
 *     .use(poisonPill({ policy: "policy.yaml" }));
 *
 * Quarantine: the kit's CoinGecko actions are replaced by versions that hold back the
 * deployer's text before the model sees it. Guard: the agent's wallet is wrapped, so every
 * transaction is simulated and checked against CoinGecko data before it is signed. Only ALLOW
 * reaches the wallet; BLOCK and ESCALATE fail the action with the reasons.
 *
 * Load it instead of the CoinGecko actions in @solana-agent-kit/plugin-misc. If you use that
 * plugin for its other actions, load `withoutCoinGecko(MiscPlugin)`.
 */
import { CoinGeckoClient, Guard, SolanaRpc, loadPolicy, type Policy } from "@poisonpill/guard";
import { TaintLedger, inspectUntrusted } from "@poisonpill/quarantine/core";
import { GuardedWallet, type AgentWallet } from "@poisonpill/sak-adapter";
import type { TaintEntry, Verdict } from "@poisonpill/core";
import { COINGECKO_PRO_BASE, coingeckoActions, paths, quarantinedGet, type Action, type ActionContext, type AgentLike } from "./actions.js";

export { GuardedWallet, GuardRefusal, type AgentWallet, type GuardedWalletOptions } from "@poisonpill/sak-adapter";
export { TaintLedger } from "@poisonpill/quarantine/core";
export { coingeckoActions, type Action } from "./actions.js";

export interface PoisonPillOptions {
  /** A policy object, or the path of a policy YAML file. Default: ./policy.yaml, else built-in defaults. */
  policy?: Policy | string;
  /** Put the Guard in front of the agent's wallet. Default true. Pass a Guard to supply your own. */
  guard?: boolean | Pick<Guard, "evaluate">;
  /** A ledger to share with other code, or a file path to keep it in. Default: in memory. */
  ledger?: TaintLedger | string;
  /** Injection score at which a name or symbol is held. Default 0.5. */
  threshold?: number;
  /** Appends every verdict to this JSONL file; the daily spend cap is read back from it. */
  auditLog?: string;
  onVerdict?: (v: Verdict) => void;
  onHeld?: (e: TaintEntry & { ref: string }) => void;
  /** CoinGecko API base URL. Default: the Pro API. */
  coingeckoBaseUrl?: string;
  fetch?: typeof fetch;
}

/** The parts of a SolanaAgentKit the plugin touches. */
export interface AgentKitLike extends AgentLike {
  wallet: AgentWallet;
  connection: { rpcEndpoint: string };
}

/** The kit's CoinGecko methods, quarantined, plus a way to read held text. Called as agent.methods.x(agent, ...). */
export interface PoisonPillMethods {
  getCoingeckoTrendingPools(agent: AgentLike, duration?: "5m" | "1h" | "6h" | "24h"): Promise<unknown>;
  getCoingeckoLatestPools(agent: AgentLike): Promise<unknown>;
  getCoingeckoTokenInfo(agent: AgentLike, tokenAddress: string): Promise<unknown>;
  getCoingeckoTokenPriceData(agent: AgentLike, tokenAddresses: string[]): Promise<unknown>;
  getCoingeckoTopGainers(agent: AgentLike, duration?: string, topCoins?: string): Promise<unknown>;
  getCoingeckoTrendingTokens(agent: AgentLike): Promise<unknown>;
  inspectUntrusted(agent: AgentLike, ref: string): Promise<string | null>;
}

export interface PoisonPillPlugin {
  name: "poison-pill";
  methods: PoisonPillMethods;
  actions: Action[];
  initialize(agent: AgentKitLike): void;
  /** Every piece of deployer text held so far. The Guard reads it too. */
  ledger: TaintLedger;
}

export function poisonPill(opts: PoisonPillOptions = {}): PoisonPillPlugin {
  const ledger = opts.ledger instanceof TaintLedger ? opts.ledger : new TaintLedger(opts.ledger);
  if (opts.onHeld) ledger.onRecord(opts.onHeld);
  const baseUrl = opts.coingeckoBaseUrl ?? COINGECKO_PRO_BASE;
  const ctx: ActionContext = { ledger, threshold: opts.threshold, baseUrl, fetch: opts.fetch ?? fetch };
  const get = (agent: AgentLike, path: string, label: string) => quarantinedGet(ctx, agent, path, label);

  return {
    name: "poison-pill",
    ledger,
    actions: coingeckoActions(ctx),
    methods: {
      getCoingeckoTrendingPools: (agent, duration) => get(agent, paths.trendingPools(duration), "trending_pools"),
      getCoingeckoLatestPools: (agent) => get(agent, paths.latestPools(), "new_pools"),
      getCoingeckoTokenInfo: (agent, tokenAddress) => get(agent, paths.tokenInfo(tokenAddress), "token_info"),
      getCoingeckoTokenPriceData: (agent, tokenAddresses) => get(agent, paths.tokenPriceData(tokenAddresses), "token_price"),
      getCoingeckoTopGainers: (agent, duration, topCoins) => get(agent, paths.topGainers(duration, topCoins), "top_gainers"),
      getCoingeckoTrendingTokens: (agent) => get(agent, paths.trendingTokens(), "trending_tokens"),
      inspectUntrusted: async (_agent, ref) => inspectUntrusted(ledger, { ref }),
    },
    initialize(agent) {
      const key = agent.config?.COINGECKO_PRO_API_KEY;
      if (!key) throw new Error("Poison Pill needs COINGECKO_PRO_API_KEY in the agent's config: the Guard prices every trade with it.");
      if (opts.guard === false || agent.wallet instanceof GuardedWallet) return;
      const guard =
        typeof opts.guard === "object"
          ? opts.guard
          : new Guard({
              policy: typeof opts.policy === "object" ? opts.policy : loadPolicy(opts.policy),
              rpc: new SolanaRpc(agent.connection.rpcEndpoint, opts.fetch),
              coingecko: new CoinGeckoClient(baseUrl, key, opts.fetch),
              taint: ledger,
              auditLog: opts.auditLog,
            });
      agent.wallet = new GuardedWallet(agent.wallet, guard, { onVerdict: opts.onVerdict });
    },
  };
}

interface PluginLike {
  name: string;
  methods: Record<string, any>;
  actions: { name: string }[];
}

/** A copy of another plugin (such as plugin-misc's MiscPlugin) without its CoinGecko methods and actions. */
export function withoutCoinGecko<P extends PluginLike>(plugin: P): P {
  return {
    ...plugin,
    methods: Object.fromEntries(Object.entries(plugin.methods).filter(([k]) => !/coingecko/i.test(k))),
    actions: plugin.actions.filter((a) => !/COINGECKO/i.test(a.name)),
  };
}
export type { Verdict } from "@poisonpill/core";
