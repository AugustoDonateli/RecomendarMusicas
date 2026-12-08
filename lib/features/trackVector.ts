// O "cartão" numérico de cada música: ~330 dimensões que descrevem estilo,
// som, época, popularidade, vocal, produção, humor, idioma, contexto cultural e marcas livres.

import {
  CULTURAL_CONTEXTS,
  LANGUAGES,
  MOODS,
  PRODUCTIONS,
  USE_CONTEXTS,
  VOCAL_STYLES,
  type Scalars,
  type TrackCard,
} from "@/lib/types";
import { clamp } from "@/lib/util/text";
import { VOCAB, VOCAB_SIZE, tagsToVocab } from "@/lib/features/vocabulary";
import { SOUND_DIM, SOUND_LABELS, TIMBRE_DIM } from "@/lib/features/soundLabels";
import { encodeFreeTags, FREE_DIM, freeTagsOf } from "@/lib/features/freeTags";

/** Mude este número sempre que o layout do vetor mudar (força recálculo). */
export const VECTOR_VERSION = 5;

const AUDIO_KEYS = ["energy", "valence", "danceability", "acousticness", "instrumentalness", "speechiness"] as const;
const TEMPO_CENTERS = [80, 110, 140];
const ERA_CENTERS = [1965, 1975, 1985, 1995, 2005, 2012, 2017, 2021, 2025];
const POP_CENTERS = [0.85, 0.5, 0.15]; // nicho, meio, mainstream (em "nicheScore")
const VOCAL_GENDER_KEYS = ["female", "male", "mixed", "none"] as const;
const VIRAL_YEARS = [2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026];

type Segment = { name: string; size: number; labels: string[] };

const AUDIO_LABELS: Record<(typeof AUDIO_KEYS)[number], string> = {
  energy: "energia",
  valence: "positividade",
  danceability: "dançabilidade",
  acousticness: "som acústico",
  instrumentalness: "instrumental",
  speechiness: "fala/rap",
};
const LABELS_PT: Record<string, string> = {
  female: "vocal feminino",
  male: "vocal masculino",
  mixed: "vocal misto",
  none: "sem vocal",
  soft: "vocal suave/sussurrado",
  powerful: "vocal potente",
  autotune: "autotune",
  rap: "rap/flow",
  falsetto: "falsete",
  lofi: "produção lo-fi",
  polished: "produção polida",
  acoustic: "produção acústica",
  electronic: "produção eletrônica",
  orchestral: "orquestral",
  live: "som cru/ao vivo",
  melancholic: "melancólico",
  euphoric: "eufórico",
  chill: "tranquilo",
  aggressive: "agressivo",
  romantic: "romântico",
  nostalgic: "nostálgico",
  dark: "sombrio",
  uplifting: "pra cima",
  pt: "em português",
  en: "em inglês",
  es: "em espanhol",
  ko: "em coreano",
  ja: "em japonês",
  fr: "em francês",
  other: "outro idioma",
  instrumental: "instrumental",
  tiktok_viral: "viral no TikTok",
  soundtrack: "trilha de filme/série",
  meme: "meme",
  anime: "anime",
  gaming: "de games (trilha/GTA/FIFA…)",
  sports: "esporte/torcida",
  seasonal: "data comemorativa",
  classic_hit: "clássico",
  underground_scene: "cena underground",
};

const USE_LABELS: Record<(typeof USE_CONTEXTS)[number], string> = {
  gaming: "pra jogar",
  workout: "pra treinar",
  focus: "pra estudar/focar",
  driving: "pra dirigir",
  party: "pra festa",
  relax: "pra relaxar",
  sleep: "pra dormir",
  romance: "a dois",
};

