// Os vários "eus" musicais: agrupa as faixas que você curte em clusters (k-means por cosseno).

import { cosine, topLabels } from "@/lib/features/trackVector";
import { mulberry32, type Rng } from "@/lib/util/random";

export type Cluster = {
  id: string;
  centroid: number[];
  size: number;
  weight: number; // soma das afinidades
  label: string; // nome automático (a IA pode dar um nome melhor depois)
  name?: string; // nome dado pela IA no dossiê
  memberIds: string[]; // faixas mais centrais (amostra)
};

type Point = { id: string; x: number[]; w: number };

function normalize(x: number[]): number[] {
  const n = Math.sqrt(x.slice(0, -1).reduce((s, v) => s + v * v, 0)) || 1;
  return x.map((v, i) => (i === x.length - 1 ? v : v / n));
}

function weightedMean(points: Point[], dim: number): number[] {
  const c = new Array(dim).fill(0);
  let ws = 0;
  for (const p of points) {
    for (let i = 0; i < dim; i++) c[i] += p.x[i] * p.w;
    ws += p.w;
  }
  return c.map((v) => v / (ws || 1));
}

function kmeans(points: Point[], k: number, rng: Rng, iterations = 30) {
  const dim = points[0].x.length;
  const normed = points.map((p) => ({ ...p, n: normalize(p.x) }));
  // k-means++
  const centroids: number[][] = [normed[Math.floor(rng() * normed.length)].n];
  while (centroids.length < k) {
    const d = normed.map((p) => Math.max(0, 1 - Math.max(...centroids.map((c) => cosine(p.n, c)))) ** 2 * p.w);
    const total = d.reduce((a, b) => a + b, 0);
    if (total === 0) break;
    let r = rng() * total;
    let idx = 0;
    while (r > d[idx] && idx < d.length - 1) r -= d[idx++];
    centroids.push(normed[idx].n);
  }
  let assign = new Array(normed.length).fill(0);
  for (let it = 0; it < iterations; it++) {
    const next = normed.map((p) => {
      let best = 0;
      let bestSim = -Infinity;
      centroids.forEach((c, ci) => {
        const s = cosine(p.n, c);
        if (s > bestSim) {
          bestSim = s;
          best = ci;
        }
      });
      return best;
    });
    const changed = next.some((a, i) => a !== assign[i]);
    assign = next;
    for (let ci = 0; ci < centroids.length; ci++) {
      const members = normed.filter((_, i) => assign[i] === ci);
      if (members.length) centroids[ci] = normalize(weightedMean(members.map((m) => ({ ...m, x: m.n })), dim));
    }
    if (!changed && it > 0) break;
  }
  return { centroids, assign, normed };
}

/** Coesão média (similaridade ao próprio centróide) menos a similaridade ao segundo melhor. */
function separation(normed: { n: number[] }[], centroids: number[][], assign: number[]): number {
  if (centroids.length < 2) return 0;
  let s = 0;
  normed.forEach((p, i) => {
    const sims = centroids.map((c) => cosine(p.n, c));
    const own = sims[assign[i]];
    const other = Math.max(...sims.filter((_, ci) => ci !== assign[i]));
    s += own - other;
  });
  return s / normed.length;
}

/** Descobre de 1 a `maxK` clusters, escolhendo o k com melhor separação. */
export function findClusters(points: Point[], maxK = 6, seed = 7): Cluster[] {
  if (points.length === 0) return [];
  const rng = mulberry32(seed);
  const dim = points[0].x.length;
  let best: ReturnType<typeof kmeans> | null = null;
  let bestScore = -Infinity;
  const upper = Math.min(maxK, Math.max(1, Math.floor(points.length / 8)));
  for (let k = 1; k <= upper; k++) {
    const res = kmeans(points, k, rng);
    // Pequena penalidade por k para não fragmentar demais.
    const score = k === 1 ? 0.12 : separation(res.normed, res.centroids, res.assign) - 0.02 * k;
    if (score > bestScore) {
      bestScore = score;
      best = res;
    }
  }
  if (!best) return [];
  const res = best;
  return res.centroids
    .map((centroid, ci) => {
      const members = points
        .map((p, i) => ({ p, i }))
        .filter(({ i }) => res.assign[i] === ci)
        .map(({ p, i }) => ({ p, sim: cosine(res.normed[i].n, centroid) }))
        .sort((a, b) => b.sim - a.sim);
      const raw = weightedMean(members.map((m) => m.p), dim);
      return {
        id: `c${ci}`,
        centroid: raw,
        size: members.length,
        weight: members.reduce((s, m) => s + m.p.w, 0),
        label: topLabels(raw, 3).join(" · ") || "variado",
        memberIds: members.slice(0, 12).map((m) => m.p.id),
      };
    })
    .filter((c) => c.size > 0)
    .sort((a, b) => b.weight - a.weight)
    .map((c, i) => ({ ...c, id: `c${i}` }));
}

export function nearestCluster(x: number[], clusters: Cluster[]): { id: string | null; sim: number } {
  let id: string | null = null;
  let sim = -Infinity;
  for (const c of clusters) {
    const s = cosine(x, c.centroid);
    if (s > sim) {
      sim = s;
      id = c.id;
    }
  }
  return { id, sim: Number.isFinite(sim) ? sim : 0 };
}
