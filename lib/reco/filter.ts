// Filtros duros: nada de música que você já ouviu, artistas excluídos, IA, etc.

import type { Candidate } from "@/lib/reco/types";
import { normalizeArtist, trackKey } from "@/lib/util/text";
import { matchTag } from "@/lib/features/vocabulary";

export type FilterContext = {
  knownTrackIds: Set<string>;
  knownKeys: Set<string>; // trackKey(artista, título) do histórico
  knownIsrcs: Set<string>;
  excludedArtists: string[];
  excludedTags: string[]; // ids do vocabulário ou tags livres
  languages: string[]; // vazio = todos
  aiFilter: boolean;
};

export type FilterStats = Record<string, number>;

export function filterCandidates(cands: Candidate[], ctx: FilterContext): { kept: Candidate[]; stats: FilterStats } {
  const stats: FilterStats = { known: 0, excludedArtist: 0, excludedTag: 0, language: 0, ai: 0, duplicate: 0 };
  const excludedArtists = new Set(ctx.excludedArtists.map(normalizeArtist));
  const excludedTagIdx = new Set(ctx.excludedTags.flatMap((t) => matchTag(t)));
  const seenIds = new Set<string>();
  const seenIsrc = new Set<string>();
  const seenKeys = new Set<string>();
  const kept: Candidate[] = [];

  for (const c of cands) {
    const key = trackKey(c.artists[0] ?? "", c.name);
    if (ctx.knownTrackIds.has(c.trackId) || ctx.knownKeys.has(key) || (c.isrc && ctx.knownIsrcs.has(c.isrc))) {
      stats.known++;
      continue;
    }
    if (seenIds.has(c.trackId) || seenKeys.has(key) || (c.isrc && seenIsrc.has(c.isrc))) {
      stats.duplicate++;
      continue;
    }
    if (c.artists.some((a) => excludedArtists.has(normalizeArtist(a)))) {
      stats.excludedArtist++;
      continue;
    }
    if (excludedTagIdx.size > 0) {
      const tags = [...(c.card.tags ?? []), ...(c.card.artistTags ?? [])].slice(0, 15);
      if (tags.some((t) => matchTag(t.name).some((i) => excludedTagIdx.has(i)))) {
        stats.excludedTag++;
        continue;
      }
    }
    const lang = c.card.ai?.language;
    if (ctx.languages.length > 0 && lang && lang !== "instrumental" && !ctx.languages.includes(lang)) {
      stats.language++;
      continue;
    }
    if (ctx.aiFilter && (c.card.ai?.likely_ai_generated ?? 0) >= 0.6) {
      stats.ai++;
      continue;
    }
    seenIds.add(c.trackId);
    seenKeys.add(key);
    if (c.isrc) seenIsrc.add(c.isrc);
    kept.push(c);
  }
  return { kept, stats };
}
