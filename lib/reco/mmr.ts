// Diversidade: Maximal Marginal Relevance. Evita 20 músicas quase iguais
// e respeita o limite de músicas por artista.

import { cosine } from "@/lib/features/trackVector";
import type { Candidate } from "@/lib/reco/types";
import { normalizeArtist } from "@/lib/util/text";

export function mmrSelect(cands: Candidate[], k: number, opts: { lambda?: number; maxPerArtist?: number; score?: (c: Candidate) => number } = {}): Candidate[] {
  const lambda = opts.lambda ?? 0.75;
  const maxPerArtist = opts.maxPerArtist ?? 2;
  const pool = cands.slice();
  const selected: Candidate[] = [];
  const perArtist = new Map<string, number>();
  const rawScore = opts.score ?? ((c: Candidate) => c.finalScore ?? 0);
  const scores = new Map(pool.map((c) => [c, rawScore(c)]));
  const maxScore = Math.max(...scores.values(), 1e-9);

  while (selected.length < k && pool.length > 0) {
    let bestIdx = -1;
    let bestVal = -Infinity;
    for (let i = 0; i < pool.length; i++) {
      const c = pool[i];
      const artist = normalizeArtist(c.artists[0] ?? "");
      if ((perArtist.get(artist) ?? 0) >= maxPerArtist) continue;
      const rel = (scores.get(c) ?? 0) / maxScore;
      const red = selected.length ? Math.max(...selected.map((s) => cosine(s.vector, c.vector))) : 0;
      const val = lambda * rel - (1 - lambda) * red;
      if (val > bestVal) {
        bestVal = val;
        bestIdx = i;
      }
    }
    if (bestIdx < 0) break;
    const [chosen] = pool.splice(bestIdx, 1);
    const artist = normalizeArtist(chosen.artists[0] ?? "");
    perArtist.set(artist, (perArtist.get(artist) ?? 0) + 1);
    selected.push(chosen);
  }
  return selected;
}
