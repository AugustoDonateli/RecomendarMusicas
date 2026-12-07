// "O que define este conjunto?" — um modelo treinado SÓ para uma playlist (ou um dos seus lados).
//
// Positivos: as faixas do conjunto. Negativos: o resto da sua biblioteca e "música em geral".
// Assim o modelo aprende o que DIFERENCIA o conjunto (ex.: "pra jogar", "viralizou em 2020",
// "anos 80", "em espanhol"), e não o seu gosto geral nem uma média borrada de gêneros.

import { FEATURE_LABELS, FEATURE_SEGMENT, SEGMENTS, SEGMENT_OFFSET } from "@/lib/features/trackVector";
import { boostFreeTag, freeTagShares, type FreeTag } from "@/lib/features/freeTags";
import { createPrior, fit, topWeights, type Observation, type Posterior } from "@/lib/model/bayesLogistic";

export type Trait = { label: string; weight: number; share: number; restShare: number };
export type Rule = { i: number; label: string; share: number; contrastShare: number; lift: number };
/** Regra feita de uma marca livre (ex.: "letra sobre saudade" em 60% das faixas). */
export type TagRule = { key: string; label: string; share: number; contrastShare: number; lift: number };
export type FocusProfile = {
  posterior: Posterior;
  traits: Trait[];
  avoid: Trait[];
  rules: Rule[];
  tagRules: TagRule[];
  /** Com o que as regras foram comparadas: as candidatas desta lista ou o resto + música em geral. */
  contrast: "candidatas" | "resto";
  size: number;
};

/** Força do empurrão das regras de marca (a marca divide a norma com as outras marcas da faixa). */
const TAG_BOOST = 2;

/** Segmentos que viram "traços" legíveis (o resto, como andamento e áudio, entra só no modelo). */
const READABLE = new Set(["tags", "era", "popularity", "vocal", "vocal_style", "production", "mood", "language", "use", "culture", "viral_year"]);

// Dado faltando não é "não tem o traço": uma candidata ainda sem número de ouvintes não conta como
// "não é nichada", e uma faixa sem descrição da IA não conta como "não é pra jogar".
const SEG_SIZE = Object.fromEntries(SEGMENTS.map((s) => [s.name, s.size]));
const AI_SEGMENTS = new Set(["vocal", "vocal_style", "production", "mood", "language", "use", "culture", "viral_year"]);
const anyIn = (v: number[], seg: string) => {
  const o = SEGMENT_OFFSET[seg];
  for (let k = o; k < o + SEG_SIZE[seg]; k++) if (v[k] !== 0) return true;
  return false;
};
function hasData(v: number[], i: number): boolean {
  const seg = FEATURE_SEGMENT[i];
  if (AI_SEGMENTS.has(seg)) return anyIn(v, "language"); // toda descrição da IA tem idioma
  if (seg === "tags" || seg === "era" || seg === "popularity") return anyIn(v, seg);
  return true;
}
/** Fração das faixas (com o dado) que têm o traço; null se poucas têm o dado. */
function shareOf(vs: number[][], i: number, minN = 5): number | null {
  let n = 0;
  let k = 0;
  for (const v of vs) {
    if (!hasData(v, i)) continue;
    n++;
    if (v[i] > 0.3) k++;
  }
  return n >= Math.min(minN, vs.length) && n > 0 ? k / n : null;
}
const share = (vs: number[][], i: number) => shareOf(vs, i) ?? 0;

