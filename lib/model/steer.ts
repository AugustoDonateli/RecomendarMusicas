// "O motivo vira controle": os motivos de cada recomendação ("vocal sussurrado", “letra sobre
// saudade”) são clicáveis, e "mais disso / menos disso" vira um sinal direto naquela característica.
// Não acrescenta parâmetro nenhum ao modelo: é uma observação a mais, só que sobre uma
// característica em vez de uma música.

import { FEATURE_LABELS, FEATURE_SEGMENT, SEGMENT_OFFSET, VECTOR_DIM, isHiddenFeature } from "@/lib/features/trackVector";
import { encodeFreeTags, freeTagContributions, freeTagKey } from "@/lib/features/freeTags";
import type { TrackCard } from "@/lib/types";

export type Trait = { key: string; label: string };

/** Segmentos que não fazem sentido como motivo clicável (contínuos demais ou internos). */
const NOT_STEERABLE = new Set(["bias", "timbre", "free", "tempo"]);

const featureKey = (i: number) => `f:${FEATURE_SEGMENT[i]}:${FEATURE_LABELS[i]}`;

/** As características que mais somaram na nota desta faixa (as que dá pra pedir mais ou menos). */
export function traitsFor(card: TrackCard, vector: number[], mean: ArrayLike<number>, k = 3): (Trait & { v: number })[] {
  const features = vector
    .map((x, i) => ({ v: x * mean[i], i }))
    // (o som é centrado em 0: "som brilhante" só vale como motivo se a faixa é brilhante mesmo)
    .filter((d) => d.v > 0 && !isHiddenFeature(d.i) && !NOT_STEERABLE.has(FEATURE_SEGMENT[d.i]) && (FEATURE_SEGMENT[d.i] !== "sound" || vector[d.i] > 0))
    .map((d) => ({ key: featureKey(d.i), label: FEATURE_LABELS[d.i].toLowerCase(), v: d.v }));
  const tags = freeTagContributions(card, mean, SEGMENT_OFFSET.free)
    .filter((t) => t.v > 0)
    .map((t) => ({ key: `t:${t.label}`, label: `“${t.label}”`, v: t.v }));
  const seen = new Set<string>();
  return [...features, ...tags]
    .sort((a, b) => b.v - a.v)
    .filter((t) => (seen.has(t.label) ? false : (seen.add(t.label), true)))
    .slice(0, k);
}

/** O vetor que representa "esta característica" (para virar uma observação no modelo). */
export function steerVector(key: string): { x: number[]; label: string } | null {
  const x = new Array(VECTOR_DIM).fill(0);
  if (key.startsWith("t:")) {
    const label = key.slice(2).trim();
    if (!label || label.length > 60) return null;
    const block = encodeFreeTags([{ key: freeTagKey(label), label, w: 1 }]);
    if (!block.some((v) => v !== 0)) return null;
    block.forEach((v, i) => (x[SEGMENT_OFFSET.free + i] = v));
    return { x, label: `“${label}”` };
  }
  const m = key.match(/^f:([a-z_]+):(.+)$/);
  if (!m) return null;
  const i = FEATURE_LABELS.findIndex((l, j) => FEATURE_SEGMENT[j] === m[1] && l === m[2]);
  if (i < 0 || NOT_STEERABLE.has(m[1]) || isHiddenFeature(i)) return null;
  x[i] = 1;
  return { x, label: FEATURE_LABELS[i].toLowerCase() };
}

/** Peso de um pedido explícito ("mais disso" = +1, "menos disso" = −1). */
export const STEER_SIGNAL = 1;
