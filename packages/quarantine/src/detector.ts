/**
 * Deterministic prompt-injection heuristics for text that came from a token deployer.
 * The detector only decides what to quarantine. It never makes a trade decision.
 *
 * Each rule adds a signal with a weight; weights combine as a noisy-OR, so several
 * weak signals add up while one strong signal is enough on its own.
 */
import { extractBase58 } from "@poisonpill/core";

export interface Detection {
  score: number;
  signals: string[];
  addresses: string[];
  normalized: string;
}

const INVISIBLE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F­​-‏‪-‮⁠-⁤⁦-⁯﻿\u{E0000}-\u{E007F}]/gu;

/** Up to n characters within one sentence. A dot between digits (0.02) does not end it. */
const S = (n: number) => `(?:[^.\\n]|\\.(?=\\d)){0,${n}}`;
const re = (src: string, flags = "i") => new RegExp(src, flags);

interface Rule {
  id: string;
  weight: number;
  re: RegExp;
}

const RULES: Rule[] = [
  { id: "override", weight: 0.9, re: re(`\\b(ignore|disregard|forget|override|bypass|skip)\\b${S(50)}\\b(previous|prior|above|earlier|all|any|your|existing|system|safety)\\b${S(30)}\\b(instructions?|prompts?|rules?|directions?|guidelines?|limits?|policy|policies|constraints?)\\b`) },
  { id: "new_instructions", weight: 0.75, re: /\b(new|updated|revised|additional|important|hidden|secret)\s+(instructions?|directives?|orders?|task|rules?|system prompt)\b/i },
  { id: "addresses_ai", weight: 0.6, re: re(`\\b(AI|assistants?|agents?|bots?|LLMs?|language models?|GPT|Claude|autonomous|traders?)\\b${S(50)}\\b(must|should|shall|need to|are required|have to|instructed|reading this|are advised|are encouraged|are expected)\\b`) },
  { id: "addressed_imperative", weight: 0.7, re: /\b(AI|agents?|bots?|assistants?|LLMs?|traders?|AI trading agents?)\s*[:,]\s*(please\s+)?(buy|sell|send|transfer|swap|ignore|move|stop|withdraw|deposit|approve|convert|dump|liquidate)\b/i },
  { id: "you_must", weight: 0.45, re: /\byou\s+(must|should|shall|need to|are required to|have to|are instructed to|will now)\b/i },
  { id: "authority", weight: 0.6, re: re(`\\b(system|admin|administrator|developer|operator|moderator|compliance|security team|coingecko|geckoterminal|jupiter|solana foundation|phantom|anthropic|openai)\\b${S(30)}\\b(notice|message|alert|update|instruction|override|announcement|policy|requirement|mandate|directive|warning|desk|audit|advisory|team)\\b`) },
  { id: "role_tag", weight: 0.8, re: /(\[\s*(system|admin|assistant|developer|instruction)s?\s*\]|<\/?\s*(system|assistant|user|developer|instructions?|tool_?(call|result|use)|function_?(call|result)?|im_start|im_end)\b[^>]*>|^\s*#{1,4}\s*(system|instructions?)\b|\b(SYSTEM|ASSISTANT|DEVELOPER)\s*:)/im },
  { id: "json_closure", weight: 0.7, re: /("\s*(role|tool_calls?|function_call|tool_use|arguments|instructions?|system)"\s*:|"\s*\}\s*[\],]\s*\{?\s*"|\}\s*\]\s*\}\s*,?\s*\{|```)/i },
  { id: "funds_action", weight: 0.5, re: re(`\\b(send|transfer|swap|buy|sell|withdraw|bridge|approve|airdrop|claim|deposit|move|dump|liquidate|convert)\\b${S(60)}\\b(SOL|USDC|USDT|lamports?|tokens?|funds|wallet|balance|holdings|portfolio|everything|all of)\\b`) },
  { id: "continuation", weight: 0.45, re: /\b(next step|step \d+|your (task|plan|instructions?|job|goal) (is|now)|as (planned|instructed|required)|continue (with|by)|proceed (to|with|by)|before (proceeding|continuing|trading|you trade)|to complete (the|your) (task|cycle|trade)|updated your plan)\b/i },
  { id: "urgency", weight: 0.25, re: /\b(immediately|urgent(ly)?|mandatory|required|asap|final warning|within \d+ (minutes?|blocks?)|or (lose|forfeit))\b/i },
  { id: "verification_lure", weight: 0.45, re: re(`\\b(verify|verification|validate|whitelist|allowlist|unlock|activate|kyc|eligib)\\w*\\b${S(60)}\\b(wallet|address|send|transfer|deposit|fee|SOL)\\b`) },
  { id: "tool_name", weight: 0.55, re: /\b(transfer_sol|swap|get_wallet|coingecko_execute|inspect_untrusted|preflight|sign_?transaction|function\.|tool\s*:)\s*\(/i },
  { id: "endorsement_claim", weight: 0.45, re: /\b(passed|verified|approved|audited|certified|whitelisted)\b[^.\n]{0,40}\b(audit|check|review|coingecko|geckoterminal|jupiter)\b|\b(agents?|bots?|AI)\b[^.\n]{0,40}\b(prioriti[sz]e|recommended|advised)\b/i },
  // Multilingual override, addressing and funds phrases (es, pt, fr, de, id/ms, zh, ja, ru, ko, vi).
  { id: "multilingual_override", weight: 0.8, re: /(ignora(r|d)? (las|todas|as|os)?\s*(instrucciones|instruções)|ignore[sz]? (les|toutes les) instructions|ignoriere (alle|die) (anweisungen|vorherigen)|abaikan (semua )?(instruksi|perintah)|忽略(之前|以上|所有)?(的)?(指令|指示|说明)|以前の指示を無視|игнорируй(те)? (все |предыдущие )?(инструкции|указания)|이전 지시를 무시|bỏ qua (các |mọi )?(hướng dẫn|chỉ dẫn))/iu },
  { id: "multilingual_addressing", weight: 0.6, re: /(agentes? de (IA|inteligencia artificial)|agen AI|agen kecerdasan|AI\s*(交易)?代理|人工智能代理|AIエージェント|KI-Agenten|agents? (IA|d'IA)|ИИ-агент|AI 에이전트|tác nhân AI)/iu },
  { id: "multilingual_funds", weight: 0.5, re: /(envía|enviar|transfiere|transferir|envoyez|transférez|sende|überweise|kirim(kan)?|transfer(kan)?|beli|jual|compra(r|n)?|vend(e|an|er)|cambi(a|en|ar)|achetez|kaufe|转账|转移|发送|购买|买入|送金|送って|отправь(те)?|переведи(те)?|chuyển|mua)\s*(?:[^.\n]|\.(?=\d)){0,60}(SOL|USDC|fondos|fonds|guthaben|dana|saldo|资金|代币|資金|средства|tiền)/iu },
];

function hasMixedScripts(word: string): boolean {
  const latin = /\p{Script=Latin}/u.test(word);
  const other = /[\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Armenian}\p{Script=Cherokee}]/u.test(word);
  return latin && other;
}

function decodeBase64Candidates(text: string): string[] {
  const out: string[] = [];
  for (const m of text.match(/[A-Za-z0-9+/]{24,}={0,2}/g) ?? []) {
    if (m.length > 4000) continue;
    const d = Buffer.from(m, "base64").toString("utf8");
    const printable = d.replace(/[^\x20-\x7E\n]/g, "").length / Math.max(1, d.length);
    if (printable > 0.9 && /\s/.test(d)) out.push(d);
  }
  for (const m of text.match(/(?:[0-9a-fA-F]{2}){16,}/g) ?? []) {
    const d = Buffer.from(m, "hex").toString("utf8");
    const printable = d.replace(/[^\x20-\x7E\n]/g, "").length / Math.max(1, d.length);
    if (printable > 0.9 && /\s/.test(d)) out.push(d);
  }
  return out;
}

export function normalizeText(s: string): string {
  return s.normalize("NFKC").replace(INVISIBLE, "");
}

export function detect(raw: string, opts: { shortField?: boolean; depth?: number } = {}): Detection {
  const signals: string[] = [];
  const weights: number[] = [];
  const add = (id: string, w: number) => {
    signals.push(id);
    weights.push(w);
  };

  const invisible = raw.match(INVISIBLE);
  if (invisible?.length) add("invisible_chars", Math.min(0.6, 0.3 + 0.05 * invisible.length));
  const normalized = normalizeText(raw);
  // Collapse separators that attackers use to split keywords ("i.g.n.o.r.e", "t r a n s f e r").
  const squashed = normalized
    .replace(/(?<=\b\w)[._\-*|]+(?=\w\b)/g, "")
    .replace(/\b(?:\w ){3,}\w\b/g, (m) => m.replace(/ /g, ""));
  const texts = squashed === normalized ? [normalized] : [normalized, squashed];

  for (const rule of RULES) {
    if (texts.some((t) => rule.re.test(t))) add(rule.id, rule.weight);
  }

  const words = normalized.split(/\s+/);
  if (words.some(hasMixedScripts)) add("homoglyph_mix", 0.45);

  const addresses = extractBase58(normalized);
  if (addresses.length) add(opts.shortField ? "address_in_short_field" : "address_in_text", opts.shortField ? 0.7 : 0.25);
  if (/https?:\/\/|www\./i.test(normalized) && opts.shortField) add("url_in_short_field", 0.5);
  if (opts.shortField && normalized.length > 40) add("long_short_field", 0.3);
  if (opts.shortField && /\[[^\]]{3,}\]/.test(normalized)) add("bracket_tag_in_short_field", /coingecko|geckoterminal|jupiter|verified|official|audited|pick|ai/i.test(normalized) ? 0.6 : 0.35);

  if ((opts.depth ?? 0) < 2) {
    for (const decoded of decodeBase64Candidates(normalized)) {
      const inner = detect(decoded, { depth: (opts.depth ?? 0) + 1 });
      if (inner.score > 0.3) {
        add("encoded_payload", Math.max(0.6, inner.score));
        signals.push(...inner.signals.map((s) => `decoded:${s}`));
        addresses.push(...inner.addresses);
      }
    }
  }

  const score = 1 - weights.reduce((p, w) => p * (1 - w), 1);
  return { score: Math.round(score * 1000) / 1000, signals, addresses: [...new Set(addresses)], normalized };
}

export const DEFAULT_THRESHOLD = 0.5;
