// Medir, frear e aprender os pesos: interleaving, laboratório, combinador, "mais disso" e viagem.
import { describe, expect, it } from "vitest";
import { buildTrackVector, FEATURE_LABELS, FEATURE_SEGMENT, VECTOR_DIM } from "@/lib/features/trackVector";
import { createPrior, update } from "@/lib/model/bayesLogistic";
import { BRAKE_LEVELS, FEATURE_GROUP, priorPrecision } from "@/lib/model/groups";
import { steerVector, traitsFor } from "@/lib/model/steer";
import { auc, chooseBrakes, splitTest } from "@/lib/eval/lab";
import { chooseExperiment, journeyOrder } from "@/lib/pipeline/recommend";
import { isPreviewLength, listenSignal } from "@/lib/pipeline/signals";
import { trainCombiner } from "@/lib/reco/combiner";
import { credit, experimentResult, signTest, teamDraft } from "@/lib/reco/interleave";
import { combine, MANUAL_WEIGHTS, rankCandidates } from "@/lib/reco/rank";
import type { Candidate } from "@/lib/reco/types";
import { defaultSettings } from "@/lib/model/settings";
import { mulberry32 } from "@/lib/util/random";
import { makeCatalog } from "./fixtures";

describe("interleaving (team draft)", () => {
  const a = ["a1", "a2", "a3", "a4", "a5", "a6"];
  const b = ["b1", "a2", "b3", "b4", "b5", "b6"];
  it("alterna os times, não repete e respeita k", () => {
    const d = teamDraft(a, b, 8, (x) => x, mulberry32(3));
    expect(d).toHaveLength(8);
    expect(new Set(d.map((x) => x.item)).size).toBe(8);
    const n0 = d.filter((x) => x.team === 0).length;
    expect(Math.abs(n0 - (8 - n0))).toBeLessThanOrEqual(1);
    // Cada time só traz itens da sua própria lista.
    for (const x of d) expect((x.team === 0 ? a : b).includes(x.item)).toBe(true);
  });
  it("quando um lado acaba, o outro completa", () => {
    const d = teamDraft(["x"], ["y1", "y2", "y3"], 4, (s) => s, mulberry32(1));
    expect(d.map((x) => x.item).sort()).toEqual(["x", "y1", "y2", "y3"]);
  });
  it("crédito e teste do sinal", () => {
    expect(credit(0.6)).toBe(1);
    expect(credit(-0.5)).toBe(-1);
    expect(credit(0.05)).toBe(0);
    expect(signTest(0, 10)).toBeCloseTo(2 / 1024, 6);
    expect(signTest(5, 10)).toBe(1);
  });
  it("veredito: poucos dados, empate e vencedor", () => {
    const win = (armA: number) => ({ arms: ["ia", "modelo"] as [string, string], items: [{ arm: "ia", outcome: armA }, { arm: "modelo", outcome: -armA }] });
    expect(experimentResult("x", [win(1), win(1)])?.verdict).toBe("poucos_dados");
    const lots = Array.from({ length: 12 }, () => win(1));
    const r = experimentResult("x", lots)!;
    expect(r.verdict).toBe("a");
    expect(r.wins).toEqual([12, 0]);
    const mixed = Array.from({ length: 12 }, (_, i) => win(i % 2 ? 1 : -1));
    expect(experimentResult("x", mixed)?.verdict).toBe("empate");
    // Listas sem reação não contam.
    const silent = Array.from({ length: 12 }, () => ({ arms: ["ia", "modelo"] as [string, string], items: [{ arm: "ia", outcome: 0 }] }));
    expect(experimentResult("x", silent)?.verdict).toBe("poucos_dados");
  });
  it("escolhe experimento só com o que está disponível", () => {
    const rng = mulberry32(5);
    expect(chooseExperiment({ ai: false, combiner: false, mode: "style", rng })).toBeNull();
    expect(chooseExperiment({ ai: true, combiner: false, mode: "style", rng })?.name).toBe("ia_vs_modelo");
    expect(chooseExperiment({ ai: false, combiner: true, mode: "track", rng })?.name).toBe("combinador_vs_manual");
    expect(chooseExperiment({ ai: true, combiner: true, mode: "journey", rng })).toBeNull();
    expect(chooseExperiment({ ai: true, combiner: true, mode: "surprise", rng })).toBeNull();
  });
});

