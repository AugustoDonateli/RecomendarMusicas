// Cliente do Claude: saídas estruturadas (validadas com Zod), cache do system prompt,
// fallback do servidor em caso de recusa e registro de custo por chamada.

import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { z } from "zod";
import { aiAvailable, noteSpend } from "@/lib/ai/budget";
import { db } from "@/lib/db/supabase";
import { env } from "@/lib/env";

let client: Anthropic | null = null;
export function anthropic(): Anthropic {
  if (!client) client = new Anthropic(); // lê ANTHROPIC_API_KEY do ambiente
  return client;
}

export const model = () => env.claudeModel();

// Preços por milhão de tokens (US$): entrada, saída, leitura de cache, escrita de cache.
const PRICES: Record<string, [number, number, number, number]> = {
  "claude-opus-5-5": [4, 20, 0.2, 5],
  "claude-sonnet-5-5": [2, 10, 0.1, 2.5],
  "claude-haiku-5-5": [0.1, 0.5, 0.01, 0.125],
};

export type Usage = {
  input_tokens?: number | null;
  output_tokens?: number | null;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
};

export function costUsd(modelId: string, u: Usage, batch = false): number {
  const [i, o, cr, cw] = PRICES[modelId] ?? PRICES["claude-opus-5-5"];
  const c =
    ((u.input_tokens ?? 0) * i + (u.output_tokens ?? 0) * o + (u.cache_read_input_tokens ?? 0) * cr + (u.cache_creation_input_tokens ?? 0) * cw) / 1e6;
  return batch ? c / 2 : c;
}

export async function logUsage(purpose: string, userId: string | null, modelId: string, u: Usage, batch = false) {
  noteSpend(costUsd(modelId, u, batch));
  try {
    await db()
      .from("llm_usage")
      .insert({
        user_id: userId,
        purpose,
        model: modelId,
        input_tokens: u.input_tokens ?? 0,
        output_tokens: u.output_tokens ?? 0,
        cache_read_tokens: u.cache_read_input_tokens ?? 0,
        cache_write_tokens: u.cache_creation_input_tokens ?? 0,
        cost_usd: costUsd(modelId, u, batch),
      });
  } catch {
    // registro de custo nunca derruba a recomendação
  }
}

export class AiError extends Error {}

/** Uma chamada ao Claude que devolve um objeto validado pelo schema. */
export async function structured<S extends z.ZodType>(opts: {
  purpose: string;
  userId: string | null;
  system: string;
  user: string;
  schema: S;
  effort?: "low" | "medium" | "high" | "xhigh" | "max";
  maxTokens?: number;
}): Promise<z.infer<S>> {
  const m = model();
  if (!(await aiAvailable())) throw new AiError("Teto mensal de gasto com IA atingido: o site segue sem IA até o mês virar.");
  // O Haiku não tem fallback do servidor (o parâmetro dá erro 400 nele).
  const fallback = m.startsWith("claude-haiku") ? {} : { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const };
  try {
    const res = await anthropic().beta.messages.parse({
      model: m,
      max_tokens: opts.maxTokens ?? 16000,
      ...fallback,
      // System prompt fixo primeiro, com cache: chamadas seguidas pagam ~5% dele.
      system: [{ type: "text", text: opts.system, cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: opts.user }],
      output_config: { effort: opts.effort ?? "medium", format: betaZodOutputFormat(opts.schema) },
    });
    await logUsage(opts.purpose, opts.userId, res.model ?? m, res.usage);
    if (res.stop_reason === "refusal") throw new AiError("A IA recusou esta solicitação.");
    if (res.stop_reason === "max_tokens") throw new AiError("A resposta da IA ficou longa demais.");
    if (!res.parsed_output) throw new AiError("A IA devolveu um formato inesperado.");
    return res.parsed_output as z.infer<S>;
  } catch (e) {
    if (e instanceof AiError) throw e;
    if (e instanceof Anthropic.AuthenticationError) throw new AiError("Chave da API da Anthropic inválida (ANTHROPIC_API_KEY).");
    if (e instanceof Anthropic.RateLimitError) throw new AiError("Limite da API da Anthropic atingido. Tente em instantes.");
    if (e instanceof Anthropic.APIError) throw new AiError(`Erro da API da Anthropic (${e.status}): ${e.message}`);
    throw e;
  }
}
