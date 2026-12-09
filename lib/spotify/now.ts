// "Continuar a vibe de agora": o que está tocando no Spotify e o que tocou nas últimas horas.

import { trackRowFromSpotify, upsertTracks, type TrackRow } from "@/lib/db/catalog";
import { spotify, type SpotifyTrack } from "@/lib/spotify/client";

type Current = { is_playing?: boolean; item?: SpotifyTrack | null } | null;
type Recent = { items: { played_at: string; track: SpotifyTrack | null }[] } | null;

/** As faixas da "vibe de agora", da mais recente para a mais antiga (no máximo 12). */
export async function nowListening(userId: string, hours = 3): Promise<TrackRow[]> {
  const [current, recent] = await Promise.all([
    spotify<Current>(userId, "/me/player/currently-playing").catch(() => null),
    spotify<Recent>(userId, "/me/player/recently-played?limit=30").catch(() => null),
  ]);
  const since = Date.now() - hours * 3600 * 1000;
  const tracks: SpotifyTrack[] = [];
  if (current?.item && current.item.type !== "episode" && !current.item.is_local) tracks.push(current.item);
  for (const it of recent?.items ?? []) {
    if (it.track && !it.track.is_local && new Date(it.played_at).getTime() >= since) tracks.push(it.track);
  }
  const rows = [...new Map(tracks.filter((t) => t?.id).map((t) => [t.id, trackRowFromSpotify(t)])).values()].slice(0, 12);
  if (rows.length) await upsertTracks(rows);
  return rows;
}
