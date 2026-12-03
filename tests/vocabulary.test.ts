import { describe, expect, it } from "vitest";
import { matchTag, tagsToVocab, VOCAB, VOCAB_INDEX } from "@/lib/features/vocabulary";

const ids = (tag: string) => matchTag(tag).map((i) => VOCAB[i].id);

describe("vocabulário", () => {
  it("reconhece gêneros brasileiros e variações de escrita", () => {
    expect(ids("Funk Carioca")).toContain("funk_br");
    expect(ids("sertanejo universitário")).toContain("sertanejo");
    expect(ids("MPB")).toContain("mpb");
    expect(ids("forró")).toContain("forro");
    expect(ids("trap brasileiro")).toContain("rap_br");
  });

  it("separa palavras compostas e não inventa casamentos", () => {
    expect(ids("dark synthpop")).toEqual(expect.arrayContaining(["dark", "synthpop"]));
    expect(ids("seen live")).toEqual([]);
    expect(ids("tiktok")).toContain("viral");
  });

  it("pondera pela contagem e pelo peso da lista", () => {
    const v = tagsToVocab([
      { tags: [{ name: "indie pop", count: 100 }, { name: "sad", count: 25 }], weight: 1 },
      { tags: [{ name: "rock", count: 100 }], weight: 0.5 },
    ]);
    expect(v[VOCAB_INDEX.indie_pop]).toBeCloseTo(1);
    expect(v[VOCAB_INDEX.sad]).toBeCloseTo(0.5);
    expect(v[VOCAB_INDEX.rock]).toBeCloseTo(0.5);
  });
});
