import { describe, expect, it } from "vitest";
import { FEATURE_LABELS, SEGMENT_OFFSET } from "@/lib/features/trackVector";
import { VOCAB } from "@/lib/features/vocabulary";
import { patternTags, tagForFeature } from "@/lib/reco/patternTags";
import { CULTURAL_CONTEXTS, LANGUAGES, USE_CONTEXTS } from "@/lib/types";

const rule = (i: number) => ({ i, label: FEATURE_LABELS[i], share: 0.6, contrastShare: 0.05, lift: 8 });

describe("padrão → tags do Last.fm", () => {
  it("traduz uso, contexto cultural, idioma, viral e época", () => {
    expect(tagForFeature(SEGMENT_OFFSET.use + USE_CONTEXTS.indexOf("gaming"))).toBe("gaming");
    expect(tagForFeature(SEGMENT_OFFSET.use + USE_CONTEXTS.indexOf("focus"))).toBe("study");
    expect(tagForFeature(SEGMENT_OFFSET.culture + CULTURAL_CONTEXTS.indexOf("gaming"))).toBe("video game music");
    expect(tagForFeature(SEGMENT_OFFSET.culture + CULTURAL_CONTEXTS.indexOf("anime"))).toBe("anime");
    expect(tagForFeature(SEGMENT_OFFSET.language + LANGUAGES.indexOf("es"))).toBe("spanish");
    expect(tagForFeature(SEGMENT_OFFSET.viral_year + 4)).toBe("tiktok");
    expect(tagForFeature(SEGMENT_OFFSET.era + 2)).toBe("80s");
    expect(tagForFeature(SEGMENT_OFFSET.tags)).toBe(VOCAB[0].aliases[0]);
    expect(tagForFeature(SEGMENT_OFFSET.bias)).toBeNull();
  });

  it("junta regras medidas e tags da IA, sem repetir e com limite", () => {
    const rules = [rule(SEGMENT_OFFSET.use + USE_CONTEXTS.indexOf("gaming")), rule(SEGMENT_OFFSET.culture + CULTURAL_CONTEXTS.indexOf("gaming"))];
    const out = patternTags(rules, ["Gaming", "phonk", "video game music", "epic", "trap", "extra"], 5);
    expect(out.map((t) => t.tag)).toEqual(["gaming", "video game music", "phonk", "epic", "trap"]);
    expect(out[0].label).toBe(FEATURE_LABELS[rules[0].i]);
  });
});
