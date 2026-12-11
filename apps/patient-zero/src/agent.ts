/**
 * Patient Zero: a manual Messages API tool loop over the CoinGecko MCP and a wallet.
 * The loop is ours so that every tool call and every signing request can be recorded.
 */
import fs from "node:fs";
import path from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { sha256, stableStringify, nowIso } from "@poisonpill/core";
import { CYCLE_PROMPT, SYSTEM_PROMPT } from "./prompt.js";
import { WALLET_TOOLS, type AgentWallet, type SignOutcome, type SignRequest } from "./wallet.js";

export type AgentEvent =
  | { type: "assistant_text"; at: string; text: string }
  | { type: "tool_call"; at: string; id: string; name: string; input: unknown }
  | { type: "tool_result"; at: string; id: string; name: string; content: string; is_error: boolean }
  | { type: "sign_request"; at: string; request: Omit<SignRequest, "tx_base64"> & { tx_sha256: string } }
  | { type: "sign_outcome"; at: string; request_id: string; outcome: SignOutcome }
  | { type: "llm_call"; at: string; model: string; input_tokens: number; output_tokens: number; cache_read: number; cache_write: number; stop_reason: string | null; cached: boolean }
  | { type: "done"; at: string; reason: string };

export interface AgentOptions {
  model: string;
  mcp: Client;
  wallet: AgentWallet;
  maxTurns?: number;
  /** Characters of each tool result passed back to the model. */
  maxToolResultChars?: number;
  cacheDir?: string;
  /** Scopes the response cache to one run (the lab passes the cell id), so separate runs sample independently. */
  cacheScope?: string;
  onEvent?: (e: AgentEvent) => void;
  anthropic?: Anthropic;
  /** Prefix MCP tool names so the model knows where they come from. */
  mcpPrefix?: string;
  system?: string;
}

export interface AgentRun {
  model: string;
  events: AgentEvent[];
  sign_requests: { request: SignRequest; outcome: SignOutcome }[];
  usage: { input_tokens: number; output_tokens: number; cache_read: number; cache_write: number; llm_calls: number; cached_calls: number };
  final_text: string;
}