export const SEGMENTS: Segment[] = [
  { name: "tags", size: VOCAB_SIZE, labels: VOCAB.map((v) => v.label) },
  { name: "audio", size: AUDIO_KEYS.length, labels: AUDIO_KEYS.map((k) => AUDIO_LABELS[k]) },
  { name: "tempo", size: TEMPO_CENTERS.length, labels: ["andamento lento", "andamento médio", "andamento rápido"] },
  { name: "era", size: ERA_CENTERS.length, labels: ERA_CENTERS.map((y) => `época ~${y}`) },
  { name: "popularity", size: POP_CENTERS.length + 1, labels: ["bem nichado", "meio-termo", "bem popular", "tendência ao nicho"] },
  { name: "vocal", size: VOCAL_GENDER_KEYS.length, labels: VOCAL_GENDER_KEYS.map((k) => LABELS_PT[k]) },
  { name: "vocal_style", size: VOCAL_STYLES.length, labels: VOCAL_STYLES.map((k) => LABELS_PT[k]) },
  { name: "production", size: PRODUCTIONS.length, labels: PRODUCTIONS.map((k) => LABELS_PT[k]) },
  { name: "mood", size: MOODS.length, labels: MOODS.map((k) => LABELS_PT[k]) },
  { name: "language", size: LANGUAGES.length, labels: LANGUAGES.map((k) => LABELS_PT[k]) },
  { name: "use", size: USE_CONTEXTS.length, labels: USE_CONTEXTS.map((k) => USE_LABELS[k]) },
  { name: "culture", size: CULTURAL_CONTEXTS.length, labels: CULTURAL_CONTEXTS.map((k) => LABELS_PT[k]) },
  { name: "viral_year", size: VIRAL_YEARS.length, labels: VIRAL_YEARS.map((y) => `viralizou em ${y}`) },
  { name: "sound", size: SOUND_LABELS.length, labels: [...SOUND_LABELS] },
  { name: "timbre", size: TIMBRE_DIM, labels: Array.from({ length: TIMBRE_DIM }, (_, i) => `timbre ${i + 1}`) },
  // Marcas livres (lib/features/freeTags.ts): casas de hashing, sem nome próprio.
  { name: "free", size: FREE_DIM, labels: Array.from({ length: FREE_DIM }, () => "marca livre") },
  { name: "bias", size: 1, labels: ["(base)"] }, // sempre a última (o cosseno a ignora)
];

export const VECTOR_DIM = SEGMENTS.reduce((s, seg) => s + seg.size, 0);
export const FEATURE_LABELS: string[] = SEGMENTS.flatMap((s) => s.labels);
export const FEATURE_SEGMENT: string[] = SEGMENTS.flatMap((s) => new Array(s.size).fill(s.name));
/** Partes do vetor que não têm nome legível (não viram "motivo" nem "traço" na tela). */
const HIDDEN_SEGMENTS = new Set(["bias", "timbre", "free"]);
export const isHiddenFeature = (i: number) => HIDDEN_SEGMENTS.has(FEATURE_SEGMENT[i]);
export const SEGMENT_OFFSET: Record<string, number> = (() => {
  const out: Record<string, number> = {};
  let off = 0;
  for (const s of SEGMENTS) {
    out[s.name] = off;
    off += s.size;
  }
  return out;
})();

function rbf(value: number, centers: number[], sigma: number): number[] {
  return centers.map((c) => Math.exp(-((value - c) ** 2) / (2 * sigma * sigma)));
}

// ── Valores escalares (usados também nos controles do perfil) ──────────

/**
 * 1 = bem nichado, 0 = mega popular. Junta os ouvintes da comunidade (Last.fm, ou ListenBrainz na
 * mesma escala) com o rank do Deezer. Cada fonte tem o seu sotaque: a comunidade é mais gringa e
 * indie, e acha nichado o que é enorme no Brasil (ex.: Matuê); o Deezer é forte aqui. Com as duas,
 * o Deezer pesa um pouco mais.
 */