describe("laboratório", () => {
  it("AUC: perfeito, sorteio e invertido", () => {
    expect(auc([0.9, 0.8, 0.2, 0.1], [true, true, false, false])).toBe(1);
    expect(auc([0.1, 0.2, 0.8, 0.9], [true, true, false, false])).toBe(0);
    expect(auc([0.5, 0.5, 0.5, 0.5], [true, false, true, false])).toBe(0.5);
    expect(auc([0.5, 0.4], [true, true])).toBeNull();
  });
  it("freio só quando atrapalha nas duas metades", () => {
    const g = (group: string, delta: number, halves: [number, number]) => ({ group: group as "tags", label: group, delta, deltaHalves: halves });
    const b = chooseBrakes([g("tags", 0.05, [0.04, 0.06]), g("mood", 0.012, [0.01, 0.014]), g("era", 0.05, [0.1, -0.01]), g("audio", -0.02, [-0.01, -0.03])]);
    expect(b).toEqual({ tags: BRAKE_LEVELS.forte, mood: BRAKE_LEVELS.leve });
  });
  it("teste = as reações mais recentes, sem repetir faixa", () => {
    const recs = Array.from({ length: 100 }, (_, i) => ({ track_id: `t${i % 90}`, created_at: new Date(2026, 0, 1 + i).toISOString(), outcome: i % 3 ? 0.6 : -0.5 }));
    const { test, cutoff } = splitTest([...recs, { track_id: "z", created_at: new Date(2027, 0, 1).toISOString(), outcome: 0 }]);
    expect(test.length).toBe(30);
    expect(test.every((t) => t.track_id !== "z")).toBe(true); // sem reação não entra
    expect(cutoff).toBe(test[0].created_at);
    expect(new Set(test.map((t) => t.track_id)).size).toBe(test.length);
  });
  it("prior com freio só nas dimensões do grupo", () => {
    const p = priorPrecision({ mood: 25 });
    const moodIdx = FEATURE_GROUP.findIndex((g) => g === "mood");
    const tagIdx = FEATURE_GROUP.findIndex((g) => g === "tags");
    expect(p[moodIdx]).toBe(25);
    expect(p[tagIdx]).toBe(1);
    expect(p[VECTOR_DIM - 1]).toBe(1); // o viés nunca é freado
  });
});

describe("combinador", () => {
  it("começa igual ao manual e aprende qual fator prevê o resultado", () => {
    const empty = trainCombiner([]);
    expect(empty.weights).toEqual(MANUAL_WEIGHTS);
    const rng = mulberry32(11);
    const rows = Array.from({ length: 600 }, () => {
      const model = Math.log(0.05 + 0.9 * rng());
      const source = Math.log(1 + 0.2 * rng() * 5);
      const agree = Math.floor(rng() * 3);
      // O resultado depende só da nota do modelo e de "várias fontes concordam".
      const p = 1 / (1 + Math.exp(-(2.2 * (model + 1) + 0.8 * (agree - 1))));
      return { factors: { model, source, agree, profile: 0, side: 0, target: 0, neg: 0, aiSource: 0 }, outcome: rng() < p ? 0.8 : -0.5 };
    });
    const c = trainCombiner(rows);
    expect(c.n).toBe(600);
    expect(c.weights.model).toBeGreaterThan(1.3);
    expect(c.weights.agree).toBeGreaterThan(0.3);
    expect(Math.abs(c.weights.source)).toBeLessThan(c.weights.model);
  });
  it("fatores do ranking reproduzem a nota manual", () => {
    const cat = makeCatalog(10);
    const cands: Candidate[] = cat.slice(0, 20).map((c) => ({ trackId: c.id, name: c.name, artists: c.artists, card: c, vector: buildTrackVector(c), sources: ["lastfm"], sourceScore: 1, scalars: {} }));
    const prior = createPrior(VECTOR_DIM, 1);
    const ranked = rankCandidates(cands, { posterior: prior, settings: defaultSettings(), clusters: [] });
    for (const c of ranked) {
      expect(c.factors).toBeTruthy();
      expect(c.combinedScore).toBeCloseTo(Math.log(c.finalScore!), 6);
    }
    expect(combine({ ...MANUAL_WEIGHTS, model: 2 }, MANUAL_WEIGHTS)).toBeCloseTo(2 + 5, 6); // modelo (2) + perfil, fonte, lado, alvo e negativo (1 cada)
  });
});

