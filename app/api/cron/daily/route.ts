import type { NextRequest } from "next/server";
import { db, must } from "@/lib/db/supabase";
import { processTick } from "@/lib/enrich/queue";
import { env } from "@/lib/env";
import { packDay } from "@/lib/pack/rarity";
import { ensureMonthSnapshot, monthOf, prevMonth } from "@/lib/pipeline/monthly";
import { maybeRefreshDossier } from "@/lib/pipeline/dossier";
import { syncPlaylists } from "@/lib/spotify/playlists";
import { checkSpotifySignals } from "@/lib/spotify/signals";
import { runAndSaveLab } from "@/lib/eval/lab";
import { refreshSnapshots } from "@/lib/pipeline/risers";
import { retrainCombiner } from "@/lib/reco/combiner";

export const maxDuration = 300;

/**
 * Cron diário (Vercel Cron): playlists novas e sinais do Spotify de todo mundo, dossiês atrasados
 * e um pouco da fila de análise. Protegido pelo CRON_SECRET.
 */
export async function GET(req: NextRequest) {
  const started = Date.now();
  const secret = env.cronSecret();
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ error: "não autorizado" }, { status: 401 });
  }
  const users = must(await db().from("app_users").select("id").not("imported_at", "is", null), "ler usuários") as { id: string }[];
  // Descrições da IA que falharam (ex.: chave errada ou sem créditos na época) ganham nova chance.
  if (env.hasAnthropic()) {
    await db()
      .from("enrichment_jobs")
      .update({ status: "pending", attempts: 0, updated_at: new Date().toISOString() })
      .eq("kind", "ai")
      .eq("status", "error")
      .lte("updated_at", new Date(Date.now() - 20 * 3600 * 1000).toISOString());
  }
  // Fontes abertas que estavam ocupadas ou fora do ar também ganham nova chance.
  await db()
    .from("enrichment_jobs")
    .update({ status: "pending", attempts: 0, updated_at: new Date().toISOString() })
    .neq("kind", "ai")
    .eq("status", "error")
    .like("last_error", "temporário%")
    .lte("updated_at", new Date(Date.now() - 20 * 3600 * 1000).toISOString());
  const report: Record<string, unknown> = {};
  for (const u of users) {
    try {
      // Playlists criadas ou editadas no Spotify desde a última vez (só as que mudaram).
      const playlists = await syncPlaylists(u.id)
        .then((p) => ({ added: p.added.length, changed: p.changed, removed: p.removed, newTracks: p.newTracks }))
        .catch((e) => ({ error: (e as Error).message }));
      const s = await checkSpotifySignals(u.id, { force: true });
      const d = await maybeRefreshDossier(u.id);
      // Dia 1º: guarda a foto do mês que acabou (retrospectiva mensal).
      const month = packDay().endsWith("-01") ? await ensureMonthSnapshot(u.id, prevMonth(monthOf())).then((x) => !!x).catch(() => false) : undefined;
      report[u.id] = { ...s, playlists, dossier: d, month };
    } catch (e) {
      report[u.id] = { error: (e as Error).message };
    }
  }
  // Pesos do ranking aprendidos com os resultados de todo mundo (barato: 9 números).
  const combiner = await retrainCombiner()
    .then((c) => ({ n: c.n, positives: c.positives, negatives: c.negatives }))
    .catch((e) => ({ error: (e as Error).message }));
  // Laboratório: no máximo 2 pessoas por dia, as com o teste mais antigo (cada uma ~20–40 s).
  const labs: Record<string, unknown> = {};
  const labRows = must(await db().from("user_models").select("user_id, lab"), "ler laboratórios") as { user_id: string; lab: { ranAt?: string } | null }[];
  const weekAgo = new Date(Date.now() - 7 * 86400000).toISOString();
  const due = labRows
    .filter((r) => !r.lab?.ranAt || r.lab.ranAt < weekAgo)
    .sort((a, b) => (a.lab?.ranAt ?? "").localeCompare(b.lab?.ranAt ?? ""))
    .slice(0, 2);
  for (const r of due) {
    if (Date.now() - started > 150_000) break;
    labs[r.user_id] = await runAndSaveLab(r.user_id)
      .then((l) => ({ status: l.status, baseAuc: l.baseAuc, brakes: l.brakes }))
      .catch((e) => ({ error: (e as Error).message }));
  }
  // "Antes de bombar": mede de novo os ouvintes das faixas recomendadas há mais de 4 semanas.
  const snapshots = await refreshSnapshots().catch((e) => ({ error: (e as Error).message }));
  const tick = await processTick(Math.max(20000, Math.min(60000, 270_000 - (Date.now() - started))), {});
  return Response.json({ users: users.length, report, combiner, labs, snapshots, queue: tick.pending });
}
