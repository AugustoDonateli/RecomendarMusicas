import type { NextRequest } from "next/server";
import { env } from "@/lib/env";
import { aiSpentThisMonth } from "@/lib/ai/budget";
import { requireUser, route } from "@/lib/api";
import { db, must } from "@/lib/db/supabase";
import { getVectors } from "@/lib/db/catalog";
import { holdoutEval } from "@/lib/eval/holdout";
import { VECTOR_DIM, VECTOR_VERSION } from "@/lib/features/trackVector";
import { getLibrary } from "@/lib/pipeline/learning";
import { getCalibration } from "@/lib/pipeline/recommend";
import { PLAYED_SIGNALS } from "@/lib/pipeline/signals";
import { loadLab } from "@/lib/pipeline/learning";
import { ARM_LABELS, experimentReport } from "@/lib/reco/experiments";
import { combinerReady, loadCombiner, MIN_TRAINING } from "@/lib/reco/combiner";
import { FACTOR_KEYS, FACTOR_LABELS, MANUAL_WEIGHTS } from "@/lib/reco/rank";

export const maxDuration = 60;

function weekStart(d: Date): string {
  const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = (x.getUTCDay() + 6) % 7; // segunda = 0
  x.setUTCDate(x.getUTCDate() - day);
  return x.toISOString().slice(0, 10);
}

/** O painel de precisão: semana a semana, previsto vs. real, e uma prova offline. */
export const GET = route(async (req: NextRequest) => {
  const uid = requireUser(req);
  const since = new Date(Date.now() - 12 * 7 * 86400000).toISOString();
  const recs = must(await db().from("recommendations").select("id, created_at, predicted, outcome").eq("user_id", uid).gte("created_at", since).limit(10000), "ler recomendações") as {
    id: string;
    created_at: string;
    predicted: number | null;
    outcome: number;
  }[];
  const events = must(
    await db().from("events").select("type, recommendation_id").eq("user_id", uid).not("recommendation_id", "is", null).gte("created_at", since).limit(20000),
    "ler sinais",
  ) as { type: string; recommendation_id: string }[];
  const byRec = new Map<string, Set<string>>();
  for (const e of events) {
    const s = byRec.get(e.recommendation_id) ?? new Set<string>();
    s.add(e.type);
    byRec.set(e.recommendation_id, s);
  }
  const weeks = new Map<string, { total: number; played: number; complete: number; skip: number; saved: number; later: number; thumbsUp: number; thumbsDown: number }>();
  for (const r of recs) {
    const w = weekStart(new Date(r.created_at));
    const s = weeks.get(w) ?? { total: 0, played: 0, complete: 0, skip: 0, saved: 0, later: 0, thumbsUp: 0, thumbsDown: 0 };
    const t = byRec.get(r.id) ?? new Set<string>();
    s.total++;
    if (PLAYED_SIGNALS.some((x) => t.has(x))) s.played++;
    if (t.has("complete") || t.has("preview_complete")) s.complete++;
    if (t.has("skip")) s.skip++;
    if (t.has("save") || t.has("like_later")) s.saved++;
    if (t.has("listen_later") || t.has("listen_repeat")) s.later++;
    if (t.has("thumb_up") || t.has("swipe_right")) s.thumbsUp++;
    if (t.has("thumb_down") || t.has("swipe_left")) s.thumbsDown++;
    weeks.set(w, s);
  }

  // Prova offline: esconde 20% das suas favoritas e vê se o modelo as encontra.
  let offline: (ReturnType<typeof holdoutEval> & { chance: number }) | null = null;
  const lib = (await getLibrary(uid)).sort((a, b) => b.affinity - a.affinity).slice(0, 300);
  if (lib.length >= 30) {
    const vecs = await getVectors(lib.map((l) => l.trackId));
    const libSet = new Set(lib.map((l) => l.trackId));
    const others = must(await db().from("track_features").select("track_id, vector").eq("vector_version", VECTOR_VERSION).limit(1500), "amostra") as { track_id: string; vector: number[] }[];
    const catalog = [
      ...[...vecs.entries()].map(([id, x]) => ({ id, x })),
      ...others.filter((o) => !libSet.has(o.track_id) && o.vector?.length === VECTOR_DIM).slice(0, 900).map((o) => ({ id: o.track_id, x: o.vector })),
    ];
    if (catalog.length > lib.length + 50) {
      const r = holdoutEval(catalog, [...vecs.keys()], { k: 20 });
      offline = { ...r, chance: (r.k * r.hidden) / r.candidates / Math.min(r.k, r.hidden) };
    }
  }

  const cost = must(await db().from("llm_usage").select("cost_usd").eq("user_id", uid).gte("created_at", new Date(Date.now() - 30 * 86400000).toISOString()).limit(10000), "ler custos") as { cost_usd: number }[];

  // Experimentos (de todo mundo junto), laboratório do seu modelo e o combinador de pesos.
  const [experiments, lab, combiner] = await Promise.all([experimentReport().catch(() => []), loadLab(uid).catch(() => null), loadCombiner().catch(() => null)]);

  return {
    experiments: experiments.map((e) => ({ ...e, labels: e.arms.map((a) => ARM_LABELS[a] ?? a) })),
    lab,
    combiner: combiner
      ? {
          ready: combinerReady(combiner),
          n: combiner.n,
          positives: combiner.positives,
          negatives: combiner.negatives,
          minTraining: MIN_TRAINING,
          trainedAt: combiner.trainedAt,
          factors: FACTOR_KEYS.map((k) => ({ key: k, label: FACTOR_LABELS[k], manual: MANUAL_WEIGHTS[k], learned: combiner.weights[k], sd: combiner.sd[k] })),
        }
      : null,
    weeks: [...weeks.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([week, s]) => ({
      week,
      ...s,
      completeRate: s.played ? s.complete / s.played : null,
      skipRate: s.played ? s.skip / s.played : null,
      saveRate: s.total ? s.saved / s.total : null,
      laterRate: s.total ? s.later / s.total : null,
    })),
    calibration: await getCalibration(uid),
    offline,
    aiCost30d: cost.reduce((s, c) => s + Number(c.cost_usd), 0),
    aiMonth: await aiSpentThisMonth(),
    aiLimit: env.aiMonthlyLimitUsd(),
    totals: { recommendations: recs.length, signals: events.length },
  };
});