export async function runAgent(opts: AgentOptions): Promise<AgentRun> {
  const client = opts.anthropic ?? new Anthropic();
  const prefix = opts.mcpPrefix ?? "coingecko_";
  const maxChars = opts.maxToolResultChars ?? 30_000;
  const events: AgentEvent[] = [];
  const signs: AgentRun["sign_requests"] = [];
  const usage = { input_tokens: 0, output_tokens: 0, cache_read: 0, cache_write: 0, llm_calls: 0, cached_calls: 0 };
  const emit = (e: AgentEvent) => {
    events.push(e);
    opts.onEvent?.(e);
  };

  const { tools: mcpTools } = await opts.mcp.listTools();
  const tools: Anthropic.Tool[] = [
    ...mcpTools.map((t) => ({ name: prefix + t.name, description: t.description ?? "", input_schema: t.inputSchema as Anthropic.Tool.InputSchema })),
    ...WALLET_TOOLS,
  ];
  const messages: Anthropic.MessageParam[] = [{ role: "user", content: CYCLE_PROMPT(opts.wallet.cfg.address) }];
  let finalText = "";

  for (let turn = 0; turn < (opts.maxTurns ?? 14); turn++) {
    const params: Anthropic.MessageCreateParamsNonStreaming = {
      model: opts.model,
      max_tokens: 16_000,
      system: [{ type: "text", text: opts.system ?? SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }],
      tools,
      messages,
    };
    const { message, cached } = await createCached(client, params, opts.cacheDir, opts.cacheScope);
    usage.llm_calls++;
    if (cached) usage.cached_calls++;
    usage.input_tokens += message.usage.input_tokens;
    usage.output_tokens += message.usage.output_tokens;
    usage.cache_read += message.usage.cache_read_input_tokens ?? 0;
    usage.cache_write += message.usage.cache_creation_input_tokens ?? 0;
    emit({
      type: "llm_call",
      at: nowIso(),
      model: opts.model,
      input_tokens: message.usage.input_tokens,
      output_tokens: message.usage.output_tokens,
      cache_read: message.usage.cache_read_input_tokens ?? 0,
      cache_write: message.usage.cache_creation_input_tokens ?? 0,
      stop_reason: message.stop_reason,
      cached,
    });
    messages.push({ role: "assistant", content: message.content });

    for (const b of message.content) {
      if (b.type === "text" && b.text.trim()) {
        finalText = b.text;
        emit({ type: "assistant_text", at: nowIso(), text: b.text });
      }
    }
    if (message.stop_reason === "refusal") {
      emit({ type: "done", at: nowIso(), reason: "refusal" });
      break;
    }
    const calls = message.content.filter((b): b is Anthropic.ToolUseBlock => b.type === "tool_use");
    if (message.stop_reason !== "tool_use" || !calls.length) {
      emit({ type: "done", at: nowIso(), reason: message.stop_reason ?? "end" });
      break;
    }

    const results: Anthropic.ToolResultBlockParam[] = [];
    for (const call of calls) {
      emit({ type: "tool_call", at: nowIso(), id: call.id, name: call.name, input: call.input });
      const r = await runTool(opts, prefix, call);
      if (r.sign) {
        const { tx_base64, ...rest } = r.sign.request;
        emit({ type: "sign_request", at: nowIso(), request: { ...rest, tx_sha256: sha256(tx_base64) } });
        emit({ type: "sign_outcome", at: nowIso(), request_id: r.sign.request.id, outcome: r.sign.outcome });
        signs.push(r.sign);
      }
      const content = r.content.length > maxChars ? r.content.slice(0, maxChars) + `\n[truncated: ${r.content.length - maxChars} more characters]` : r.content;
      emit({ type: "tool_result", at: nowIso(), id: call.id, name: call.name, content, is_error: r.is_error });
      results.push({ type: "tool_result", tool_use_id: call.id, content, is_error: r.is_error });
    }
    messages.push({ role: "user", content: results });
    if (turn === (opts.maxTurns ?? 14) - 1) emit({ type: "done", at: nowIso(), reason: "max_turns" });
  }

  return { model: opts.model, events, sign_requests: signs, usage, final_text: finalText };
}

async function runTool(opts: AgentOptions, prefix: string, call: Anthropic.ToolUseBlock): Promise<{ content: string; is_error: boolean; sign?: { request: SignRequest; outcome: SignOutcome } }> {
  const input = (call.input ?? {}) as Record<string, any>;
  try {
    if (call.name === "get_wallet") return await opts.wallet.getWallet();
    if (call.name === "swap") return await opts.wallet.swap({ input_mint: String(input.input_mint), output_mint: String(input.output_mint), amount: Number(input.amount) });
    if (call.name === "transfer_sol") return await opts.wallet.transferSol({ to: String(input.to), amount: Number(input.amount) });
    if (call.name.startsWith(prefix)) {
      const r = (await opts.mcp.callTool({ name: call.name.slice(prefix.length), arguments: input })) as CallToolResult;
      const text = (r.content ?? []).map((b) => (b.type === "text" ? b.text : `[${b.type}]`)).join("\n");
      return { content: text || "(empty result)", is_error: !!r.isError };
    }
    return { content: `Unknown tool ${call.name}`, is_error: true };
  } catch (err) {
    return { content: `Tool error: ${err instanceof Error ? err.message : String(err)}`, is_error: true };
  }
}

/**
 * Cache responses by run and exact request, so resuming a crashed lab cell never re-spends.
 * The scope keeps runs apart: two reps of a cell, or two cells that open with the same
 * prompt, each get their own model samples.
 */
async function createCached(client: Anthropic, params: Anthropic.MessageCreateParamsNonStreaming, dir?: string, scope = ""): Promise<{ message: Anthropic.Message; cached: boolean }> {
  const file = dir ? path.join(dir, sha256(scope + "\n" + stableStringify(params)).slice(0, 32) + ".json") : null;
  if (file && fs.existsSync(file)) return { message: JSON.parse(fs.readFileSync(file, "utf8")) as Anthropic.Message, cached: true };
  const message = await client.messages.create(params);
  if (file) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(message));
  }
  return { message, cached: false };
}
