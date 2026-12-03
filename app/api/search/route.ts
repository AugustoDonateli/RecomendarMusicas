import type { NextRequest } from "next/server";
import { requireUser, route } from "@/lib/api";
import { searchTracks } from "@/lib/spotify/search";

export const GET = route(async (req: NextRequest) => {
  const uid = requireUser(req);
  const q = (req.nextUrl.searchParams.get("q") ?? "").trim();
  if (q.length < 2) return { tracks: [] };
  const rows = await searchTracks(uid, q.slice(0, 100));
  return {
    tracks: rows.map((t) => ({ id: t.spotify_id, name: t.name, artists: t.artist_names, image: t.album_image_url, year: t.release_date?.slice(0, 4) ?? null })),
  };
});
