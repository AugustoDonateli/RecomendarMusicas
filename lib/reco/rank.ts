// Ranking estágio 1: o modelo do usuário (com Thompson sampling) + controles do perfil
// + afinidade com o "eu" musical escolhido + distância dos negativos.

import { cosine } from "@/lib/features/trackVector";
import { predictProb, sampleWeights, scoreWith, uncertainty, type Posterior } from "@/lib/model/bayesLogistic";
import type { Cluster } from "@/lib/model/clusters";
import { settingsPenalty, type UserSettings } from "@/lib/model/settings";
import type { Candidate } from "@/lib/reco/types";
import type { Rng } from "@/lib/util/random";
import { clamp } from "@/lib/util/text";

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
};

/** Quão longe da sua bolha a faixa está (0 = no centro do seu gosto, 1 = bem longe). */
export function discoveryOf(vector: number[], clusters: Cluster[]): number {
  if (clusters.length === 0) return 0.5;
  const best = Math.max(...clusters.map((c) => cosine(vector, c.centroid)));
  return clamp(1 - best);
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
      let score = model * Math.exp(-settingsPenalty(scalars, ctx.settings));
      score *= 1 + 0.2 * clamp(c.sourceScore);
      if (target) score *= 0.55 + 0.45 * clamp(cosine(c.vector, target.centroid));
      if (ctx.targetVector) {
        const tw = ctx.targetWeight ?? 0.5;
        score *= 1 - tw + tw * clamp(cosine(c.vector, ctx.targetVector));
      }
      if (ctx.negativeCentroid) score *= 1 - 0.35 * clamp(cosine(c.vector, ctx.negativeCentroid));
      return {
        ...c,
        scalars,
        modelScore: model,
        predicted,
        uncertainty: uncertainty(ctx.posterior, c.vector),
        finalScore: score,
      };
    })
    .sort((a, b) => (b.finalScore ?? 0) - (a.finalScore ?? 0));
}
