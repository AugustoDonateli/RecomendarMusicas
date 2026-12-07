import { describe, expect, it } from "vitest";
import { bestStreak, buildPack, packDay, rarityOf, rarityScore, streakOf } from "@/lib/pack/rarity";

describe("pacote do dia", () => {
  it("raridade sobe com nicho e com a chance prevista", () => {
    expect(rarityOf(rarityScore(0.1, 0.4))).toBe("comum");
    expect(rarityOf(rarityScore(0.95, 0.9))).toBe("lendaria");
    expect(rarityScore(0.8, 0.5)).toBeGreaterThan(rarityScore(0.2, 0.5));
    expect(rarityScore(0.5, 0.9)).toBeGreaterThan(rarityScore(0.5, 0.3));
  });

  it("monta 5 cartas com a especial por último e pelo menos rara", () => {
    const cands = Array.from({ length: 10 }, (_, i) => ({ id: i, niche: 0.1 + i * 0.03, predicted: 0.35 }));
    const pack = buildPack(cands);
    expect(pack).toHaveLength(5);
    expect(pack[4].id).toBe(9);
    expect(["rara", "epica", "lendaria"]).toContain(pack[4].rarity);
    expect(new Set(pack.map((c) => c.id)).size).toBe(5);
    for (let i = 1; i < 4; i++) expect(pack[i].score).toBeGreaterThanOrEqual(pack[i - 1].score);
  });

  it("funciona com poucas candidatas", () => {
    expect(buildPack([])).toEqual([]);
    expect(buildPack([{ niche: 0.2, predicted: 0.2 }])).toHaveLength(1);
  });

  it("conta a sequência de dias", () => {
    expect(streakOf(["2026-12-05", "2026-12-06", "2026-12-07"], "2026-12-07")).toBe(3);
    expect(streakOf(["2026-12-05", "2026-12-06"], "2026-12-07")).toBe(2); // hoje ainda não abriu
    expect(streakOf(["2026-12-04", "2026-12-06"], "2026-12-07")).toBe(1);
    expect(streakOf([], "2026-12-07")).toBe(0);
    expect(streakOf(["2026-02-28", "2026-03-01"], "2026-03-01")).toBe(2);
    expect(bestStreak(["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-05", "2026-12-06"])).toBe(3);
  });

  it("o dia vira no horário de Brasília", () => {
    expect(packDay(new Date("2026-12-08T02:30:00Z"))).toBe("2026-12-07");
    expect(packDay(new Date("2026-12-08T03:30:00Z"))).toBe("2026-12-08");
  });
});
