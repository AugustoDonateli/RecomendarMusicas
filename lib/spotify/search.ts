// Resolve (artista, título) → faixa do Spotify, com cache.

import { db } from "@/lib/db/supabase";
import { trackRowFromSpotify, upsertTracks, getTrackRows, type TrackRow } from "@/lib/db/catalog";
import { spotify, type SpotifyTrack } from "@/lib/spotify/client";
import { createLimiter } from "@/lib/util/limiter";
import { normalizeArtist, normalizeTitle, similarity, trackKey } from "@/lib/util/text";

// Buscas no Spotify em paralelo, sem estourar o limite (janela móvel de 30 s).
const searchLimit = createLimiter(8, 4);

export async function resolveTracks(userId: string, items: { artist: string; title: string }[]): Promise<Map<string, TrackRow>> {
  const out = new Map<string, TrackRow>(); // chave = trackKey(artist, title)
  const keys = [...new Set(items.map((i) => trackKey(i.artist, i.title)))];
  const cached = new Map<string, string | null>();
  for (let i = 0; i < keys.length; i += 300) {
    const { data } = await db().from("resolve_cache").select("key, track_id").in("key", keys.slice(i, i + 300));
    (data ?? []).forEach((r: { key: string; track_id: string | null }) => cached.set(r.key, r.track_id));
  }
  const known = await getTrackRows([...cached.values()].filter((v): v is string => !!v));
  for (const [k, id] of cached) if (id && known.has(id)) out.set(k, known.get(id)!);

  const todo = [...new Map(items.filter((i) => !cached.has(trackKey(i.artist, i.title))).map((i) => [trackKey(i.artist, i.title), i])).values()];
  const newRows: TrackRow[] = [];
  const cacheRows: { key: string; track_id: string | null }[] = [];
  await Promise.all(
    todo.map((it) =>
      searchLimit(async () => {
        const key = trackKey(it.artist, it.title);
        const q = `track:${it.title.replace(/"/g, "")} artist:${it.artist.replace(/"/g, "")}`;
        let res: { tracks: { items: SpotifyTrack[] } } | null = null;
        try {
          res = await spotify<{ tracks: { items: SpotifyTrack[] } }>(userId, `/search?type=track&limit=5&q=${encodeURIComponent(q)}`);
        } catch (e) {
          if ((e as { status?: number }).status === 429) throw e;
          return; // falha pontual: tenta de novo numa próxima vez (sem cache)
        }
        const wantA = normalizeArtist(it.artist);
        const wantT = normalizeTitle(it.title);
        let best: SpotifyTrack | null = null;
        let bestScore = 0;
        for (const t of res?.tracks?.items ?? []) {
          const a = Math.max(...t.artists.map((x) => similarity(normalizeArtist(x.name), wantA)));
          const s = similarity(normalizeTitle(t.name), wantT);
          const score = a * 0.5 + s * 0.5;
          if (score > bestScore) {
            bestScore = score;
            best = t;
          }
        }
        if (best && bestScore >= 0.72) {
          const row = trackRowFromSpotify(best);
          newRows.push(row);
          out.set(key, row);
          cacheRows.push({ key, track_id: row.spotify_id });
        } else {
          cacheRows.push({ key, track_id: null });
        }
      }),
    ),
  );
  if (newRows.length) await upsertTracks(newRows);
  if (cacheRows.length) await db().from("resolve_cache").upsert(cacheRows, { onConflict: "key" });
  return out;
}

export async function searchTracks(userId: string, query: string): Promise<TrackRow[]> {
  const res = await spotify<{ tracks: { items: SpotifyTrack[] } }>(userId, `/search?type=track&limit=10&q=${encodeURIComponent(query)}`);
  const rows = (res.tracks?.items ?? []).map(trackRowFromSpotify);
  if (rows.length) await upsertTracks(rows);
  return rows;
}
