import { describe, expect, it } from "vitest";
import { buildTrackVector, VECTOR_DIM } from "@/lib/features/trackVector";
import { createPrior, fit, predictProb, sampleWeights, scoreWith, update, uncertainty } from "@/lib/model/bayesLogistic";
import { mulberry32 } from "@/lib/util/random";
import { makeCatalog } from "./fixtures";

describe("modelo bayesiano do usuário", () => {
  const cat = makeCatalog(40).map((c) => ({ ...c, x: buildTrackVector(c) }));
  const likes = (c: (typeof cat)[number]) => c.style === 0 && (c.listeners ?? 0) < 100_000; // indie triste nichado

  it("aprende o gosto a partir de sinais e generaliza para faixas novas", () => {
    const train = cat.filter((_, i) => i % 2 === 0);
    const test = cat.filter((_, i) => i % 2 === 1);
    const post = fit(createPrior(VECTOR_DIM), train.map((c) => ({ x: c.x, signal: likes(c) ? 1 : -0.5 })));
    const liked = test.filter(likes).map((c) => predictProb(post, c.x));
    const other = test.filter((c) => !likes(c)).map((c) => predictProb(post, c.x));
    const avg = (a: number[]) => a.reduce((s, v) => s + v, 0) / a.length;
    // Com só ~10 positivos o modelo ainda é cauteloso, mas já separa bem.
    expect(avg(liked)).toBeGreaterThan(0.55);
    expect(avg(other)).toBeLessThan(0.25);
    expect(avg(liked) - avg(other)).toBeGreaterThan(0.35);
  });

  it("fica mais confiante (menos incerto) conforme recebe sinais", () => {
    let post = createPrior(VECTOR_DIM);
    const x = cat[0].x;
    const before = uncertainty(post, x);
    for (const c of cat.slice(0, 120)) post = update(post, { x: c.x, signal: likes(c) ? 1 : -0.5 });
    expect(uncertainty(post, x)).toBeLessThan(before * 0.75);
  });

  it("Thompson sampling explora menos quando o modelo já sabe", () => {
    const rng = mulberry32(3);
    const x = cat[0].x;
    const spread = (p: ReturnType<typeof createPrior>) => {
      const s = Array.from({ length: 200 }, () => scoreWith(sampleWeights(p, rng), x));
      const m = s.reduce((a, b) => a + b, 0) / s.length;
      return Math.sqrt(s.reduce((a, b) => a + (b - m) ** 2, 0) / s.length);
    };
    const prior = createPrior(VECTOR_DIM);
    const trained = fit(prior, cat.map((c) => ({ x: c.x, signal: likes(c) ? 1 : -0.5 })));
    expect(spread(trained)).toBeLessThan(spread(prior));
  });

  it("um pulo derruba a nota de faixas parecidas", () => {
    let post = fit(createPrior(VECTOR_DIM), cat.filter((c) => c.style === 1).slice(0, 10).map((c) => ({ x: c.x, signal: 1 })));
    const sibling = cat.filter((c) => c.style === 1)[20];
    const before = predictProb(post, sibling.x);
    for (const c of cat.filter((c) => c.style === 1).slice(10, 16)) post = update(post, { x: c.x, signal: -0.5 });
    expect(predictProb(post, sibling.x)).toBeLessThan(before);
  });
});

