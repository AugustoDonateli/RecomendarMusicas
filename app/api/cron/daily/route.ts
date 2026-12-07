import type { NextRequest } from "next/server";
import { db, must } from "@/lib/db/supabase";
import { processTick } from "@/lib/enrich/queue";
import { env } from "@/lib/env";
import { packDay } from "@/lib/pack/rarity";
import { ensureMonthSnapshot, monthOf, prevMonth } from "@/lib/pipeline/monthly";
import { maybeRefreshDossier } from "@/lib/pipeline/dossier";
import { checkSpotifySignals } from "@/lib/spotify/signals";

export const maxDuration = 300;

/**
 * Cron diário (Vercel Cron): sinais do Spotify de todo mundo, dossiês atrasados
 * e um pouco da fila de análise. Protegido pelo CRON_SECRET.
 */
export async function GET(req: NextRequest) {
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
      const s = await checkSpotifySignals(u.id, { force: true });
      const d = await maybeRefreshDossier(u.id);
      // Dia 1º: guarda a foto do mês que acabou (retrospectiva mensal).
      const month = packDay().endsWith("-01") ? await ensureMonthSnapshot(u.id, prevMonth(monthOf())).then((x) => !!x).catch(() => false) : undefined;
      report[u.id] = { ...s, dossier: d, month };
    } catch (e) {
      report[u.id] = { error: (e as Error).message };
    }
  }
  const tick = await processTick(60000, {});
  return Response.json({ users: users.length, report, queue: tick.pending });
}
