// Grupos de características, para o "freio por grupo": quando um grupo atrapalha a previsão de
// músicas novas (medido no laboratório), o modelo passa a exigir mais evidência antes de dar peso a
// ele. Não cria parâmetro novo: só muda quanto o modelo confia em cada parte do vetor.

import { FEATURE_SEGMENT, VECTOR_DIM } from "@/lib/features/trackVector";

export const PRIOR_GROUPS = {
  tags: { segments: ["tags"], label: "gêneros e estilos" },
  audio: { segments: ["audio", "tempo"], label: "energia, dançante, andamento" },
  era: { segments: ["era"], label: "época" },
  popularity: { segments: ["popularity"], label: "nicho ou popular" },
  vocal: { segments: ["vocal", "vocal_style"], label: "vocal" },
  production: { segments: ["production"], label: "produção" },
  mood: { segments: ["mood"], label: "clima" },
  language: { segments: ["language"], label: "idioma" },
  use: { segments: ["use"], label: "pra que serve" },
  culture: { segments: ["culture", "viral_year"], label: "contexto cultural e virais" },
  sound: { segments: ["sound", "timbre"], label: "o som (análise da prévia)" },
  free: { segments: ["free"], label: "marcas livres" },
} as const;
export type PriorGroup = keyof typeof PRIOR_GROUPS;
export const GROUP_KEYS = Object.keys(PRIOR_GROUPS) as PriorGroup[];

/** Freios possíveis (multiplicam a precisão do prior): 4 = segura, 25 = quase desliga. */
export const BRAKE_LEVELS = { leve: 4, forte: 25 } as const;
/** Usado só no laboratório, para medir o modelo sem o grupo. */
export const ABLATE = 400;

const groupOfSegment = new Map<string, PriorGroup>(GROUP_KEYS.flatMap((g) => PRIOR_GROUPS[g].segments.map((s) => [s, g] as [string, PriorGroup])));
export const FEATURE_GROUP: (PriorGroup | null)[] = FEATURE_SEGMENT.map((s) => groupOfSegment.get(s) ?? null);

/** A precisão do prior, dimensão a dimensão, com os freios aplicados. */
export function priorPrecision(brakes: Partial<Record<string, number>> | null | undefined, base = 1): number[] {
  const out = new Array(VECTOR_DIM).fill(base);
  if (!brakes) return out;
  for (let i = 0; i < VECTOR_DIM; i++) {
    const g = FEATURE_GROUP[i];
    const m = g ? brakes[g] : undefined;
    if (m && m > 0) out[i] = base * m;
  }
  return out;
}
