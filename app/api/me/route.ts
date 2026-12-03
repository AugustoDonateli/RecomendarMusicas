import { after, NextResponse, type NextRequest } from "next/server";
import { requireUser, route } from "@/lib/api";
import { db, must } from "@/lib/db/supabase";
import { env } from "@/lib/env";
import { deleteUserData, loadModel } from "@/lib/pipeline/learning";
import { SESSION_COOKIE } from "@/lib/session";
import { checkSpotifySignals } from "@/lib/spotify/signals";

export const GET = route(async (req: NextRequest) => {
  const uid = requireUser(req);
  const user = must(await db().from("app_users").select("id, display_name, image_url, imported_at, created_at").eq("id", uid).maybeSingle(), "ler usuário") as {
    id: string;
    display_name: string;
    image_url: string | null;
    imported_at: string | null;
  } | null;
  if (!user) return Response.json({ error: "Usuário não encontrado. Entre de novo." }, { status: 401 });

  const [{ count: tracks }, playlists, model, { count: events }] = await Promise.all([
    db().from("user_tracks").select("track_id", { count: "exact", head: true }).eq("user_id", uid),
    db().from("user_playlists").select("playlist_id, name, image_url, track_count").eq("user_id", uid).order("track_count", { ascending: false }),
    loadModel(uid),
    db().from("events").select("id", { count: "exact", head: true }).eq("user_id", uid),
  ]);

  // A cada visita: confere o que você fez no Spotify desde a última vez (sutil, no fundo).
  if (user.imported_at) after(() => checkSpotifySignals(uid).catch((e) => console.error("sinais", e)));
  await db().from("app_users").update({ last_seen_at: new Date().toISOString() }).eq("id", uid);

  return {
    user: { id: user.id, name: user.display_name, image: user.image_url, importedAt: user.imported_at },
    tracks: tracks ?? 0,
    events: events ?? 0,
    playlists: (playlists.data ?? []).map((p) => ({ id: p.playlist_id, name: p.name, image: p.image_url, tracks: p.track_count })),
    clusters: (model?.clusters ?? []).map((c) => ({ id: c.id, name: c.name ?? c.label, label: c.label, size: c.size })),
    modelReady: !!model,
    ai: env.hasAnthropic(),
  };
});

/** Apaga todos os seus dados do site. */
export const DELETE = route(async (req: NextRequest) => {
  const uid = requireUser(req);
  await deleteUserData(uid);
  const res = NextResponse.json({ ok: true });
  res.cookies.delete(SESSION_COOKIE);
  return res;
});
