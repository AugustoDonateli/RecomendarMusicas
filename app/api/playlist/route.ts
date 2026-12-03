import type { NextRequest } from "next/server";
import { z } from "zod";
import { HttpError, readJson, requireUser, route } from "@/lib/api";
import { chunks, db, must } from "@/lib/db/supabase";
import { recordSignal } from "@/lib/pipeline/learning";
import { spotify } from "@/lib/spotify/client";

const Body = z.object({
  name: z.string().min(1).max(100),
  description: z.string().max(300).optional(),
  tracks: z.array(z.object({ trackId: z.string(), recommendationId: z.string().uuid().nullish() })).min(1).max(200),
});

/** Cria a playlist no seu Spotify (privada) — e conta como "salvou" para o aprendizado. */
export const POST = route(async (req: NextRequest) => {
  const uid = requireUser(req);
  const parsed = Body.safeParse(await readJson(req));
  if (!parsed.success) throw new HttpError(400, "Pedido inválido.");
  const { name, description, tracks } = parsed.data;
  const created = await spotify<{ id: string; external_urls?: { spotify?: string } }>(uid, "/me/playlists", {
    method: "POST",
    body: JSON.stringify({ name, description: description ?? "Feita pelo RecomendarMúsicas", public: false }),
  });
  for (const part of chunks(tracks, 100)) {
    await spotify(uid, `/playlists/${created.id}/items`, { method: "POST", body: JSON.stringify({ uris: part.map((t) => `spotify:track:${t.trackId}`) }) });
  }
  must(await db().from("exports").insert({ user_id: uid, spotify_playlist_id: created.id, name, track_ids: tracks.map((t) => t.trackId) }), "salvar exportação");
  for (const t of tracks) await recordSignal(uid, { type: "save", trackId: t.trackId, recommendationId: t.recommendationId ?? null, meta: { playlist: created.id } });
  return { playlistId: created.id, url: created.external_urls?.spotify ?? `https://open.spotify.com/playlist/${created.id}` };
});
