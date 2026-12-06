// "Música em geral": faixas sintéticas, de todos os gêneros, épocas e climas, usadas como
// contraste quando o catálogo ainda é pequeno (ex.: primeiro usuário, logo depois de importar).
// Sem elas, o modelo só compara faixas DENTRO da sua biblioteca e pode concluir coisas
// absurdas, como "folk afasta você" para quem só ouve folk.
//
// Importante: o fundo imita também os BURACOS dos dados da sua biblioteca (ex.: 30% sem
// áudio, ou nenhuma com descrição da IA). Senão "ter áudio" ou "ter descrição" vira, sozinho,
// sinal de "não é do seu gosto" e o modelo aprende pesos sem sentido.

import { buildTrackVector, nicheScore, tempoValue } from "@/lib/features/trackVector";
import { VOCAB } from "@/lib/features/vocabulary";
import { CULTURAL_CONTEXTS, LANGUAGES, MOODS, PRODUCTIONS, VOCAL_GENDERS, VOCAL_STYLES, type TrackCard } from "@/lib/types";
import { mulberry32, type Rng } from "@/lib/util/random";

const pick = <T>(rng: Rng, xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)];
const some = <T>(rng: Rng, xs: readonly T[], max: number): T[] => {
  const n = Math.floor(rng() * (max + 1));
  return [...new Set(Array.from({ length: n }, () => pick(rng, xs)))];
};

/** Um cartão de faixa plausível e aleatório (gênero, época, popularidade, áudio e descrição). */
export function randomCard(rng: Rng, i: number): TrackCard {
  const main = pick(rng, VOCAB);
  const extra = some(rng, VOCAB, 2);
  const tags = [main, ...extra].map((v, j) => ({ name: v.aliases[0], count: 100 - j * 25 }));
  const energy = rng();
  return {
    id: `bg-${i}`,
    name: `bg ${i}`,
    artists: [`bg artist ${i}`],
    releaseYear: Math.round(1960 + Math.pow(rng(), 0.7) * 65),
    tags,
    artistTags: [{ name: main.aliases[0], count: 100 }],
    listeners: Math.round(Math.exp(Math.log(500) + rng() * (Math.log(5e6) - Math.log(500)))),
    bpm: Math.round(70 + rng() * 100),
    audio: {
      energy,
      valence: rng(),
      danceability: rng(),
      acousticness: Math.max(0, Math.min(1, 1 - energy + (rng() - 0.5) * 0.6)),
      instrumentalness: rng() < 0.2 ? 0.6 + rng() * 0.4 : rng() * 0.2,
      speechiness: rng() < 0.15 ? 0.3 + rng() * 0.4 : rng() * 0.1,
    },
    ai: {
      vocal_gender: pick(rng, VOCAL_GENDERS),
      vocal_styles: some(rng, VOCAL_STYLES, 2),
      production: some(rng, PRODUCTIONS, 2),
      moods: some(rng, MOODS, 2),
      language: pick(rng, LANGUAGES),
      cultural_contexts: rng() < 0.15 ? [{ type: pick(rng, CULTURAL_CONTEXTS), year: 2015 + Math.floor(rng() * 10), confidence: 0.6 }] : [],
      scene: main.aliases[0],
      energy,
      valence: rng(),
      danceability: rng(),
      acousticness: rng(),
      likely_ai_generated: 0,
      confidence: 0.5,
    },
  };
}

/** Que fração das faixas tem cada tipo de dado (0 a 1). */
export type Presence = { tags: number; audio: number; tempo: number; year: number; popularity: number; ai: number };
export const FULL_PRESENCE: Presence = { tags: 1, audio: 1, tempo: 1, year: 1, popularity: 1, ai: 1 };

export function presenceOf(cards: TrackCard[]): Presence {
  if (!cards.length) return FULL_PRESENCE;
  const frac = (f: (c: TrackCard) => boolean) => cards.filter(f).length / cards.length;
  return {
    tags: frac((c) => !!(c.tags?.length || c.artistTags?.length)),
    audio: frac((c) => !!c.audio),
    tempo: frac((c) => tempoValue(c) != null),
    year: frac((c) => !!c.releaseYear),
    popularity: frac((c) => nicheScore(c) != null),
    ai: frac((c) => !!c.ai),
  };
}

let cards: TrackCard[] | null = null;

/**
 * Vetores de fundo, com os mesmos buracos de dados da sua biblioteca.
 * Determinísticos: as mesmas faixas (e os mesmos buracos) a cada chamada.
 */
export function backgroundVectors(n: number, presence: Presence = FULL_PRESENCE): number[][] {
  if (!cards || cards.length < n) {
    const rng = mulberry32(20261206);
    cards = Array.from({ length: Math.max(n, 600) }, (_, i) => randomCard(rng, i));
  }
  const rng = mulberry32(777);
  const keep = (p: number) => rng() < p;
  return cards.slice(0, n).map((c) => {
    const card: TrackCard = { ...c };
    if (!keep(presence.tags)) card.tags = card.artistTags = null;
    if (!keep(presence.audio)) card.audio = null;
    if (!keep(presence.tempo)) card.bpm = null;
    if (!keep(presence.year)) card.releaseYear = null;
    if (!keep(presence.popularity)) card.listeners = null;
    if (!keep(presence.ai)) card.ai = null;
    return buildTrackVector(card);
  });
}
