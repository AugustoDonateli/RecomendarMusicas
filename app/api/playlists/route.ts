import type { NextRequest } from "next/server";
import { requireUser, route } from "@/lib/api";
import { db, must } from "@/lib/db/supabase";
import { syncPlaylists } from "@/lib/spotify/playlists";

export const maxDuration = 60;

/**
 * Confere suas playlists no Spotify e traz as novas ou editadas desde a importação.
 * `min` (segundos): não confere de novo se a última conferência foi há menos que isso.
 */
export const POST = route(async (req: NextRequest) => {
  const uid = requireUser(req);
  const min = Math.min(3600, Math.max(10, Number(req.nextUrl.searchParams.get("min")) || 600));
  const sync = await syncPlaylists(uid, { minIntervalMs: min * 1000 });
  const rows = must(
    await db().from("user_playlists").select("playlist_id, name, image_url, track_count").eq("user_id", uid).order("track_count", { ascending: false }),
    "ler playlists",
  ) as { playlist_id: string; name: string; image_url: string | null; track_count: number }[];
  return { sync, playlists: rows.map((p) => ({ id: p.playlist_id, name: p.name, image: p.image_url, tracks: p.track_count })) };
});
