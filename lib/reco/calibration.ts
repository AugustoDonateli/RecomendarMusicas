// Calibração: corrige o % previsto com base no que aconteceu de verdade.

import { clamp } from "@/lib/util/text";

export type CalibrationBucket = { from: number; to: number; n: number; predicted: number; actual: number };

/**
 * Ajusta uma previsão pelo erro médio da faixa de previsão onde ela cai,
 * com encolhimento (poucos dados = ajuste pequeno).
 */
export function calibrate(p: number, buckets: CalibrationBucket[]): number {
  const b = buckets.find((x) => p >= x.from && p < x.to + 1e-9);
  if (!b || b.n < 8) return p;
  const shrink = b.n / (b.n + 20);
  return clamp(p + (b.actual - b.predicted) * shrink, 0.03, 0.97);
}