describe("contraste com música em geral", () => {
  it("com o catálogo vazio, quem só ouve folk acústico aprende peso POSITIVO para folk e acústico", async () => {
    const { backgroundVectors, presenceOf } = await import("@/lib/model/background");
    const { buildTrackVector, FEATURE_LABELS } = await import("@/lib/features/trackVector");
    const { createPrior, fit } = await import("@/lib/model/bayesLogistic");
    const { mulberry32 } = await import("@/lib/util/random");
    const rng = mulberry32(3);
    const r = (a: number, b: number) => a + rng() * (b - a);
    // Biblioteca realista: folk acústico, calmo, com áudio em 80% das faixas e sem descrição da IA.
    const cards = Array.from({ length: 80 }, (_, i) => ({
      id: `f${i}`,
      name: `f${i}`,
      artists: [`a${i % 10}`],
      releaseYear: 2010 + (i % 10),
      tags: [{ name: "indie folk", count: 100 }, { name: "acoustic", count: 80 }],
      listeners: Math.round(r(20_000, 200_000)),
      bpm: i % 5 === 0 ? null : Math.round(r(80, 110)),
      audio: i % 5 === 0 ? null : { energy: r(0.15, 0.45), valence: r(0.2, 0.5), danceability: r(0.3, 0.5), acousticness: r(0.7, 0.95), instrumentalness: r(0, 0.1), speechiness: r(0.03, 0.06) },
    }));
    const lib = cards.map((c) => ({ x: buildTrackVector(c), signal: 0.3 + 0.7 * r(0.3, 1) }));
    const presence = presenceOf(cards);
    expect(presence.ai).toBe(0);
    expect(presence.audio).toBeCloseTo(0.8, 5);

    const at = (label: string) => {
      const i = FEATURE_LABELS.indexOf(label);
      expect(i, label).toBeGreaterThan(-1);
      return i;
    };
    const prior = createPrior(lib[0].x.length, 1);
    const sozinho = fit(prior, lib, 30);
    const comFundo = fit(prior, [...lib, ...backgroundVectors(200, presence).map((x) => ({ x, signal: -0.2 }))], 30);

    expect(comFundo.mean[at("indie folk")]).toBeGreaterThan(0.3);
    expect(comFundo.mean[at("indie folk")]).toBeGreaterThan(sozinho.mean[at("indie folk")]);
    expect(comFundo.mean[at("som acústico")]).toBeGreaterThan(0);
    // Sem artefatos: fala/rap e instrumental (baixos na biblioteca) não viram "gosto".
    expect(comFundo.mean[at("fala/rap")]).toBeLessThan(0);
    expect(comFundo.mean[at("instrumental")]).toBeLessThan(0);
    // E o fundo não inventa gosto: metal (ausente da biblioteca) fica negativo.
    expect(comFundo.mean[at("metal")]).toBeLessThan(0);
    // Sem IA na biblioteca, os traços da IA ficam neutros (o fundo também não tem).
    const { SEGMENT_OFFSET } = await import("@/lib/features/trackVector");
    expect(Math.abs(comFundo.mean[SEGMENT_OFFSET.vocal])).toBeLessThan(0.05);
    if (process.env.DEBUG_DNA) {
      const w = [...comFundo.mean].map((m, i) => [FEATURE_LABELS[i], +m.toFixed(2)] as const).filter((d) => Math.abs(d[1]) > 0.1).sort((a, b) => b[1] - a[1]);
      console.log(JSON.stringify(w));
    }
  });
});

describe("o que pesa no gosto (por impacto)", () => {
  it("um traço raro com peso alto não passa na frente do que domina a biblioteca", async () => {
    const { weightsByImpact } = await import("@/lib/model/bayesLogistic");
    const post = { mean: [2.5, 1, -1], precision: [1, 1, 1] };
    // 8 faixas com o traço raro (0), 92 com o traço comum (1).
    const items = Array.from({ length: 100 }, (_, i) => ({ x: i < 8 ? [1, 0, 0] : [0, 1, 0], w: i < 8 ? 0.3 : 1 }));
    const w = weightsByImpact(post, ["metal", "folk", "pagode"], items);
    expect(w.positive.map((d) => d.label)).toEqual(["folk"]); // metal: 2,6% da biblioteca (ponderada) → fica de fora
    expect(w.negative.map((d) => d.label)).toEqual(["pagode"]);
  });
});

describe("atualização online exata", () => {
  it("dá o mesmo resultado que o ajuste completo com uma observação", () => {
    const cat = makeCatalog(10).map((c) => buildTrackVector(c));
    let a = createPrior(VECTOR_DIM);
    let b = createPrior(VECTOR_DIM);
    const signals = [1, -0.5, 0.8, -1, 0.3, 1, -0.2, 0.6];
    signals.forEach((signal, k) => {
      const x = cat[(k * 7) % cat.length];
      a = update(a, { x, signal });
      b = fit(b, [{ x, signal }], 40);
    });
    for (let i = 0; i < VECTOR_DIM; i++) {
      expect(a.mean[i]).toBeCloseTo(b.mean[i], 5);
      expect(a.precision[i] / b.precision[i]).toBeCloseTo(1, 4);
    }
  });
});
