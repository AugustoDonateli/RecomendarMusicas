// Prova de precisão offline: esconde 20% das faixas de uma playlist, treina com o
// resto e mede em que posição as escondidas aparecem no ranking (hit-rate@k e nDCG@k).

import { createPrior, fit, predictProb, type Observation } from "@/lib/model/bayesLogistic";
import { mulberry32, shuffle } from "@/lib/util/random";

export type HoldoutResult = { hitRate: number; ndcg: number; hidden: number; k: number; candidates: number };

export function holdoutEval(
  catalog: { id: string; x: number[] }[],
  positiveIds: string[],
  opts: { k?: number; holdoutFraction?: number; seed?: number; negativesPerPositive?: number } = {},
): HoldoutResult {
  const k = opts.k ?? 20;
  const rng = mulberry32(opts.seed ?? 42);
  const byId = new Map(catalog.map((c) => [c.id, c]));
  const positives = shuffle(positiveIds.filter((id) => byId.has(id)), rng);
  const nHidden = Math.max(1, Math.round(positives.length * (opts.holdoutFraction ?? 0.2)));
  const hidden = new Set(positives.slice(0, nHidden));
  const train = positives.slice(nHidden);
  const posSet = new Set(positives);

  // Negativos fracos: faixas aleatórias do catálogo que não estão na playlist.
  const others = shuffle(catalog.filter((c) => !posSet.has(c.id)), rng);
  const negatives = others.slice(0, train.length * (opts.negativesPerPositive ?? 2));

  const dim = catalog[0]?.x.length ?? 0;
  const data: Observation[] = [
    ...train.map((id) => ({ x: byId.get(id)!.x, signal: 1 })),
    ...negatives.map((n) => ({ x: n.x, signal: -0.3 })),
  ];
  const post = fit(createPrior(dim, 1), data, 40);

  const trainSet = new Set(train);
  const ranked = catalog
    .filter((c) => !trainSet.has(c.id))
    .map((c) => ({ id: c.id, s: predictProb(post, c.x) }))
    .sort((a, b) => b.s - a.s);

  const top = ranked.slice(0, k);
  const hits = top.filter((r) => hidden.has(r.id)).length;
  let dcg = 0;
  top.forEach((r, i) => {
    if (hidden.has(r.id)) dcg += 1 / Math.log2(i + 2);
  });
  let idcg = 0;
  for (let i = 0; i < Math.min(k, hidden.size); i++) idcg += 1 / Math.log2(i + 2);

  return { hitRate: hits / Math.min(k, hidden.size), ndcg: idcg ? dcg / idcg : 0, hidden: hidden.size, k, candidates: ranked.length };
}
