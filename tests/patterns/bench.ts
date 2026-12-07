// Placar de padrões: para cada tipo de playlist, o motor vê 20 faixas e precisa achar as
// 10 escondidas no meio de 60 distratoras (30 do MESMO gênero, mas fora do padrão).

import { buildTrackVector, trackScalars } from "@/lib/features/trackVector";
import { freeTagsOf } from "@/lib/features/freeTags";
import { backgroundVectors, lookalikeVectors, presenceOf } from "@/lib/model/background";
import { createPrior, fit, type Posterior } from "@/lib/model/bayesLogistic";
import { buildFocusProfile } from "@/lib/model/profile";
import { defaultSettings, withTargetScalars } from "@/lib/model/settings";
import { rankCandidates, type RankContext } from "@/lib/reco/rank";
import type { Candidate } from "@/lib/reco/types";
import type { Scalars } from "@/lib/types";
import { mulberry32 } from "@/lib/util/random";
import { makeCase, makeLibrary, makeWorld, PATTERNS, type PatternCase, type WorldTrack } from "./world";

export type Method = (input: { c: PatternCase; library: WorldTrack[]; global: Posterior; vec: (t: WorldTrack) => number[] }) => Partial<RankContext>;

const vecCache = new WeakMap<WorldTrack, number[]>();
const vec = (t: WorldTrack) => {
  let v = vecCache.get(t);
  if (!v) vecCache.set(t, (v = buildTrackVector(t.card)));
  return v;
};

export function averageScalars(ts: WorldTrack[]): Scalars {
  const sums: Record<string, [number, number]> = {};
  for (const t of ts)
    for (const [k, v] of Object.entries(trackScalars(t.card))) {
      if (typeof v !== "number") continue;
      const cur = sums[k] ?? [0, 0];
      sums[k] = [cur[0] + v, cur[1] + 1];
    }
  return Object.fromEntries(Object.entries(sums).map(([k, [s, n]]) => [k, s / n]));
}

export const centroid = (vs: number[][]) => vs[0].map((_, i) => vs.reduce((s, v) => s + v[i], 0) / vs.length);

/** Como o site fazia até agora: modelo geral do usuário × proximidade da "média" da playlist. */
export const baseline: Method = ({ c }) => ({ targetVector: centroid(c.visible.map(vec)), targetWeight: 0.6 });

/**
 * Agora (igual ao site): um modelo só da playlist, contra o resto da biblioteca, música em geral,
 * "parecidas no gênero" e as próprias candidatas, com reforço das regras claras.
 */
export const focusMethod =
  (weight = 0.9, targetWeight = 0.1): Method =>
  ({ c, library }) => {
    const members = c.visible.map(vec);
    const memberIds = new Set(c.visible.map((t) => t.id));
    const rest = library.filter((t) => !memberIds.has(t.id)).map(vec);
    const presence = presenceOf(c.visible.map((t) => t.card));
    const background = backgroundVectors(300, presence);
    const lookalikes = lookalikeVectors(c.visible.map((t) => t.card), 300, presence);
    const pool = [...c.hidden, ...c.hard, ...c.random];
    const unlabeled = pool.map(vec);
    const freeTags = { members: c.visible.map((t) => freeTagsOf(t.card)), contrast: pool.map((t) => freeTagsOf(t.card)) };
    const profile = buildFocusProfile({ members, rest, background, lookalikes, unlabeled, freeTags });
    return { focus: { posterior: profile.posterior, weight }, targetVector: centroid(members), targetWeight };
  };

const toCand = (t: WorldTrack): Candidate => ({ trackId: t.id, name: t.id, artists: t.card.artists, card: t.card, vector: vec(t), scalars: trackScalars(t.card), sources: ["test"], sourceScore: 0.5 });

export type PatternScore = { id: string; label: string; precision: number; chance: number };

export function runBench(method: Method, seeds = [11, 22, 33, 44, 55]): PatternScore[] {
  const scores = new Map<string, number[]>();
  let chance = 0;
  for (const seed of seeds) {
    const world = makeWorld(seed);
    const rng = mulberry32(seed + 1);
    for (const pattern of PATTERNS) {
      const c = makeCase(world, pattern, seed * 7 + pattern.id.length);
      if (!c) continue;
      // A playlist faz parte da biblioteca da pessoa (o gosto geral dela é folk + MPB).
      const library = [...makeLibrary(world, seed + 2).filter((t) => !c.hidden.includes(t) && !c.hard.includes(t) && !c.random.includes(t)), ...c.visible];
      const libCards = library.map((t) => t.card);
      const obs = [
        ...library.map((t) => ({ x: vec(t), signal: 0.3 + 0.7 * (0.3 + rng() * 0.7) })),
        ...backgroundVectors(Math.max(200, Math.round(library.length * 1.2)), presenceOf(libCards)).map((x) => ({ x, signal: -0.2 })),
      ];
      const global = fit(createPrior(obs[0].x.length, 1), obs, 30);
      const settings = withTargetScalars(defaultSettings(), averageScalars(c.visible));
      const pool = [...c.hidden, ...c.hard, ...c.random];
      const ctx: RankContext = { posterior: global, settings, clusters: [], ...method({ c, library, global, vec }) };
      const ranked = rankCandidates(pool.map(toCand), ctx);
      const hiddenIds = new Set(c.hidden.map((t) => t.id));
      const hits = ranked.slice(0, c.hidden.length).filter((x) => hiddenIds.has(x.trackId)).length;
      scores.set(pattern.id, [...(scores.get(pattern.id) ?? []), hits / c.hidden.length]);
      chance = c.hidden.length / pool.length;
    }
  }
  return PATTERNS.filter((p) => scores.has(p.id)).map((p) => ({ id: p.id, label: p.label, precision: scores.get(p.id)!.reduce((a, b) => a + b, 0) / scores.get(p.id)!.length, chance }));
}

export function formatScores(rows: { label: string; cols: number[] }[], heads: string[]): string {
  const pct = (x: number) => `${Math.round(x * 100)}%`.padStart(5);
  const w = Math.max(...rows.map((r) => r.label.length));
  return [`${"padrão".padEnd(w)} | ${heads.map((h) => h.padStart(7)).join(" | ")}`, ...rows.map((r) => `${r.label.padEnd(w)} | ${r.cols.map((c) => pct(c).padStart(7)).join(" | ")}`)].join("\n");
}
