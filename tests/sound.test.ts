import { describe, expect, it } from "vitest";
import { analyzeSound, bpmFromSound, SOUND_DIM, SOUND_LABELS, TIMBRE_DIM } from "@/lib/features/sound";

const SR = 22050;
const gen = (secs: number, f: (t: number) => number) => Float32Array.from({ length: SR * secs }, (_, i) => f(i / SR));
let seed = 1;
const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;

const kick = (bpm: number) =>
  gen(28, (t) => {
    const p = 60 / bpm;
    const ph = t % p;
    return 0.9 * Math.sin(2 * Math.PI * 55 * t) * Math.exp(-12 * ph) + 0.2 * noise() * Math.exp(-40 * ((t + p / 2) % p));
  });
const chord = (freqs: number[]) => gen(28, (t) => 0.15 * freqs.reduce((s, f) => s + Math.sin(2 * Math.PI * f * t), 0) * (0.8 + 0.2 * Math.sin(2 * Math.PI * 0.2 * t)));

describe("ouvido (análise do som)", () => {
  it("tem um rótulo por dimensão e tudo entre 0 e 1", () => {
    const s = analyzeSound(kick(120))!;
    expect(SOUND_LABELS.length + TIMBRE_DIM).toBe(SOUND_DIM);
    expect(s).toHaveLength(SOUND_DIM);
    for (const v of s) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });

  it("acha o andamento", () => {
    expect(Math.abs(bpmFromSound(analyzeSound(kick(120))!) - 120)).toBeLessThan(6);
    expect(Math.abs(bpmFromSound(analyzeSound(kick(90))!) - 90)).toBeLessThan(6);
  });

  it("separa acorde maior de menor", () => {
    const maj = analyzeSound(chord([261.63, 329.63, 392]))!;
    const min = analyzeSound(chord([220, 261.63, 329.63]))!;
    expect(maj[12]).toBeGreaterThan(min[12]);
  });

  it("ruído é mais ruidoso e brilhante que um acorde; batida é mais percussiva e grave", () => {
    const n = analyzeSound(gen(28, () => 0.4 * noise()))!;
    const c = analyzeSound(chord([261.63, 329.63, 392]))!;
    const k = analyzeSound(kick(120))!;
    expect(n[4]).toBeGreaterThan(c[4] + 0.3);
    expect(n[2]).toBeGreaterThan(c[2]);
    expect(k[6]).toBeGreaterThan(c[6]);
    expect(k[9]).toBeGreaterThan(c[9]);
  });

  it("áudio mudo ou curto não vira impressão digital", () => {
    expect(analyzeSound(new Float32Array(SR * 2))).toBeNull();
    expect(analyzeSound(gen(20, () => 0))).toBeNull();
  });
});
