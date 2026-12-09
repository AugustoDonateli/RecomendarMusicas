// Ranking estágio 1: o modelo do usuário (com Thompson sampling) + controles do perfil
// + afinidade com o "eu" musical escolhido + distância dos negativos.
//
// Cada ingrediente vira um FATOR em escala log. A nota "manual" é a soma deles com peso 1 (o mesmo
// produto de sempre: modelo × perfil × fonte × lado × alvo × negativos). O combinador aprende com os
// resultados reais quanto cada fator vale de verdade e pode zerar os que não ajudam.

import { cosine } from "@/lib/features/trackVector";
import { predictProb, sampleWeights, scoreWith, uncertainty, type Posterior } from "@/lib/model/bayesLogistic";
import type { Cluster } from "@/lib/model/clusters";
import { settingsPenalty, type UserSettings } from "@/lib/model/settings";
import type { Candidate } from "@/lib/reco/types";
import type { Rng } from "@/lib/util/random";
import { clamp } from "@/lib/util/text";

/** Os fatores do ranking. Os 6 primeiros são o produto "manual"; os 2 últimos só o combinador usa. */
export const FACTOR_KEYS = ["model", "profile", "source", "side", "target", "neg", "agree", "aiSource"] as const;
export type FactorKey = (typeof FACTOR_KEYS)[number];
export type Factors = Record<FactorKey, number>;
/** Pesos do manual: 1 nos fatores do produto antigo, 0 nos novos. */
export const MANUAL_WEIGHTS: Factors = { model: 1, profile: 1, source: 1, side: 1, target: 1, neg: 1, agree: 0, aiSource: 0 };

export const FACTOR_LABELS: Record<FactorKey, string> = {
  model: "Modelo do seu gosto",
  profile: "Controles do perfil (nicho, época, energia…)",
  source: "Força da fonte (quão parecida a fonte disse que é)",
  side: "Proximidade do lado escolhido",
  target: "Proximidade da música/playlist de partida",
  neg: "Distância do que você pulou",
  agree: "Várias fontes concordando",
  aiSource: "Sugerida pela IA",
};

export type RankContext = {
  posterior: Posterior;
  settings: UserSettings;
  clusters: Cluster[];
  targetClusterId?: string | null;
  /** Alvo explícito (ex.: "tipo essa música", centro de uma playlist) e quanto ele pesa (0..1). */
  targetVector?: number[] | null;
  targetWeight?: number;
  negativeCentroid?: number[] | null;
  /** Modelo de um conjunto (playlist, um lado): o que DEFINE aquele conjunto, e quanto ele pesa (0..1). */
  focus?: { posterior: Posterior; weight: number } | null;
  /** Para Thompson sampling. Sem rng = ranking pela média (determinístico). */
  rng?: Rng;
  explorationScale?: number;
  /** Pesos aprendidos (combinador). Sem eles, a nota combinada é igual à manual. */
  combiner?: Factors | null;
};

/** Quão longe da sua bolha a faixa está (0 = no centro do seu gosto, 1 = bem longe). */
export function discoveryOf(vector: number[], clusters: Cluster[]): number {
  if (clusters.length === 0) return 0.5;
  const best = Math.max(...clusters.map((c) => cosine(vector, c.centroid)));
  return clamp(1 - best);
}

const ln = (x: number) => Math.log(Math.max(1e-4, x));

export function combine(f: Factors, w: Factors): number {
  let s = 0;
  for (const k of FACTOR_KEYS) s += (w[k] ?? 0) * (f[k] ?? 0);
  return s;
}

export function rankCandidates(cands: Candidate[], ctx: RankContext): Candidate[] {
  const sampled = ctx.rng ? sampleWeights(ctx.posterior, ctx.rng, ctx.explorationScale ?? 1) : null;
  const target = ctx.targetClusterId ? ctx.clusters.find((c) => c.id === ctx.targetClusterId) : null;

  return cands
    .map((c) => {
      const discovery = discoveryOf(c.vector, ctx.clusters);
      const scalars = { ...c.scalars, discovery };
      let model = sampled ? scoreWith(sampled, c.vector) : predictProb(ctx.posterior, c.vector);
      let predicted = predictProb(ctx.posterior, c.vector);
      if (ctx.focus) {
        // Num modo com foco, "cabe no conjunto" pesa mais que o seu gosto geral.
        // Pela média (sem o desconto de incerteza, que empurrava para cima faixas com muitos traços raros).
        const fp = scoreWith(ctx.focus.posterior.mean, c.vector);
        const fw = clamp(ctx.focus.weight);
        model = (1 - fw) * model + fw * fp;
        predicted = (1 - fw) * predicted + fw * fp;
      }
      const tw = ctx.targetWeight ?? 0.5;
      const rest = {
        profile: -settingsPenalty(scalars, ctx.settings),
        source: ln(1 + 0.2 * clamp(c.sourceScore)),
        side: target ? ln(0.55 + 0.45 * clamp(cosine(c.vector, target.centroid))) : 0,
        target: ctx.targetVector ? ln(1 - tw + tw * clamp(cosine(c.vector, ctx.targetVector))) : 0,
        neg: ctx.negativeCentroid ? ln(1 - 0.35 * clamp(cosine(c.vector, ctx.negativeCentroid))) : 0,
        agree: Math.min(3, Math.max(0, c.sources.length - 1)),
        aiSource: c.sources.includes("ai") ? 1 : 0,
      };
      // Para ordenar: o modelo sorteado (explora). Para aprender os pesos: a média (sem o ruído do sorteio).
      const live: Factors = { model: ln(model), ...rest };
      const factors: Factors = { model: ln(predicted), ...rest };
      const manual = Math.exp(combine(live, MANUAL_WEIGHTS));
      return {
        ...c,
        scalars,
        modelScore: model,
        predicted,
        uncertainty: uncertainty(ctx.posterior, c.vector),
        factors,
        finalScore: manual,
        combinedScore: ctx.combiner ? combine(live, ctx.combiner) : Math.log(manual),
      };
    })
    .sort((a, b) => (b.finalScore ?? 0) - (a.finalScore ?? 0));
}

/** A mesma lista, na ordem do combinador. */
export const byCombiner = (ranked: Candidate[]) => ranked.slice().sort((a, b) => (b.combinedScore ?? 0) - (a.combinedScore ?? 0));
