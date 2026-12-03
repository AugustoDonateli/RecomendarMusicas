import type { NextRequest } from "next/server";
import { ndjson, requireUser, route } from "@/lib/api";
import { db, must } from "@/lib/db/supabase";
import { enqueueForTracks } from "@/lib/enrich/queue";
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

export const POST = route(async (req: NextRequest) => {
  const uid = requireUser(req);
  const user = must(await db().from("app_users").select("spotify_id").eq("id", uid).single(), "ler usuário") as { spotify_id: string };
  return ndjson(async (send) => {
    const result = await importLibrary(uid, user.spotify_id, (step, detail) => send({ type: "progress", step, message: STEP_PT[step] ?? step, ...detail }));
    send({ type: "progress", step: "queue", message: "Preparando a análise de cada música…" });
    await enqueueForTracks(result.trackIds, result.affinity);
    send({ type: "done", tracks: result.tracks, playlists: result.playlists });
  });
});