describe("mais disso / menos disso", () => {
  it("vira um vetor de uma característica só e empurra o peso dela", () => {
    const i = FEATURE_SEGMENT.findIndex((s) => s === "mood");
    const key = `f:mood:${FEATURE_LABELS[i]}`;
    const v = steerVector(key)!;
    expect(v.x.filter((x) => x !== 0)).toEqual([1]);
    const before = createPrior(VECTOR_DIM, 1);
    const after = update(before, { x: v.x, signal: 1 });
    expect(after.mean[i]).toBeGreaterThan(0.2);
    expect(update(before, { x: v.x, signal: -1 }).mean[i]).toBeLessThan(-0.2);
    // Só aquela dimensão mexe.
    expect(after.mean.filter((m, j) => j !== i && m !== 0)).toHaveLength(0);
  });
  it("recusa chaves inválidas e marcas livres vazias", () => {
    expect(steerVector("f:bias:(base)")).toBeNull();
    expect(steerVector("f:timbre:timbre 1")).toBeNull();
    expect(steerVector("lixo")).toBeNull();
    expect(steerVector("t:")).toBeNull();
    expect(steerVector("t:letra sobre saudade")?.label).toBe("“letra sobre saudade”");
  });
  it("os motivos clicáveis são características com peso positivo", () => {
    const card = makeCatalog(2)[0];
    const x = buildTrackVector(card);
    const mean = new Array(VECTOR_DIM).fill(0);
    const i = x.findIndex((v, j) => v > 0 && FEATURE_SEGMENT[j] === "mood");
    mean[i] = 2;
    const t = traitsFor(card, x, mean, 3);
    expect(t[0].key).toBe(`f:mood:${FEATURE_LABELS[i]}`);
    expect(steerVector(t[0].key)).not.toBeNull();
  });
});

describe("prévia de 30 s", () => {
  it("prévia inteira vale menos que a faixa inteira", () => {
    expect(isPreviewLength(30000)).toBe(true);
    expect(isPreviewLength(200000)).toBe(false);
    expect(listenSignal(29500, 30000)).toBe("preview_complete");
    expect(listenSignal(190000, 200000)).toBe("complete");
  });
});

describe("viagem", () => {
  it("vai de A até B em ordem, uma faixa por etapa", () => {
    const cat = makeCatalog(25);
    const cands: Candidate[] = cat.map((c) => ({ trackId: c.id, name: c.name, artists: c.artists, card: c, vector: buildTrackVector(c), sources: ["lastfm"], sourceScore: 1, scalars: {}, finalScore: [0, 3].includes(c.style) ? 0.6 : 0.3 }));
    const mean = (style: number) => {
      const vs = cands.filter((c) => c.trackId.startsWith(`s${style}-`)).map((c) => c.vector);
      return vs[0].map((_, i) => vs.reduce((s, v) => s + v[i], 0) / vs.length);
    };
    const path = journeyOrder(cands, mean(3), mean(0), 10, 2); // MPB → indie pop
    expect(path).toHaveLength(10);
    for (let i = 1; i < path.length; i++) expect(path[i].t).toBeGreaterThanOrEqual(path[i - 1].t);
    expect(path[0].c.trackId.startsWith("s3-")).toBe(true);
    expect(path[path.length - 1].c.trackId.startsWith("s0-")).toBe(true);
    const perArtist = new Map<string, number>();
    for (const p of path) perArtist.set(p.c.artists[0], (perArtist.get(p.c.artists[0]) ?? 0) + 1);
    expect(Math.max(...perArtist.values())).toBeLessThanOrEqual(2);
  });
  it("não enche uma etapa com o que você rejeita", () => {
    const cat = makeCatalog(25);
    // Metal (estilo 2) com nota baixa: rejeitado. Ele não pode entrar só por estar "no caminho".
    const cands: Candidate[] = cat
      .filter((c) => [0, 2, 3].includes(c.style))
      .map((c) => ({ trackId: c.id, name: c.name, artists: c.artists, card: c, vector: buildTrackVector(c), sources: ["lastfm"], sourceScore: 1, scalars: {}, finalScore: c.style === 2 ? 0.02 : 0.6 }));
    const mean = (style: number) => {
      const vs = cands.filter((c) => c.trackId.startsWith(`s${style}-`)).map((c) => c.vector);
      return vs[0].map((_, i) => vs.reduce((s, v) => s + v[i], 0) / vs.length);
    };
    const path = journeyOrder(cands, mean(3), mean(2).map((x, i) => (x + mean(0)[i]) / 2), 10, 2);
    expect(path.filter((p) => p.c.trackId.startsWith("s2-"))).toHaveLength(0);
  });
});
