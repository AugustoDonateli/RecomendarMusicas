import type { NextRequest } from "next/server";
import { requireUser, route } from "@/lib/api";
import { db, must } from "@/lib/db/supabase";
import { getTrackRows } from "@/lib/db/catalog";
import { credit } from "@/lib/reco/interleave";
import { risers } from "@/lib/pipeline/risers";
import { getLatestDossier, hypothesisResults } from "@/lib/pipeline/dossier";

export const maxDuration = 30;

function weekStart(d: Date): Date {
  const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7)); // segunda-feira
  return x;
}

type Rec = { track_id: string; created_at: string; predicted: number | null; outcome: number | null };

function tally(rows: Rec[]) {
  const hits = rows.filter((r) => credit(r.outcome ?? 0) > 0);
  const misses = rows.filter((r) => credit(r.outcome ?? 0) < 0);
  const reacted = [...hits, ...misses];
  return {
    total: rows.length,
    hits: hits.length,
    misses: misses.length,
    realPct: reacted.length ? Math.round((100 * hits.length) / reacted.length) : null,
    predictedPct: reacted.length ? Math.round((100 * reacted.reduce((s, r) => s + (r.predicted ?? 0.5), 0)) / reacted.length) : null,
  };
}

/**
 * O placar da semana: das recomendações em que você reagiu, quantas acertamos (e quanto tínhamos
 * previsto). Mais as que você ouviu aqui antes de bombarem.
 */
export const GET = route(async (req: NextRequest) => {
  const uid = requireUser(req);
  const start = weekStart(new Date());
  const prevStart = new Date(start.getTime() - 7 * 86400000);
  const rows = must(
    await db().from("recommendations").select("track_id, created_at, predicted, outcome").eq("user_id", uid).gte("created_at", prevStart.toISOString()).limit(3000),
    "ler recomendações",
  ) as Rec[];
  const thisWeek = rows.filter((r) => r.created_at >= start.toISOString());
  const lastWeek = rows.filter((r) => r.created_at < start.toISOString());
  const best = [...thisWeek].sort((a, b) => (b.outcome ?? 0) - (a.outcome ?? 0))[0];
  const bestTrack = best && (best.outcome ?? 0) >= 0.5 ? (await getTrackRows([best.track_id])).get(best.track_id) : null;
  // As hipóteses sobre o seu gosto, com o placar de cada uma (o "cientista" à vista).
  const [dossier, tests] = await Promise.all([getLatestDossier(uid).catch(() => null), hypothesisResults(uid).catch(() => [])]);
  const hypotheses = (dossier?.content.hypotheses ?? [])
    .map((h) => {
      const t = tests.find((x) => x.id === h.id);
      return { id: h.id, statement: h.statement, status: h.status, confidence: h.confidence, tested: t?.tested ?? 0, positive: t?.positive ?? 0, negative: t?.negative ?? 0 };
    })
    .sort((a, b) => Number(b.status === "testing") - Number(a.status === "testing") || b.tested - a.tested);
  return {
    hypotheses,
    week: { start: start.toISOString().slice(0, 10), ...tally(thisWeek) },
    prev: tally(lastWeek),
    best: bestTrack ? { name: bestTrack.name, artists: bestTrack.artist_names } : null,
    risers: await risers(uid).catch(() => []),
  };
});
