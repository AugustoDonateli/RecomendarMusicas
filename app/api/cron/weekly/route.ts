import type { NextRequest } from "next/server";
import { db, must } from "@/lib/db/supabase";
import { env } from "@/lib/env";
import { refreshWeekly, weeklyDue } from "@/lib/pipeline/weekly";

export const maxDuration = 300;

/** Depois disso não começa outra pessoa (cada playlist leva ~1 min); quem ficou pra trás sai amanhã. */
const START_BUDGET_MS = 170_000;

/**
 * Cron diário: renova a playlist semanal de quem ligou e já está na hora (6,5 dias desde a última).
 * Protegido pelo CRON_SECRET.
 */
export async function GET(req: NextRequest) {
  const secret = env.cronSecret();
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ error: "não autorizado" }, { status: 401 });
  }
  const t0 = Date.now();
  const users = must(await db().from("app_users").select("id, weekly_enabled, weekly_at").eq("weekly_enabled", true), "ler usuários") as {
    id: string;
    weekly_enabled: boolean;
    weekly_at: string | null;
  }[];
  const due = users.filter((u) => weeklyDue({ enabled: u.weekly_enabled, updatedAt: u.weekly_at })).sort((a, b) => (a.weekly_at ?? "").localeCompare(b.weekly_at ?? ""));
  const report: Record<string, unknown> = {};
  for (const u of due) {
    if (Date.now() - t0 > START_BUDGET_MS) {
      report[u.id] = "amanhã";
      continue;
    }
    try {
      const r = await refreshWeekly(u.id);
      report[u.id] = { tracks: r.tracks, removed: r.removed };
    } catch (e) {
      report[u.id] = { error: (e as Error).message };
    }
  }
  return Response.json({ enabled: users.length, due: due.length, report });
}
