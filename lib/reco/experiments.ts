// O placar dos experimentos: em cada lista intercalada, qual política (IA x modelo, combinador x
// manual) levou mais reações boas. Junta as listas de todo mundo, porque o que se compara é o método,
// e com poucos usuários cada pessoa sozinha demoraria meses para dar um veredito.

import { db, must } from "@/lib/db/supabase";
import { experimentResult, type ExperimentBatch, type ExperimentResult } from "@/lib/reco/interleave";

export const EXPERIMENTS = {
  ia_vs_modelo: ["ia", "modelo"],
  combinador_vs_manual: ["combinador", "manual"],
} as const satisfies Record<string, readonly [string, string]>;
export type ExperimentName = keyof typeof EXPERIMENTS;

export const ARM_LABELS: Record<string, string> = {
  ia: "IA escolhendo a dedo",
  modelo: "Só o modelo",
  combinador: "Pesos aprendidos",
  manual: "Pesos fixos",
};

/** Resultado de cada experimento, com as listas dos últimos `days` dias (de todos ou de um usuário). */
export async function experimentReport({ userId, days = 365 }: { userId?: string; days?: number } = {}): Promise<ExperimentResult[]> {
  let q = db()
    .from("recommendations")
    .select("batch_id, arm, outcome, hypothesis_id")
    .not("arm", "is", null)
    .gte("created_at", new Date(Date.now() - days * 86400000).toISOString());
  if (userId) q = q.eq("user_id", userId);
  const rows = must(await q.limit(30000), "ler braços") as { batch_id: string; arm: string; outcome: number | null; hypothesis_id: string | null }[];
  const byBatch = new Map<string, { arm: string | null; outcome: number }[]>();
  // Faixas que testam uma hipótese são exploração de propósito (podem errar mais): não entram no placar.
  for (const r of rows) byBatch.set(r.batch_id, [...(byBatch.get(r.batch_id) ?? []), { arm: r.hypothesis_id ? null : r.arm, outcome: r.outcome ?? 0 }]);
  const out: ExperimentResult[] = [];
  for (const [name, arms] of Object.entries(EXPERIMENTS) as [ExperimentName, readonly [string, string]][]) {
    const batches: ExperimentBatch[] = [];
    for (const items of byBatch.values()) {
      if (items.some((i) => i.arm === arms[0]) && items.some((i) => i.arm === arms[1])) batches.push({ arms: [arms[0], arms[1]], items });
    }
    const r = experimentResult(name, batches);
    out.push(r ?? { name, arms: [arms[0], arms[1]], wins: [0, 0], ties: 0, pValue: null, verdict: "poucos_dados" });
  }
  return out;
}
