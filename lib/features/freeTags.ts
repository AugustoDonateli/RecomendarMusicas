// Marcas livres: o que a música É ou pra que SERVE, sem lista fixa ("letra sobre saudade",
// "música de churrasco", "pra faxina", "songs about rain"…). Vêm da IA e das tags da comunidade
// (Last.fm ou ListenBrainz) que não cabem no vocabulário.
//
// Como uma lista aberta vira número? Por "hashing": cada marca (e cada palavra dela) cai em 2
// casas de um bloco fixo do vetor, com sinal + ou −. Marca nova não precisa de lista, de
// migração nem de retreinar nada: o modelo de cada pessoa aprende o peso dela sozinho.
// Grafias diferentes da mesma ideia ("letra sobre saudade" × "saudade") dividem a palavra
// principal, então ficam parecidas mesmo sem serem iguais.

import type { TagCount, TrackCard } from "@/lib/types";
import { matchTag, normalizeTag } from "@/lib/features/vocabulary";
import { clamp } from "@/lib/util/text";

/** Tamanho do bloco das marcas no vetor. */
export const FREE_DIM = 128;
/** Norma do bloco numa faixa com marcas (as outras partes do vetor têm escala parecida). */
const FREE_NORM = 1.6;
const MAX_TAGS = 8;

export type FreeTag = { key: string; label: string; w: number };

// Palavras que não carregam o sentido da marca ("música DE churrasco", "letra SOBRE saudade").
const STOP = new Set(
  "a o as os e de da do das dos du em no na nos nas pra pro para por com sem sobre um uma uns umas que musica musicas cancao cancoes letra letras playlist som sons tipo estilo the of to for and about with in on song songs music track tracks playlist vibe vibes".split(" "),
);

// Tags da comunidade que não dizem nada da música.
const JUNK = new Set(
  "seen live favorite favorites favourite favourites fav favs love loved awesome amazing beautiful best cool good great nice epic perfect classic classics spotify albums i own my music all check out under 2000 listeners owned want to see live beautiful songs".split(" "),
);
const JUNK_PHRASES = ["seen live", "favorit", "favourit", "albums i own", "my ", "check out", "listeners", "i love", "to see", "wish list", "new music", "spotify", "playlist", "remark/"];

/** A chave de uma marca: sem acento, sem palavras vazias ("Letra sobre Saudade" → "saudade"). */
export function freeTagKey(tag: string): string {
  return normalizeTag(tag)
    .split(" ")
    .filter((w) => w && !STOP.has(w))
    .join(" ");
}

/** Deixa a marca apresentável e curta (para guardar e mostrar). */
export function cleanFreeTag(tag: string): string {
  return tag.toLowerCase().replace(/\s+/g, " ").trim().slice(0, 40);
}

/** Uma tag da comunidade serve como marca livre? (não é lixo, nome do artista, ano, nem já está no vocabulário) */
function usableLastfmTag(name: string, artists: string[]): boolean {
  const n = normalizeTag(name);
  if (n.length < 3 || n.length > 40 || /^\d+s?$/.test(n) || /^\d{4}/.test(n)) return false;
  if (JUNK.has(n) || JUNK_PHRASES.some((p) => n.includes(p))) return false;
  if (artists.some((a) => normalizeTag(a) === n)) return false;
  return matchTag(name).length === 0; // o que o vocabulário já entende entra por lá
}

function fromLastfm(tags: TagCount[] | null | undefined, weight: number, artists: string[], add: (label: string, w: number) => void) {
  if (!tags?.length) return;
  const max = Math.max(...tags.map((t) => t.count), 1);
  for (const t of tags.slice(0, 30)) {
    const w = weight * Math.sqrt(Math.max(t.count, 0) / max);
    if (w >= 0.3 && usableLastfmTag(t.name, artists)) add(t.name, w);
  }
}

/** As marcas livres de uma faixa (as da IA pesam pela confiança dela; as da comunidade pela contagem). */
export function freeTagsOf(card: TrackCard): FreeTag[] {
  const byKey = new Map<string, FreeTag>();
  const add = (label: string, w: number) => {
    const key = freeTagKey(label);
    if (!key || w <= 0) return;
    const cur = byKey.get(key);
    if (!cur || cur.w < w) byKey.set(key, { key, label: cleanFreeTag(label), w: clamp(w) });
  };
  const ai = card.ai;
  if (ai?.free_tags?.length) {
    const conf = clamp(ai.confidence ?? 0.7, 0.3, 1);
    for (const t of ai.free_tags) add(t, conf);
  }
  fromLastfm(card.tags, 1, card.artists, add);
  fromLastfm(card.artistTags, 0.6, card.artists, add);
  return [...byKey.values()].sort((a, b) => b.w - a.w).slice(0, MAX_TAGS);
}

// ── Hashing ─────────────────────────────────────────────────────────

