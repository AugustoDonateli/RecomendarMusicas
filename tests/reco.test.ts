import { describe, expect, it } from "vitest";
import { buildTrackVector, trackScalars, VECTOR_DIM } from "@/lib/features/trackVector";
import { createPrior, fit } from "@/lib/model/bayesLogistic";
import { findClusters } from "@/lib/model/clusters";
import { defaultSettings, setScalar } from "@/lib/model/settings";
import { filterCandidates } from "@/lib/reco/filter";
import { mmrSelect } from "@/lib/reco/mmr";
import { rankCandidates } from "@/lib/reco/rank";
import type { Candidate } from "@/lib/reco/types";
import { holdoutEval } from "@/lib/eval/holdout";
import { trackKey } from "@/lib/util/text";
import { makeCatalog } from "./fixtures";

const cat = makeCatalog(50);
const toCand = (c: (typeof cat)[number]): Candidate => ({
  trackId: c.id,
  name: c.name,
  artists: c.artists,
  card: c,
  vector: buildTrackVector(c),
  scalars: trackScalars(c),
  sources: ["test"],
  sourceScore: 0.5,
});
const cands = cat.map(toCand);

describe("clusters (os vários 'eus')", () => {
  it("separa um gosto com dois estilos bem diferentes em 2+ clusters", () => {
    const pts = cat.filter((c) => c.style === 0 || c.style === 2).map((c) => ({ id: c.id, x: buildTrackVector(c), w: 1 }));
    const clusters = findClusters(pts);
    expect(clusters.length).toBeGreaterThanOrEqual(2);
    expect(clusters[0].label.length).toBeGreaterThan(0);
  });
});

describe("filtros", () => {
  it("remove o que você já ouviu (por id, nome ou ISRC), excluídos e IA", () => {
    const known = cands[0];
    const aiTrack = { ...cands[1], card: { ...cands[1].card, ai: { ...cands[1].card.ai!, likely_ai_generated: 0.9 } } };
    const { kept, stats } = filterCandidates([known, aiTrack, cands[2], { ...cands[3], trackId: "other-id" }, cands[3]], {
      knownTrackIds: new Set([known.trackId]),
      knownKeys: new Set(),
      knownIsrcs: new Set(),
      excludedArtists: [cands[2].artists[0]],
      excludedTags: [],
      languages: [],
      aiFilter: true,
    });
    expect(stats.known).toBe(1);
    expect(stats.ai).toBe(1);
    expect(stats.excludedArtist).toBe(1);
    expect(stats.duplicate).toBe(1); // mesmo artista+título com outro id
    expect(kept).toHaveLength(1);
  });

  it("casa título com variações (remaster, feat.)", () => {
    expect(trackKey("The Weeknd", "Blinding Lights - 2020 Remaster")).toBe(trackKey("Weeknd", "Blinding Lights"));
  });
});

describe("ranking", () => {
  const likes = (c: (typeof cat)[number]) => c.style === 0;
  const post = fit(createPrior(VECTOR_DIM), cat.filter((_, i) => i % 3 === 0).map((c) => ({ x: buildTrackVector(c), signal: likes(c) ? 1 : -0.4 })));
  const clusters = findClusters(cat.filter(likes).map((c) => ({ id: c.id, x: buildTrackVector(c), w: 1 })));

  it("coloca o estilo que você curte no topo", () => {
    const ranked = rankCandidates(cands, { posterior: post, settings: defaultSettings(), clusters });
    const top20 = ranked.slice(0, 20);
    expect(top20.filter((c) => (c.card as { style?: number }).style === 0).length).toBeGreaterThanOrEqual(18);
  });

  it("o controle de nicho muda o que sobe", () => {
    const niche = setScalar(defaultSettings(), "niche", { value: 1, mode: "locked" });
    const pop = setScalar(defaultSettings(), "niche", { value: 0, mode: "locked" });
    const topNiche = rankCandidates(cands, { posterior: post, settings: niche, clusters }).slice(0, 10);
    const topPop = rankCandidates(cands, { posterior: post, settings: pop, clusters }).slice(0, 10);
    const avgNiche = (l: Candidate[]) => l.reduce((s, c) => s + (c.scalars.niche ?? 0), 0) / l.length;
    expect(avgNiche(topNiche)).toBeGreaterThan(avgNiche(topPop) + 0.4);
  });

  it("MMR respeita o limite por artista", () => {
    const ranked = rankCandidates(cands, { posterior: post, settings: defaultSettings(), clusters });
    const picked = mmrSelect(ranked, 20, { maxPerArtist: 1 });
    const artists = picked.map((c) => c.artists[0]);
    expect(new Set(artists).size).toBe(artists.length);
  });
});

describe("prova de precisão (holdout)", () => {
  it("reencontra faixas escondidas de uma playlist bem acima do acaso", () => {
    const catalog = cat.map((c) => ({ id: c.id, x: buildTrackVector(c) }));
    const playlist = cat.filter((c) => c.style === 0 && (c.listeners ?? 0) < 100_000).map((c) => c.id);
    const res = holdoutEval(catalog, playlist, { k: 20 });
    const chance = res.hidden / res.candidates; // ~ acaso
    expect(res.hitRate).toBeGreaterThan(0.5);
    expect(res.hitRate).toBeGreaterThan(chance * 5);
  });
});
