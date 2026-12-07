import { describe, expect, it } from "vitest";
import { buildTrackVector, cosine, nicheScore, SEGMENT_OFFSET, trackScalars, VECTOR_DIM, FEATURE_LABELS } from "@/lib/features/trackVector";
import { makeCatalog } from "./fixtures";

describe("vetor da faixa", () => {
  const cat = makeCatalog(10);

  it("tem dimensão fixa e rótulos para todas as dimensões", () => {
    for (const c of cat) expect(buildTrackVector(c)).toHaveLength(VECTOR_DIM);
    expect(FEATURE_LABELS).toHaveLength(VECTOR_DIM);
    expect(VECTOR_DIM).toBeGreaterThan(130);
  });

  it("faixas do mesmo estilo ficam mais próximas que de estilos diferentes", () => {
    const a = buildTrackVector(cat[0]);
    const b = buildTrackVector(cat[1]);
    const metal = buildTrackVector(cat.find((c) => c.style === 2)!);
    expect(cosine(a, b)).toBeGreaterThan(cosine(a, metal) + 0.3);
  });

  it("calcula nicho a partir de ouvintes ou do rank do Deezer", () => {
    expect(nicheScore({ id: "x", name: "", artists: [], listeners: 1000 })).toBeCloseTo(1);
    expect(nicheScore({ id: "x", name: "", artists: [], listeners: 10_000_000 })).toBeCloseTo(0);
    expect(nicheScore({ id: "x", name: "", artists: [], deezerRank: 900_000 })).toBeCloseTo(0.1);
    expect(nicheScore({ id: "x", name: "", artists: [] })).toBeNull();
  });

  it("codifica 'viralizou no TikTok em 2020'", () => {
    const viral = cat.find((c) => c.ai?.cultural_contexts.length)!;
    const v = buildTrackVector(viral);
    expect(v[FEATURE_LABELS.indexOf("viralizou em 2020")]).toBeGreaterThan(0.5);
    expect(v[FEATURE_LABELS.indexOf("viralizou em 2023")]).toBeLessThan(0.01);
    expect(SEGMENT_OFFSET.viral_year).toBeGreaterThan(0);
  });

  it("expõe escalares para os controles do perfil", () => {
    const s = trackScalars(cat[0]);
    expect(s.niche).toBeDefined();
    expect(s.energy).toBeDefined();
    expect(s.era).toBeDefined();
  });
});
