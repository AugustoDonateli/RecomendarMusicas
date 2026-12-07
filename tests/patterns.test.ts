import { describe, expect, it } from "vitest";
import { baseline, focusMethod, formatScores, runBench } from "./patterns/bench";

const avg = (xs: { precision: number }[]) => xs.reduce((s, x) => s + x.precision, 0) / xs.length;

describe("padrões de playlist (mundo sintético)", () => {
  it("o modelo da playlist acha padrões variados muito melhor que a média da playlist", () => {
    const variants = (process.env.PATTERN_VARIANTS ?? "").split(",").filter(Boolean).map((v) => v.split(":").map(Number));
    const base = runBench(baseline);
    const now = runBench(focusMethod());
    const extra = variants.map(([w, t]) => runBench(focusMethod(w, t)));
    if (process.env.PATTERN_REPORT) {
      const rows = base.map((b, i) => ({ label: b.label, cols: [b.precision, now[i].precision, ...extra.map((e) => e[i].precision), b.chance] }));
      rows.push({ label: "MÉDIA", cols: [avg(base), avg(now), ...extra.map(avg), base[0].chance] });
      console.log("\n" + formatScores(rows, ["antes", "agora", ...variants.map((v) => v.join(":")), "acaso"]));
    }
    // Trava o nível atual: média ≥ 48%, nenhum tipo de padrão abaixo de 2× o acaso (inclusive os
    // que não estão na lista fixa, como "letras sobre saudade"),
    // e bem acima do método antigo (média da playlist).
    expect(avg(now)).toBeGreaterThan(0.48);
    expect(avg(now)).toBeGreaterThan(avg(base) + 0.15);
    for (const r of now) expect(r.precision, r.label).toBeGreaterThan(2 * r.chance);
    // Padrões fora da lista fixa (só as marcas livres os enxergam): antes ficavam no acaso.
    const outside = now.filter((r) => r.label.includes("fora da lista"));
    expect(outside.length).toBe(3);
    expect(avg(outside)).toBeGreaterThan(0.35);
  }, 300000);
});