export function buildFocusProfile(input: {
  members: number[][];
  rest: number[][];
  background: number[][];
  lookalikes?: number[][];
  /** As candidatas desta lista (sem rótulo): vizinhas de gênero REAIS do conjunto. */
  unlabeled?: number[][];
  shares?: { rest: number; background: number; lookalikes: number; unlabeled: number };
  priorPrecision?: number;
  /** Reforço das "regras" claras (0 = desligado). */
  ruleBoost?: number;
  /** Marcas livres das faixas do conjunto e das vizinhas de comparação (para as regras de marca). */
  freeTags?: { members: FreeTag[][]; contrast: FreeTag[][] };
}): FocusProfile {
  const { members, rest, background, lookalikes = [], unlabeled = [] } = input;
  const sh = input.shares ?? { rest: 0.25, background: 0.2, lookalikes: 0.2, unlabeled: 0.35 };
  const dim = members[0].length;
  // Negativos com massa total ~1,5× a dos positivos, divididos entre: o resto da sua biblioteca,
  // música em geral, "parecidas no gênero" e as candidatas (essas duas revelam o padrão além do gênero).
  const groups = [
    { xs: rest, share: sh.rest },
    { xs: background, share: sh.background },
    { xs: lookalikes, share: sh.lookalikes },
    { xs: unlabeled, share: sh.unlabeled },
  ].filter((g) => g.xs.length && g.share > 0);
  const totalShare = groups.reduce((s, g) => s + g.share, 0);
  const posMass = members.length;
  const obs: Observation[] = members.map((x) => ({ x, signal: 1 }));
  for (const g of groups) {
    const signal = -Math.min(1, (1.5 * posMass * (g.share / totalShare)) / g.xs.length);
    for (const x of g.xs) obs.push({ x, signal });
  }
  const posterior = fit(createPrior(dim, input.priorPrecision ?? 1), obs, 30);

  // Regras: traços legíveis MUITO mais comuns no conjunto que nas vizinhas (as candidatas, se
  // houver; senão o resto da biblioteca + música em geral — as "parecidas no gênero" não servem
  // aqui, porque copiam as tags e esconderiam um padrão como a tag "gaming"). Ex.: "pra jogar"
  // em 55% da playlist e 6% das candidatas. Ganham um reforço no modelo, como um curador faria.
  const contrast = unlabeled.length ? unlabeled : [...rest, ...background];
  const rules: Rule[] = [];
  const boost = input.ruleBoost ?? 1.2;
  if (boost > 0 && members.length >= 8 && contrast.length) {
    for (let i = 0; i < dim; i++) {
      if (!READABLE.has(FEATURE_SEGMENT[i])) continue;
      const sm = shareOf(members, i);
      const sc = shareOf(contrast, i);
      if (sm == null || sc == null) continue;
      const lift = (sm + 0.02) / (sc + 0.02);
      if (sm >= 0.35 && lift >= 2.5) rules.push({ i, label: FEATURE_LABELS[i], share: sm, contrastShare: sc, lift });
    }
    rules.sort((a, b) => b.lift * b.share - a.lift * a.share).splice(3);
    for (const r of rules) posterior.mean[r.i] += Math.min(2, boost * Math.log(r.lift));
  }

  // O mesmo com as marcas livres: um tema que ninguém previu ("letra sobre saudade", "pra faxina")
  // vira regra se aparece muito mais no conjunto do que nas vizinhas.
  const tagRules: TagRule[] = [];
  const ft = input.freeTags;
  if (boost > 0 && ft && ft.members.length >= 8 && ft.contrast.length) {
    const inSet = freeTagShares(ft.members);
    const outside = freeTagShares(ft.contrast);
    for (const [key, { label, share: sm }] of inSet) {
      if (sm < 0.3) continue;
      const sc = outside.get(key)?.share ?? 0;
      const lift = (sm + 0.02) / (sc + 0.02);
      if (lift >= 2.5) tagRules.push({ key, label, share: sm, contrastShare: sc, lift });
    }
    tagRules.sort((a, b) => b.lift * b.share - a.lift * a.share).splice(3);
    for (const r of tagRules) boostFreeTag(posterior.mean, SEGMENT_OFFSET.free, r.key, TAG_BOOST * Math.min(2, boost * Math.log(r.lift)));
  }

  const describe = (d: { i: number; label: string; weight: number }): Trait => ({ label: d.label, weight: d.weight, share: share(members, d.i), restShare: share(rest.length ? rest : background, d.i) });
  const tw = topWeights(posterior, FEATURE_LABELS, 40, (i) => !READABLE.has(FEATURE_SEGMENT[i]));
  return {
    posterior,
    // Traço = pesa no modelo E aparece em boa parte do conjunto (senão é coincidência de 1–2 faixas).
    traits: tw.positive.map(describe).filter((t) => t.share >= 0.25).slice(0, 8),
    avoid: tw.negative.map(describe).filter((t) => t.restShare >= 0.15 && t.share <= 0.1).slice(0, 6),
    rules,
    tagRules,
    contrast: unlabeled.length ? "candidatas" : "resto",
    size: members.length,
  };
}

/** Texto curto do padrão, para a IA e para mostrar na tela. */
export function profileText(p: FocusProfile): string {
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  const where = p.contrast === "candidatas" ? "nas candidatas parecidas" : "no resto da biblioteca e na música em geral";
  const rules = [...p.tagRules.map((r) => `“${r.label}”`), ...p.rules.map((r) => r.label)].map((label, k) => {
    const r = k < p.tagRules.length ? p.tagRules[k] : p.rules[k - p.tagRules.length];
    return `${label} (${pct(r.share)} das faixas, contra ${pct(r.contrastShare)} ${where})`;
  });
  const traits = p.traits.map((t) => `${t.label} (${pct(t.share)} das faixas, contra ${pct(t.restShare)} no resto)`);
  const avoid = p.avoid.map((t) => t.label);
  return [rules.length ? `Regra clara: ${rules.join("; ")}.` : "", traits.length ? `O que define: ${traits.join("; ")}.` : "", avoid.length ? `Quase nunca tem: ${avoid.join(", ")}.` : ""].filter(Boolean).join(" ");
}
