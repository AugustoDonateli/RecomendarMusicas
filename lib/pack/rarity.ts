// Pacote do dia: raridade das cartas e sequência de dias. Funções puras (testadas).

export type Rarity = "comum" | "rara" | "epica" | "lendaria";
export const RARITIES: Rarity[] = ["comum", "rara", "epica", "lendaria"];
export const RARITY_LABEL: Record<Rarity, string> = { comum: "Comum", rara: "Rara", epica: "Épica", lendaria: "Lendária" };

/** O pacote é do dia no horário de Brasília (vira à meia-noite daqui, não em UTC). */
export const PACK_TZ = "America/Sao_Paulo";
export const packDay = (now = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: PACK_TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);

/**
 * Raridade = quão escondida a música é (nicho) + quanto o modelo aposta que você vai curtir.
 * Uma lendária é uma joia rara que tem tudo a ver com você.
 */
export function rarityScore(niche: number | null | undefined, predicted: number): number {
  const n = niche ?? 0.5;
  return 0.55 * n + 0.45 * Math.max(0, Math.min(1, predicted));
}

export function rarityOf(score: number): Rarity {
  if (score >= 0.78) return "lendaria";
  if (score >= 0.66) return "epica";
  if (score >= 0.52) return "rara";
  return "comum";
}

const rank = (r: Rarity) => RARITIES.indexOf(r);

/**
 * Monta o pacote: das candidatas, a de maior raridade vira a carta especial (sempre pelo menos rara,
 * e é a última a ser revelada); as outras 4 completam, da menos para a mais rara.
 */
export function buildPack<T extends { niche: number | null; predicted: number }>(cands: T[], size = 5): (T & { rarity: Rarity; score: number })[] {
  const scored = cands.map((c) => ({ ...c, score: rarityScore(c.niche, c.predicted), rarity: rarityOf(rarityScore(c.niche, c.predicted)) }));
  if (!scored.length) return [];
  scored.sort((a, b) => b.score - a.score);
  const [hit, ...rest] = scored;
  if (rank(hit.rarity) < rank("rara")) hit.rarity = "rara";
  // As outras: espalhadas pela lista (não só as 4 melhores), pra ter variedade de raridade.
  const step = rest.length / Math.max(1, size - 1);
  const others = Array.from({ length: Math.min(size - 1, rest.length) }, (_, i) => rest[Math.floor(i * step)]);
  return [...others.sort((a, b) => a.score - b.score), hit];
}

/** Dias seguidos abrindo o pacote, terminando hoje (ou ontem, se hoje ainda não abriu). */
export function streakOf(openedDays: string[], today: string): number {
  const set = new Set(openedDays);
  const prev = (d: string) => {
    const t = new Date(`${d}T12:00:00Z`);
    t.setUTCDate(t.getUTCDate() - 1);
    return t.toISOString().slice(0, 10);
  };
  let d = set.has(today) ? today : prev(today);
  let n = 0;
  while (set.has(d)) {
    n++;
    d = prev(d);
  }
  return n;
}

/** Maior sequência de dias seguidos já feita. */
export function bestStreak(openedDays: string[]): number {
  const days = [...new Set(openedDays)].sort();
  let best = 0;
  let cur = 0;
  let last: number | null = null;
  for (const d of days) {
    const t = Date.parse(`${d}T12:00:00Z`) / 86_400_000;
    cur = last !== null && Math.round(t - last) === 1 ? cur + 1 : 1;
    best = Math.max(best, cur);
    last = t;
  }
  return best;
}
