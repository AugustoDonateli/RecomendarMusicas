import { describe, expect, it } from "vitest";
import { boostFreeTag, encodeFreeTags, FREE_DIM, freeTagContributions, freeTagKey, freeTagScore, freeTagsOf, freeTagWeights } from "@/lib/features/freeTags";
import { buildTrackVector, SEGMENT_OFFSET, VECTOR_DIM } from "@/lib/features/trackVector";
import { cleanFreeTags } from "@/lib/ai/descriptors";
import type { AiDescriptors, TrackCard } from "@/lib/types";

const ai = (free_tags: string[], confidence = 0.9): AiDescriptors => ({
  vocal_gender: "male",
  vocal_styles: [],
  production: ["acoustic"],
  moods: ["melancholic"],
  language: "pt",
  cultural_contexts: [],
  scene: "nova mpb",
  free_tags,
  energy: 0.3,
  valence: 0.3,
  danceability: 0.4,
  acousticness: 0.8,
  likely_ai_generated: 0,
  confidence,
});
const card = (id: string, extra: Partial<TrackCard> = {}): TrackCard => ({ id, name: id, artists: ["Fulano"], ...extra });

describe("marcas livres", () => {
  it("a chave junta grafias da mesma ideia", () => {
    expect(freeTagKey("Letra sobre Saudade")).toBe("saudade");
    expect(freeTagKey("saudade")).toBe("saudade");
    expect(freeTagKey("Música de churrasco")).toBe("churrasco");
    expect(freeTagKey("pra faxina")).toBe("faxina");
    expect(cleanFreeTags(["Letra sobre saudade", "saudade", "  Pra Faxina ", ""])).toEqual(["letra sobre saudade", "pra faxina"]);
  });

  it("aproveita tags do Last.fm fora do vocabulário e ignora lixo, ano, artista e o que o vocabulário já entende", () => {
    const tags = freeTagsOf(
      card("x", {
        tags: [
          { name: "songs about rain", count: 100 },
          { name: "seen live", count: 90 },
          { name: "favorites", count: 80 },
          { name: "2014", count: 70 },
          { name: "Fulano", count: 70 },
          { name: "indie folk", count: 60 },
          { name: "sad", count: 60 },
        ],
      }),
    ).map((t) => t.label);
    expect(tags).toEqual(["songs about rain"]);
  });

  it("vira um bloco de tamanho fixo no vetor, com força proporcional à confiança", () => {
    const v = buildTrackVector(card("a", { ai: ai(["letra sobre saudade", "voz e violão"]) }));
    expect(v.length).toBe(VECTOR_DIM);
    const block = v.slice(SEGMENT_OFFSET.free, SEGMENT_OFFSET.free + FREE_DIM);
    const norm = (b: number[]) => Math.sqrt(b.reduce((s, x) => s + x * x, 0));
    expect(norm(block)).toBeGreaterThan(1);
    const weak = encodeFreeTags(freeTagsOf(card("b", { ai: ai(["letra sobre saudade", "voz e violão"], 0.3) })));
    expect(norm(weak)).toBeLessThan(norm(block));
    expect(norm(encodeFreeTags([]))).toBe(0);
  });

  it("duas faixas com a mesma marca ficam parecidas; grafias diferentes também", () => {
    const blockOf = (tags: string[]) => encodeFreeTags(freeTagsOf(card("t", { ai: ai(tags) })));
    const dot = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i], 0);
    const a = blockOf(["letra sobre saudade"]);
    expect(dot(a, blockOf(["saudade"]))).toBeGreaterThan(0.9 * dot(a, a));
    expect(dot(a, blockOf(["churrasco com os amigos"]))).toBeLessThan(0.5 * dot(a, a));
    expect(dot(blockOf(["música de churrasco"]), blockOf(["churrasco com os amigos"]))).toBeGreaterThan(0.2);
  });

  it("um empurrão numa marca sobe exatamente o peso dela e aparece como motivo", () => {
    const mean = new Array(VECTOR_DIM).fill(0);
    boostFreeTag(mean, SEGMENT_OFFSET.free, "saudade", 1.5);
    expect(freeTagScore(mean, SEGMENT_OFFSET.free, "saudade")).toBeCloseTo(1.5, 5);
    const c = card("s", { ai: ai(["letra sobre saudade", "voz e violão"]) });
    const contrib = freeTagContributions(c, mean, SEGMENT_OFFSET.free).sort((x, y) => y.v - x.v);
    expect(contrib[0].label).toBe("letra sobre saudade");
    expect(contrib[0].v).toBeGreaterThan(0.5);
    const w = freeTagWeights([{ card: c, weight: 1 }, { card: card("n", { ai: ai(["batidão"]) }), weight: 1 }], mean, SEGMENT_OFFSET.free);
    expect(w.positive[0].label).toBe("“letra sobre saudade”");
  });
});
