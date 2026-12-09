import type { NextRequest } from "next/server";
import { requireUser, route } from "@/lib/api";
import { db, must } from "@/lib/db/supabase";
import { enqueueForTracks } from "@/lib/enrich/queue";
import { latestJob, publicJob, startJob } from "@/lib/jobs";
import { importLibrary } from "@/lib/spotify/import";

export const maxDuration = 300;

const STEP_PT: Record<string, string> = {
  top: "Lendo suas mais ouvidas",
  recent: "Lendo o que você ouviu por último",
  saved: "Lendo suas músicas curtidas",
  playlists: "Lendo suas playlists",
  playlist: "Lendo playlist",
  saving: "Salvando sua biblioteca",
};

/** Começa a importação no servidor (ou devolve a que já está andando). A página acompanha por /api/jobs. */
export const POST = route(async (req: NextRequest) => {
  const uid = requireUser(req);
  const user = must(await db().from("app_users").select("spotify_id").eq("id", uid).single(), "ler usuário") as { spotify_id: string };
  const { job } = await startJob(uid, "import", null, async (report) => {
    const result = await importLibrary(uid, user.spotify_id, (step, detail) => {
      const d = detail ?? {};
      report(`${STEP_PT[step] ?? step}${d.name ? `: ${d.name}` : ""}`, Number(d.pct ?? 0), { step, ...d });
    });
    report("Preparando a análise de cada música…", 97, { step: "queue", found: result.tracks, playlists: result.playlists });
    await enqueueForTracks(result.trackIds, result.affinity);
    return { tracks: result.tracks, playlists: result.playlists };
  });
  return { job: publicJob(job) };
});

/** A importação mais recente (para retomar o acompanhamento depois de recarregar). */
export const GET = route(async (req: NextRequest) => {
  const uid = requireUser(req);
  return { job: publicJob(await latestJob(uid, "import")) };
});
