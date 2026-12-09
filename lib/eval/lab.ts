// O laboratório: a prova que importa é acertar músicas NOVAS (as recomendadas), não reencontrar as
// que você já tem. Treina o modelo só com o que existia antes de uma data, testa nas recomendações
// que vieram depois (você reagiu bem ou mal?) e mede a área sob a curva (AUC: 0,5 = sorteio, 1 = perfeito).
// Depois tira um grupo de características por vez: se o modelo acerta MAIS sem o grupo, nas duas
// metades do teste, aquele grupo ganha um freio (o modelo passa a exigir mais evidência dele).
// Conservador de propósito: muito parâmetro piora a previsão, e freio errado também.

import { db, must } from "@/lib/db/supabase";
import { getVectors } from "@/lib/db/catalog";
import { fit, predictProb, type Posterior } from "@/lib/model/bayesLogistic";
import { ABLATE, BRAKE_LEVELS, GROUP_KEYS, PRIOR_GROUPS, priorPrecision, type PriorGroup } from "@/lib/model/groups";
import { VECTOR_DIM } from "@/lib/features/trackVector";
import { rebuildModel, trainingSet } from "@/lib/pipeline/learning";

export type LabGroup = { group: PriorGroup; label: string; delta: number; deltaHalves: [number, number] };
export type LabResult = {
  ranAt: string;
  status: "ok" | "poucos_dados";
  test: { n: number; positives: number; negatives: number; since: string | null };
  baseAuc: number | null;
  /** Quanto a AUC muda SEM cada grupo (positivo = o grupo atrapalha). */
  groups: LabGroup[];
  brakes: Partial<Record<PriorGroup, number>>;
  appliedAuc: number | null;
  ms: number;
};

export const LAB_MIN = { test: 24, perClass: 8 };

/** AUC (Mann–Whitney): chance de uma música que deu certo ter nota maior que uma que deu errado. */
export function auc(scores: number[], labels: boolean[]): number | null {
  const pos: number[] = [];
  const neg: number[] = [];
  scores.forEach((s, i) => (labels[i] ? pos : neg).push(s));
  if (!pos.length || !neg.length) return null;
  const all = scores.map((s, i) => ({ s, y: labels[i] })).sort((a, b) => a.s - b.s);
  // Postos médios (empates dividem).
  let rankSumPos = 0;
  for (let i = 0; i < all.length; ) {
    let j = i;
    while (j + 1 < all.length && all[j + 1].s === all[i].s) j++;
    const r = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) if (all[k].y) rankSumPos += r;
    i = j + 1;
  }
  return (rankSumPos - (pos.length * (pos.length + 1)) / 2) / (pos.length * neg.length);
}

/**
 * Escolhe os freios a partir das medidas: só freia grupo que atrapalha nas duas metades do teste.
 * Freio forte só com diferença grande. Puro (testado à parte).
 */
export function chooseBrakes(groups: LabGroup[], { light = 0.008, strong = 0.03 } = {}): Partial<Record<PriorGroup, number>> {
  const out: Partial<Record<PriorGroup, number>> = {};
  for (const g of groups) {
    const both = g.deltaHalves[0] > 0 && g.deltaHalves[1] > 0;
    if (!both) continue;
    if (g.delta >= strong) out[g.group] = BRAKE_LEVELS.forte;
    else if (g.delta >= light) out[g.group] = BRAKE_LEVELS.leve;
  }
  return out;
}

/** O conjunto de teste: as recomendações mais recentes em que a pessoa reagiu (bem ou mal). */
export function splitTest(recs: { track_id: string; created_at: string; outcome: number }[], { share = 0.3, min = 20, max = 150 } = {}) {
  const reacted = recs.filter((r) => Math.abs(r.outcome) >= 0.1).sort((a, b) => a.created_at.localeCompare(b.created_at));
  // Uma faixa só entra uma vez (a primeira vez que foi recomendada no período de teste).
  const nTest = Math.min(max, Math.max(min, Math.round(reacted.length * share)));
  const tail = reacted.slice(-nTest);
  const seen = new Set<string>();
  const test = tail.filter((r) => (seen.has(r.track_id) ? false : (seen.add(r.track_id), true)));
  return { test, cutoff: test[0]?.created_at ?? null };
}

