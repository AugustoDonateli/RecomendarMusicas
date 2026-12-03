import { describe, expect, it } from "vitest";
import { defaultSettings, effectiveValue, initFromLibrary, learnFromSignal, setScalar, settingsPenalty } from "@/lib/model/settings";

describe("configurações aprendidas", () => {
  it("parte da média da biblioteca", () => {
    const s = initFromLibrary(defaultSettings(), [
      { scalars: { niche: 0.9 }, weight: 3 },
      { scalars: { niche: 0.3 }, weight: 1 },
    ]);
    expect(s.scalars.niche.learned).toBeCloseTo(0.75);
  });

  it("um usuário que só curte nicho empurra o controle para nicho — devagar", () => {
    let s = defaultSettings();
    const start = s.scalars.niche.learned;
    const day = new Date("2026-12-01T10:00:00Z");
    for (let i = 0; i < 50; i++) s = learnFromSignal(s, { niche: 0.95 }, 1, day);
    // limitado pela deriva diária
    expect(s.scalars.niche.learned - start).toBeLessThanOrEqual(0.0601);
    // ao longo de vários dias, chega perto
    for (let d = 2; d < 20; d++) {
      for (let i = 0; i < 20; i++) s = learnFromSignal(s, { niche: 0.95 }, 1, new Date(`2026-12-${String(d).padStart(2, "0")}T10:00:00Z`));
    }
    expect(s.scalars.niche.learned).toBeGreaterThan(0.8);
  });

  it("rejeitar faixas populares também move para nicho", () => {
    let s = defaultSettings();
    s = learnFromSignal(s, { niche: 0.05 }, -1);
    expect(s.scalars.niche.learned).toBeGreaterThan(0.5);
  });

  it("cadeado trava; manual vira prior forte", () => {
    let s = setScalar(defaultSettings(), "energy", { value: 0.2, mode: "locked" });
    for (let i = 0; i < 30; i++) s = learnFromSignal(s, { energy: 0.9 }, 1);
    expect(effectiveValue(s.scalars.energy)).toBeCloseTo(0.2);

    let m = setScalar(defaultSettings(), "energy", { value: 0.2 });
    expect(m.scalars.energy.mode).toBe("manual");
    for (let i = 0; i < 30; i++) m = learnFromSignal(m, { energy: 0.9 }, 1);
    expect(effectiveValue(m.scalars.energy)).toBeLessThan(0.25);
  });

  it("penaliza fugir do controle, mais forte em modo manual", () => {
    const auto = defaultSettings();
    const manual = setScalar(defaultSettings(), "niche", { value: 0.5 });
    expect(settingsPenalty({ niche: 0.5 }, auto)).toBeCloseTo(0);
    expect(settingsPenalty({ niche: 0.9 }, manual)).toBeGreaterThan(settingsPenalty({ niche: 0.9 }, auto));
  });
});
