// Importa a biblioteca do usuário do Spotify e calcula a afinidade de cada faixa.

import { chunks, db, must } from "@/lib/db/supabase";
import { trackRowFromSpotify, upsertTracks, type TrackRow } from "@/lib/db/catalog";
import { spotify, type Paging, type SpotifyTrack } from "@/lib/spotify/client";

export type ImportProgress = (step: string, detail?: Record<string, unknown>) => void;

type Hit = { source: string; weight: number; playedAt?: string };

/** Afinidade combinada estilo "noisy-or": várias fontes fracas somam uma forte. */
export function combineAffinity(hits: Hit[]): number {
  return 1 - hits.reduce((p, h) => p * (1 - Math.min(0.95, h.weight)), 1);
}

const TOP_WEIGHT: Record<string, number> = { short_term: 0.95, medium_term: 0.8, long_term: 0.65 };
const SOURCE_NAME: Record<string, string> = { short_term: "top_short", medium_term: "top_medium", long_term: "top_long" };

export async function importLibrary(userId: string, spotifyUserId: string, progress: ImportProgress = () => {}) {
  const hits = new Map<string, Hit[]>();
  const tracks = new Map<string, TrackRow>();
  const addHit = (t: SpotifyTrack | null | undefined, hit: Hit) => {
    if (!t || !t.id || t.is_local || (t.type && t.type !== "track")) return;
    tracks.set(t.id, trackRowFromSpotify(t));
    const list = hits.get(t.id) ?? [];
    list.push(hit);
    hits.set(t.id, list);
  };

  // 1) Top músicas de 4 semanas, 6 meses e 1 ano.
  for (const range of ["short_term", "medium_term", "long_term"]) {
    progress("top", { range });
    for (const offset of [0, 49]) {
      const page = await spotify<Paging<SpotifyTrack>>(userId, `/me/top/tracks?time_range=${range}&limit=50&offset=${offset}`);
      page.items.forEach((t, i) => addHit(t, { source: SOURCE_NAME[range], weight: TOP_WEIGHT[range] * (1 - (offset + i) / 200) }));
      if (!page.next) break;
    }
  }

  // 2) Tocadas recentemente.
  progress("recent");
  const recent = await spotify<Paging<{ track: SpotifyTrack; played_at: string }>>(userId, `/me/player/recently-played?limit=50`);
  recent.items.forEach((it) => addHit(it.track, { source: "recent", weight: 0.55, playedAt: it.played_at }));

  // 3) Curtidas (até 1000, as mais recentes pesam mais).
  let url: string | null = `/me/tracks?limit=50`;
  let saved = 0;
  while (url && saved < 1000) {
    const page: Paging<{ track: SpotifyTrack; added_at: string }> = await spotify(userId, url);
    for (const it of page.items) {
      const ageDays = (Date.now() - new Date(it.added_at).getTime()) / 86400000;
      addHit(it.track, { source: "saved", weight: 0.35 + 0.3 * Math.exp(-ageDays / 365) });
    }
    saved += page.items.length;
    progress("saved", { count: saved });
    url = page.next;
  }

  // 4) Playlists próprias ou colaborativas (o Spotify só mostra os itens dessas).
  type Pl = { id: string; name: string; collaborative: boolean; owner: { id: string }; images?: { url: string }[] | null; items?: { total: number }; tracks?: { total: number } };
  const playlists: Pl[] = [];
  let plUrl: string | null = `/me/playlists?limit=50`;
  while (plUrl && playlists.length < 100) {
    const page: Paging<Pl> = await spotify(userId, plUrl);
    playlists.push(...page.items.filter((p) => p && (p.owner?.id === spotifyUserId || p.collaborative)));
    plUrl = page.next;
  }
  const playlistRows: { user_id: string; playlist_id: string; name: string; image_url: string | null; track_count: number }[] = [];
  for (const pl of playlists.slice(0, 30)) {
    progress("playlist", { name: pl.name });
    let itemsUrl: string | null = `/playlists/${pl.id}/items?limit=50`;
    let n = 0;
    while (itemsUrl && n < 300) {
      type It = { item?: SpotifyTrack; track?: SpotifyTrack };
      let page: Paging<It>;
      try {
        page = await spotify(userId, itemsUrl);
      } catch {
        break; // playlist inacessível: segue a vida
      }
      page.items.forEach((it) => addHit(it.item ?? it.track, { source: `playlist:${pl.id}`, weight: 0.4 }));
      n += page.items.length;
      itemsUrl = page.next;
    }
    playlistRows.push({ user_id: userId, playlist_id: pl.id, name: pl.name, image_url: pl.images?.[0]?.url ?? null, track_count: n });
  }

  // 5) Salva tudo.
  progress("saving", { tracks: tracks.size });
  await upsertTracks([...tracks.values()]);
  const rows = [...hits.entries()].map(([trackId, list]) => ({
    user_id: userId,
    track_id: trackId,
    sources: [...new Set(list.map((h) => h.source))],
    affinity: combineAffinity(list),
    last_played_at: list.map((h) => h.playedAt).filter(Boolean).sort().pop() ?? null,
  }));
  for (const part of chunks(rows, 500)) {
    must(await db().from("user_tracks").upsert(part, { onConflict: "user_id,track_id" }), "salvar biblioteca");
  }
  must(await db().from("user_playlists").delete().eq("user_id", userId), "limpar playlists");
  if (playlistRows.length) must(await db().from("user_playlists").insert(playlistRows), "salvar playlists");
  must(await db().from("app_users").update({ imported_at: new Date().toISOString() }).eq("id", userId), "marcar importação");

  return { tracks: tracks.size, playlists: playlistRows.length, trackIds: [...tracks.keys()], affinity: new Map(rows.map((r) => [r.track_id, r.affinity])) };
}
