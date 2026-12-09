import { describe, expect, it } from "vitest";
import { listenSignal, SIGNAL_WEIGHTS } from "@/lib/pipeline/signals";
import { calibrate } from "@/lib/reco/calibration";
import { combineAffinity } from "@/lib/spotify/import";
import { rankCandidates } from "@/lib/reco/rank";
import { createPrior } from "@/lib/model/bayesLogistic";
import { defaultSettings, withTargetScalars } from "@/lib/model/settings";
import { buildTrackVector, trackScalars, VECTOR_DIM } from "@/lib/features/trackVector";
import type { Candidate } from "@/lib/reco/types";
import { makeCatalog } from "./fixtures";

describe("sinais de escuta", () => {
  it("classifica quanto foi ouvido", () => {
    expect(listenSignal(200_000, 210_000)).toBe("complete");
    expect(listenSignal(90_000, 200_000)).toBe("partial");
    expect(listenSignal(8_000, 200_000)).toBe("skip");
    expect(listenSignal(25_000, 200_000)).toBe("brief");
    // prévia de 30 s ouvida inteira: sinal bom, mas mais fraco que a faixa inteira
    expect(listenSignal(29_000, 30_000)).toBe("preview_complete");
    expect(SIGNAL_WEIGHTS.preview_complete).toBeLessThan(SIGNAL_WEIGHTS.complete);
  });

  it("pesos têm o sinal certo", () => {
    expect(SIGNAL_WEIGHTS.skip).toBeLessThan(0);
    expect(SIGNAL_WEIGHTS.remove_export).toBeLessThan(0);
    expect(SIGNAL_WEIGHTS.like_later).toBeGreaterThan(SIGNAL_WEIGHTS.complete);
    expect(SIGNAL_WEIGHTS.brief).toBe(0);
  });
});

describe("calibração", () => {
  const buckets = [
    { from: 0, to: 0.4, n: 0, predicted: 0, actual: 0 },
    { from: 0.6, to: 0.8, n: 60, predicted: 0.7, actual: 0.4 },
  ];
  it("puxa previsões otimistas para baixo quando há dados", () => {
    const c = calibrate(0.72, buckets);
    expect(c).toBeLessThan(0.6);
    expect(c).toBeGreaterThan(0.4);
  });
  it("não mexe sem dados suficientes", () => {
    expect(calibrate(0.2, buckets)).toBe(0.2);
  });
});

describe("afinidade da biblioteca", () => {
  it("várias fontes fracas somam uma forte, sem passar de 1", () => {
    const one = combineAffinity([{ source: "saved", weight: 0.4 }]);
    const three = combineAffinity([
      { source: "saved", weight: 0.4 },
      { source: "top_short", weight: 0.6 },
      { source: "recent", weight: 0.5 },
    ]);
    expect(three).toBeGreaterThan(one);
    expect(three).toBeLessThanOrEqual(1);
  });
});

describe("modo 'tipo essa música'", () => {
  it("o alvo explícito puxa faixas parecidas para o topo", () => {
    const catalog = makeCatalog(12, 3);
    const cands: Candidate[] = catalog.map((c) => ({
      trackId: c.id,
      name: c.name,
      artists: c.artists,
      card: c,
      vector: buildTrackVector(c),
      scalars: trackScalars(c),
      sources: ["lastfm_similar"],
      sourceScore: 0.5,
    }));
    expect(cands[0].vector.length).toBe(VECTOR_DIM);
    const target = cands.find((c) => c.trackId.startsWith("s2-"))!; // estilo 2 = metal
    const ranked = rankCandidates(cands, {
      posterior: createPrior(VECTOR_DIM, 1),
      settings: withTargetScalars(defaultSettings(), target.scalars),
      clusters: [],
      targetVector: target.vector,
      targetWeight: 0.8,
    });
    const top = ranked.slice(0, 10);
    expect(top.filter((c) => c.trackId.startsWith("s2-")).length).toBeGreaterThanOrEqual(8);
  });
});
