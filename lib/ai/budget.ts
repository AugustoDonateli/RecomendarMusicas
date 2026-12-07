// Teto de gasto com IA: somamos o custo registrado de cada chamada no mês (de todos os usuários,
// porque a conta é uma só). Passou do teto, a IA descansa até o mês virar e o site segue sem ela.

import { db } from "@/lib/db/supabase";
import { env } from "@/lib/env";

let cache: { at: number; spent: number } | null = null;

/** Quanto já foi gasto com IA neste mês (US$). Guardado por 1 minuto. */
export async function aiSpentThisMonth(): Promise<number> {
  if (cache && Date.now() - cache.at < 60_000) return cache.spent;
  const now = new Date();
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
  const { data, error } = await db().from("llm_usage").select("cost_usd").gte("created_at", start);
  if (error) return cache?.spent ?? 0; // sem conseguir ler, não trava (o próximo minuto tenta de novo)
  const spent = (data as { cost_usd: number | string }[]).reduce((s, r) => s + Number(r.cost_usd), 0);
  cache = { at: Date.now(), spent };
  return spent;
}

/** Soma um gasto na conta local (pra várias chamadas seguidas não passarem do teto juntas). */
export function noteSpend(usd: number) {
  if (cache) cache.spent += usd;
}

/** A IA pode ser usada agora? (tem chave e ainda não bateu o teto do mês) */
export async function aiAvailable(): Promise<boolean> {
  if (!env.hasAnthropic()) return false;
  return (await aiSpentThisMonth()) < env.aiMonthlyLimitUsd();
}