function fnv1a(s: string, seed: number): number {
  let h = (0x811c9dc5 ^ seed) >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** As casas (e sinais) de um "pedaço" de marca: 2 casas, sinal ±, peso 1/√2 cada. */
function slotsOf(piece: string): { i: number; s: number }[] {
  return [0x9e37, 0x7f4a].map((seed) => {
    const h = fnv1a(piece, seed);
    return { i: h % FREE_DIM, s: (h >>> 24) & 1 ? 1 : -1 };
  });
}

/** Os pedaços de uma marca: ela inteira e, se tiver várias palavras, cada palavra (com menos peso). */
function piecesOf(key: string): { piece: string; w: number }[] {
  const words = key.split(" ");
  if (words.length === 1) return [{ piece: key, w: 1 }];
  const ww = 0.7 / Math.sqrt(words.length);
  return [{ piece: key, w: 0.7 }, ...words.filter((w) => w.length > 2).map((w) => ({ piece: w, w: ww }))];
}

/** A contribuição crua de uma marca para o bloco (antes da normalização). */
function rawSlots(key: string): { i: number; v: number }[] {
  const out: { i: number; v: number }[] = [];
  for (const { piece, w } of piecesOf(key)) for (const { i, s } of slotsOf(piece)) out.push({ i, v: (s * w) / Math.SQRT2 });
  return out;
}

function encodeWithScale(tags: FreeTag[]): { block: number[]; scale: number } {
  const block = new Array(FREE_DIM).fill(0);
  for (const t of tags) for (const { i, v } of rawSlots(t.key)) block[i] += v * t.w;
  const norm = Math.sqrt(block.reduce((s, x) => s + x * x, 0));
  if (norm === 0) return { block, scale: 0 };
  // Faixa com poucas marcas fracas não ganha norma cheia: a força média das marcas manda.
  const strength = Math.sqrt(tags.reduce((s, t) => s + t.w, 0) / Math.max(tags.length, 1));
  const scale = (FREE_NORM * strength) / norm;
  return { block: block.map((x) => x * scale), scale };
}

/** O bloco do vetor para as marcas de uma faixa. */
export function encodeFreeTags(tags: FreeTag[]): number[] {
  return encodeWithScale(tags).block;
}

/** O peso que um modelo dá a uma marca (positivo = puxa pra cima). `offset` = início do bloco no vetor. */
export function freeTagScore(mean: ArrayLike<number>, offset: number, key: string): number {
  let s = 0;
  for (const { i, v } of rawSlots(key)) s += v * mean[offset + i];
  return s;
}

/** Quanto cada marca da faixa somou na nota do modelo (para explicar o "porquê"). */
export function freeTagContributions(card: TrackCard, mean: ArrayLike<number>, offset: number): { key: string; label: string; v: number }[] {
  const tags = freeTagsOf(card);
  const { scale } = encodeWithScale(tags);
  if (!scale) return [];
  return tags.map((t) => ({ key: t.key, label: t.label, v: t.w * scale * freeTagScore(mean, offset, t.key) }));
}

/**
 * As marcas que mais pesam num gosto, medidas na biblioteca da pessoa: peso = quanto a marca soma,
 * em média, nas faixas que a têm; share = em quanto da biblioteca (ponderada) ela aparece.
 */
export function freeTagWeights(items: { card: TrackCard; weight: number }[], mean: ArrayLike<number>, offset: number, k = 6) {
  const total = items.reduce((s, it) => s + Math.max(it.weight, 0), 0) || 1;
  const agg = new Map<string, { label: string; w: number; sum: number }>();
  for (const it of items) {
    const w = Math.max(it.weight, 0);
    if (!w) continue;
    for (const t of freeTagContributions(it.card, mean, offset)) {
      const cur = agg.get(t.key) ?? { label: t.label, w: 0, sum: 0 };
      cur.w += w;
      cur.sum += t.v * w;
      agg.set(t.key, cur);
    }
  }
  const rows = [...agg.values()].map((a) => ({ label: `“${a.label}”`, weight: a.sum / (a.w || 1), share: a.w / total }));
  return {
    positive: rows.filter((r) => r.weight > 0 && r.share >= 0.05).sort((a, b) => b.weight * b.share - a.weight * a.share).slice(0, k),
    // "Contra" só vale para marca de uma minoria das suas faixas: o que está em 1/4 ou mais da sua
    // biblioteca não é algo que você rejeita (peso negativo aí é só sobra de outra parte do vetor
    // que já diz a mesma coisa, como a tag "indie folk" ao lado de "indie folk de fim de tarde").
    negative: rows.filter((r) => r.weight < 0 && r.share >= 0.02 && r.share < 0.25).sort((a, b) => a.weight - b.weight).slice(0, k),
  };
}

/**
 * Soma um empurrão ao peso de uma marca num modelo (usado pelas "regras claras" de uma
 * playlist: "letra sobre saudade em 60% das faixas" vira peso direto, como um curador faria).
 */
export function boostFreeTag(mean: number[], offset: number, key: string, amount: number): void {
  const slots = rawSlots(key);
  const energy = slots.reduce((s, { v }) => s + v * v, 0) || 1;
  for (const { i, v } of slots) mean[offset + i] += (amount * v) / energy;
}

/** Fração das faixas que têm cada marca (com força mínima). */
export function freeTagShares(sets: FreeTag[][], minW = 0.3): Map<string, { label: string; share: number }> {
  const count = new Map<string, { label: string; n: number }>();
  for (const tags of sets)
    for (const t of tags) {
      if (t.w < minW) continue;
      const cur = count.get(t.key) ?? { label: t.label, n: 0 };
      cur.n++;
      count.set(t.key, cur);
    }
  const n = Math.max(sets.length, 1);
  return new Map([...count].map(([k, { label, n: c }]) => [k, { label, share: c / n }]));
}
