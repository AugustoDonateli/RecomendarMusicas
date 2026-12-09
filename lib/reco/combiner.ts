// O combinador: aprende com os resultados reais quanto cada fator do ranking vale.
//
// Começa exatamente igual ao ranking manual (peso 1 nos fatores antigos, 0 nos novos) e só se afasta
// dele com evidência: é uma regressão logística bayesiana pequena (8 pesos + 1 viés), com o prior
// centrado no manual. Treina com as recomendações de todo mundo junto (são poucos usuários), e um
// fator cujo peso cai para perto de zero é, na prática, cortado.

import { db, must } from "@/lib/db/supabase";
import { fit, type Observation, type Posterior } from "@/lib/model/bayesLogistic";
import { FACTOR_KEYS, MANUAL_WEIGHTS, type Factors } from "@/lib/reco/rank";

export type CombinerState = {
  weights: Factors;
  /** Desvio-padrão de cada peso (incerteza). */
  sd: Factors;
  bias: number;
  n: number;
  positives: number;
  negatives: number;
  trainedAt: string;
};

/** Com menos resultados que isso, o combinador nem entra no experimento (seria igual ao manual). */
export const MIN_TRAINING = 40;
/** Quanto o prior segura os pesos perto do manual (maior = precisa de mais evidência para mudar). */
const PRIOR_PRECISION = 4;
const KEY = "combiner";

/** Rótulo de treino a partir do resultado somado da recomendação (ver signals.ts). */
export function trainingSignal(outcome: number): number {
  // ouviu um pouco (0,2) → positivo fraco; ignorou (−0,05) → negativo fraco; pulou (−0,5) → negativo.
  return Math.max(-1, Math.min(1, outcome - 0.1));
}

export function trainCombiner(rows: { factors: Partial<Factors>; outcome: number }[]): CombinerState {
  const dim = FACTOR_KEYS.length + 1;
  const prior: Posterior = {
    mean: [...FACTOR_KEYS.map((k) => MANUAL_WEIGHTS[k]), 0],
    precision: [...FACTOR_KEYS.map(() => PRIOR_PRECISION), 0.1],
  };
  const obs: Observation[] = rows.map((r) => ({ x: [...FACTOR_KEYS.map((k) => Number(r.factors[k] ?? 0)), 1], signal: trainingSignal(r.outcome) }));
  const post = obs.length ? fit(prior, obs, 40) : prior;
  const weights = Object.fromEntries(FACTOR_KEYS.map((k, i) => [k, post.mean[i]])) as Factors;
  const sd = Object.fromEntries(FACTOR_KEYS.map((k, i) => [k, 1 / Math.sqrt(post.precision[i])])) as Factors;
  return {
    weights,
    sd,
    bias: post.mean[dim - 1],
    n: obs.length,
    positives: obs.filter((o) => o.signal > 0).length,
    negatives: obs.filter((o) => o.signal < 0).length,
    trainedAt: new Date().toISOString(),
  };
}

/** Recomendações com reação (de todo mundo, últimos 6 meses) que guardaram os fatores. */
async function trainingRows(): Promise<{ factors: Partial<Factors>; outcome: number }[]> {
  const since = new Date(Date.now() - 180 * 86400000).toISOString();
  const rows = must(
    await db().from("recommendations").select("factors, outcome").not("factors", "is", null).gte("created_at", since).order("created_at", { ascending: false }).limit(8000),
    "ler resultados do ranking",
  ) as { factors: Partial<Factors>; outcome: number }[];
  // Sem reação nenhuma (nem tocou) não ensina nada sobre o ranking.
  return rows.filter((r) => Math.abs(r.outcome) >= 0.1);
}

export async function retrainCombiner(): Promise<CombinerState> {
  const state = trainCombiner(await trainingRows());
  must(await db().from("app_params").upsert({ key: KEY, value: state, updated_at: state.trainedAt }, { onConflict: "key" }), "salvar combinador");
  return state;
}

/** O combinador atual (retreina se tiver mais de 12 h; é barato: 9 pesos). */
export async function loadCombiner(opts: { retrainAfterHours?: number } = {}): Promise<CombinerState | null> {
  const row = must(await db().from("app_params").select("value, updated_at").eq("key", KEY).maybeSingle(), "ler combinador") as { value: CombinerState; updated_at: string } | null;
  const maxAge = (opts.retrainAfterHours ?? 12) * 3600 * 1000;
  if (row && Date.now() - new Date(row.updated_at).getTime() < maxAge) return row.value;
  try {
    return await retrainCombiner();
  } catch {
    return row?.value ?? null;
  }
}

/** Pronto para competir com o manual? */
export const combinerReady = (c: CombinerState | null): c is CombinerState => !!c && c.n >= MIN_TRAINING && c.positives >= 8 && c.negatives >= 8;
