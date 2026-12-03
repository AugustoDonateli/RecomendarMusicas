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