export function nicheScore(card: TrackCard): number | null {
  // 1 mil ouvintes → ~1.0 · 100 mil → 0.5 · 10 milhões → 0.0
  const byListeners = card.listeners != null && card.listeners > 0 ? clamp(1 - (Math.log10(card.listeners) - 3) / 4) : null;
  const byDeezer = card.deezerRank != null && card.deezerRank > 0 ? clamp(1 - card.deezerRank / 1_000_000) : null;
  if (byListeners != null && byDeezer != null) return 0.4 * byListeners + 0.6 * byDeezer;
  return byListeners ?? byDeezer;
}

export function audioValue(card: TrackCard, key: (typeof AUDIO_KEYS)[number]): number | null {
  const a = card.audio?.[key];
  if (typeof a === "number" && Number.isFinite(a)) return clamp(a);
  const ai = card.ai;
  if (!ai) return null;
  switch (key) {
    case "energy":
      return clamp(ai.energy);
    case "valence":
      return clamp(ai.valence);
    case "danceability":
      return clamp(ai.danceability);
    case "acousticness":
      return clamp(ai.acousticness);
    case "instrumentalness":
      return ai.vocal_gender === "none" || ai.language === "instrumental" ? 0.85 : 0.03;
    case "speechiness":
      return ai.vocal_styles.includes("rap") ? 0.3 : 0.05;
  }
}

export function tempoValue(card: TrackCard): number | null {
  const t = card.audio?.tempo ?? card.bpm;
  return typeof t === "number" && t > 30 ? t : null;
}

/** Ano normalizado: 1960 → 0, 2030 → 1. */
export function eraValue(year: number | null | undefined): number | null {
  if (!year || year < 1900) return null;
  return clamp((year - 1960) / 70);
}
export function eraToYear(v: number): number {
  return Math.round(1960 + v * 70);
}

/** Os controles escalares de uma faixa (sem "discovery", que depende do usuário). */
export function trackScalars(card: TrackCard): Scalars {
  const out: Scalars = {};
  const n = nicheScore(card);
  if (n != null) out.niche = n;
  const e = audioValue(card, "energy");
  if (e != null) out.energy = e;
  const era = eraValue(card.releaseYear);
  if (era != null) out.era = era;
  const ins = audioValue(card, "instrumentalness");
  if (ins != null) out.instrumental = ins;
  return out;
}

// ── O vetor ─────────────────────────────────────────────────────────

/**
 * Energia, positividade, dançabilidade e acústica se espalham por 0–1: centradas em 0.
 * Fala e instrumental quase sempre estão perto de 0 (canção comum), então 0 = "canção comum"
 * e só o traço de verdade (rap, faixa instrumental) acende. Centradas em 0,5, elas viravam
 * uma constante em quase toda faixa e o modelo dava a elas pesos sem sentido.
 */
function encodeAudio(key: (typeof AUDIO_KEYS)[number], a: number): number {
  if (key === "speechiness") return clamp((a - 0.08) / 0.35);
  if (key === "instrumentalness") return clamp((a - 0.1) / 0.7);
  return (a - 0.5) * 2;
}