export async function runLab(userId: string, report: (msg: string, pct: number) => void = () => {}): Promise<LabResult> {
  const t0 = Date.now();
  const recs = must(
    await db().from("recommendations").select("track_id, created_at, outcome").eq("user_id", userId).gte("created_at", new Date(Date.now() - 365 * 86400000).toISOString()).limit(10000),
    "ler recomendações",
  ) as { track_id: string; created_at: string; outcome: number | null }[];
  const { test, cutoff } = splitTest(recs.map((r) => ({ ...r, outcome: r.outcome ?? 0 })));
  const vecs = await getVectors(test.map((t) => t.track_id));
  const items = test.filter((t) => vecs.has(t.track_id)).map((t) => ({ x: vecs.get(t.track_id)!, y: t.outcome > 0 }));
  const positives = items.filter((i) => i.y).length;
  const negatives = items.length - positives;
  const base: Omit<LabResult, "status" | "ms"> = { ranAt: new Date().toISOString(), test: { n: items.length, positives, negatives, since: cutoff }, baseAuc: null, groups: [], brakes: {}, appliedAuc: null };
  if (!cutoff || items.length < LAB_MIN.test || positives < LAB_MIN.perClass || negatives < LAB_MIN.perClass) {
    return { ...base, status: "poucos_dados", ms: Date.now() - t0 };
  }

  report("Treinando com o passado…", 10);
  // Semente fixa: as variações comparam só o freio, não a sorte da amostra de negativos.
  const { obs } = await trainingSet(userId, { cutoff, exclude: new Set(test.map((t) => t.track_id)), seed: 7 });
  const labels = items.map((i) => i.y);
  const half = Math.floor(items.length / 2);
  const score = (p: Posterior) => {
    const s = items.map((i) => predictProb(p, i.x));
    return { all: auc(s, labels), halves: [auc(s.slice(0, half), labels.slice(0, half)), auc(s.slice(half), labels.slice(half))] as const };
  };
  const prior = (brakes: Partial<Record<string, number>>): Posterior => ({ mean: new Array(VECTOR_DIM).fill(0), precision: priorPrecision(brakes) });

  const basePost = fit(prior({}), obs, 20, { skipVariance: true });
  const b = score(basePost);
  const groups: LabGroup[] = [];
  for (const [k, g] of GROUP_KEYS.entries()) {
    report(`Testando sem "${PRIOR_GROUPS[g].label}"…`, 15 + Math.round((70 * k) / GROUP_KEYS.length));
    const s = score(fit(prior({ [g]: ABLATE }), obs, 12, { init: basePost.mean, skipVariance: true }));
    const d = (x: number | null, y: number | null) => (x == null || y == null ? 0 : x - y);
    groups.push({ group: g, label: PRIOR_GROUPS[g].label, delta: d(s.all, b.all), deltaHalves: [d(s.halves[0], b.halves[0]), d(s.halves[1], b.halves[1])] });
  }
  let brakes = chooseBrakes(groups);
  let appliedAuc = b.all;
  if (Object.keys(brakes).length) {
    report("Conferindo o freio escolhido…", 90);
    const a = score(fit(prior(brakes), obs, 15, { init: basePost.mean, skipVariance: true })).all;
    // Só fica se melhorar de verdade no conjunto (senão, volta ao uniforme).
    if (a != null && b.all != null && a >= b.all + 0.005) appliedAuc = a;
    else brakes = {};
  }
  return { ...base, status: "ok", baseAuc: b.all, groups: groups.sort((x, y) => y.delta - x.delta), brakes, appliedAuc, ms: Date.now() - t0 };
}

/** Roda o laboratório, guarda o resultado e, se o freio mudou, reconstrói o modelo com ele. */
export async function runAndSaveLab(userId: string, report?: (msg: string, pct: number) => void): Promise<LabResult> {
  const before = must(await db().from("user_models").select("lab").eq("user_id", userId).maybeSingle(), "ler laboratório") as { lab: LabResult | null } | null;
  const lab = await runLab(userId, report);
  // Sem dados suficientes, o freio anterior (se havia) continua valendo.
  const keep = lab.status === "poucos_dados" && before?.lab?.brakes ? { ...lab, brakes: before.lab.brakes } : lab;
  await db().from("user_models").update({ lab: keep }).eq("user_id", userId);
  const same = JSON.stringify(before?.lab?.brakes ?? {}) === JSON.stringify(keep.brakes ?? {});
  if (!same) {
    report?.("Aplicando o freio ao seu modelo…", 95);
    await rebuildModel(userId);
  }
  return keep;
}