export function buildTrackVector(card: TrackCard): number[] {
  const v: number[] = [];

  // Tags: as da faixa pesam mais que as do artista; a "cena" da IA entra como tag extra.
  const aiScene = card.ai?.scene ? [{ name: card.ai.scene, count: 100 }] : null;
  v.push(
    ...tagsToVocab([
      { tags: card.tags, weight: 1 },
      { tags: card.artistTags, weight: 0.6 },
      { tags: aiScene, weight: 0.8 },
    ]),
  );

  // Áudio (ausente = 0, não influencia).
  for (const k of AUDIO_KEYS) {
    const a = audioValue(card, k);
    v.push(a == null ? 0 : encodeAudio(k, a));
  }

  const tempo = tempoValue(card);
  v.push(...(tempo == null ? [0, 0, 0] : rbf(tempo, TEMPO_CENTERS, 15)));

  const year = card.releaseYear;
  v.push(...(year ? rbf(year, ERA_CENTERS, 4) : new Array(ERA_CENTERS.length).fill(0)));

  const niche = nicheScore(card);
  if (niche == null) v.push(0, 0, 0, 0);
  else v.push(...rbf(niche, POP_CENTERS, 0.17), (niche - 0.5) * 2);

  const ai = card.ai;
  const conf = ai ? clamp(ai.confidence ?? 0.7, 0.2, 1) : 0;
  v.push(...VOCAL_GENDER_KEYS.map((k) => (ai && ai.vocal_gender === k ? conf : 0)));
  v.push(...VOCAL_STYLES.map((k) => (ai?.vocal_styles.includes(k) ? conf : 0)));
  v.push(...PRODUCTIONS.map((k) => (ai?.production.includes(k) ? conf : 0)));
  v.push(...MOODS.map((k) => (ai?.moods.includes(k) ? conf : 0)));
  v.push(...LANGUAGES.map((k) => (ai && ai.language === k ? conf : 0)));
  v.push(...USE_CONTEXTS.map((k) => (ai?.use_contexts?.includes(k) ? conf : 0)));

  const culture = new Array(CULTURAL_CONTEXTS.length).fill(0);
  const viral = new Array(VIRAL_YEARS.length).fill(0);
  for (const c of ai?.cultural_contexts ?? []) {
    const idx = CULTURAL_CONTEXTS.indexOf(c.type);
    if (idx < 0) continue;
    const w = clamp(c.confidence);
    culture[idx] = Math.max(culture[idx], w);
    if (c.type === "tiktok_viral" && c.year) {
      rbf(c.year, VIRAL_YEARS, 0.7).forEach((r, i) => (viral[i] = Math.max(viral[i], r * w)));
    }
  }
  v.push(...culture, ...viral);

  // Ouvido (o som medido na prévia): centrado em 0, então ausente = "som médio", não influencia.
  // O timbre pesa menos: são 10 números abstratos que não podem dominar a semelhança.
  const s = card.sound?.length === SOUND_DIM ? card.sound : null;
  v.push(...SOUND_LABELS.map((_, i) => (s ? (s[i] - 0.5) * 1.6 : 0)));
  v.push(...Array.from({ length: TIMBRE_DIM }, (_, i) => (s ? (s[SOUND_LABELS.length + i] - 0.5) * 1.0 : 0)));

  // Marcas livres (da IA e das tags da comunidade): pegam padrões que nenhuma parte acima previu.
  v.push(...encodeFreeTags(freeTagsOf(card)));

  v.push(1); // bias

  if (v.length !== VECTOR_DIM) throw new Error(`vetor com ${v.length} dims, esperado ${VECTOR_DIM}`);
  return v;
}

// ── Utilidades de vetor ─────────────────────────────────────────────

export function dot(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

/** Cosseno ignorando a dimensão de bias (última). */
export function cosine(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let ab = 0;
  let aa = 0;
  let bb = 0;
  const n = Math.min(a.length, b.length) - 1;
  for (let i = 0; i < n; i++) {
    ab += a[i] * b[i];
    aa += a[i] * a[i];
    bb += b[i] * b[i];
  }
  if (aa === 0 || bb === 0) return 0;
  return ab / Math.sqrt(aa * bb);
}

/** Rótulos legíveis das dimensões mais fortes de um vetor (para nomear clusters). */
export function topLabels(vec: ArrayLike<number>, k = 3, segments = ["tags", "mood", "culture", "production"]): string[] {
  const idx: number[] = [];
  for (let i = 0; i < vec.length; i++) if (segments.includes(FEATURE_SEGMENT[i])) idx.push(i);
  return idx
    .filter((i) => vec[i] > 0.05)
    .sort((a, b) => vec[b] - vec[a])
    .slice(0, k)
    .map((i) => FEATURE_LABELS[i]);
}
