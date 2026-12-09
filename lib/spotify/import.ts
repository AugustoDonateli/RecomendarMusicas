// Importa a biblioteca do usuário do Spotify e calcula a afinidade de cada faixa.

import { chunks, db, must } from "@/lib/db/supabase";
import { trackRowFromSpotify, upsertTracks, type TrackRow } from "@/lib/db/catalog";
import { spotify, type Paging, type SpotifyTrack } from "@/lib/spotify/client";
import { createLimiter } from "@/lib/util/limiter";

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
  // Várias páginas ao mesmo tempo (antes era uma por vez): a importação cai de dezenas de
  // segundos para poucos. O cliente do Spotify já espera e tenta de novo se passar do limite (429).
  const limit = createLimiter(25, 6);
  const get = <T>(path: string) => limit(() => spotify<T>(userId, path));
  // Progresso em %: mais ouvidas 0–15, curtidas 15–50, playlists 50–92, salvar 92–97.
  const report = (step: string, pct: number, detail: Record<string, unknown> = {}) => progress(step, { ...detail, pct: Math.round(pct), found: tracks.size });

  // 1) Top músicas de 4 semanas, 6 meses e 1 ano (2 páginas cada) + tocadas recentemente.
  report("top", 2);
  const ranges = ["short_term", "medium_term", "long_term"] as const;
  await Promise.all([
    ...ranges.flatMap((range) =>
      [0, 49].map(async (offset) => {
        const page = await get<Paging<SpotifyTrack>>(`/me/top/tracks?time_range=${range}&limit=50&offset=${offset}`).catch((e) => {
          if (offset === 0) throw e;
          return { items: [], next: null } as Paging<SpotifyTrack>;
        });
        page.items.forEach((t, i) => addHit(t, { source: SOURCE_NAME[range], weight: TOP_WEIGHT[range] * (1 - (offset + i) / 200) }));
      }),
    ),
    get<Paging<{ track: SpotifyTrack; played_at: string }>>(`/me/player/recently-played?limit=50`).then((recent) =>
      recent.items.forEach((it) => addHit(it.track, { source: "recent", weight: 0.55, playedAt: it.played_at })),
    ),
  ]);
  report("top", 15);

  // 2) Curtidas (até 1000, as mais recentes pesam mais): a 1ª página diz o total, o resto vem junto.
  const addSaved = (page: Paging<{ track: SpotifyTrack; added_at: string }>) => {
    for (const it of page.items) {
      const ageDays = (Date.now() - new Date(it.added_at).getTime()) / 86400000;
      addHit(it.track, { source: "saved", weight: 0.35 + 0.3 * Math.exp(-ageDays / 365) });
    }
    return page.items.length;
  };
  const first: Paging<{ track: SpotifyTrack; added_at: string }> = await get(`/me/tracks?limit=50`);
  let saved = addSaved(first);
  const savedTotal = Math.min(1000, first.total ?? (first.next ? 1000 : saved));
  report("saved", 15 + 35 * (saved / Math.max(1, savedTotal)), { count: saved, total: savedTotal });
  const offsets: number[] = [];
  if (first.next) for (let o = 50; o < savedTotal; o += 50) offsets.push(o);
  await Promise.all(
    offsets.map(async (o) => {
      const page = await get<Paging<{ track: SpotifyTrack; added_at: string }>>(`/me/tracks?limit=50&offset=${o}`).catch(() => null);
      if (page) saved += addSaved(page);
      report("saved", 15 + 35 * Math.min(1, saved / Math.max(1, savedTotal)), { count: saved, total: savedTotal });
    }),
  );

  // 3) Playlists próprias ou colaborativas (o Spotify só mostra os itens dessas).
  type Pl = { id: string; name: string; collaborative: boolean; owner: { id: string }; images?: { url: string }[] | null; items?: { total: number }; tracks?: { total: number } };
  report("playlists", 50);
  const firstPl: Paging<Pl> = await get(`/me/playlists?limit=50`);
  const allPl: Pl[] = [...firstPl.items];
  if (firstPl.next) {
    const more = await get<Paging<Pl>>(`/me/playlists?limit=50&offset=50`).catch(() => null);
    if (more) allPl.push(...more.items);
  }
  const playlists = allPl.filter((p) => p && (p.owner?.id === spotifyUserId || p.collaborative)).slice(0, 30);
  const playlistRows: { user_id: string; playlist_id: string; name: string; image_url: string | null; track_count: number }[] = [];
  let plDone = 0;
  type It = { item?: SpotifyTrack; track?: SpotifyTrack };
  await Promise.all(
    playlists.map(async (pl) => {
      const total = Math.min(300, pl.items?.total ?? pl.tracks?.total ?? 300);
      const pages = [];
      for (let o = 0; o < Math.max(total, 1); o += 50) pages.push(o);
      let n = 0;
      await Promise.all(
        pages.map(async (o) => {
          // Playlist (ou página) inacessível: segue a vida.
          const page = await get<Paging<It>>(`/playlists/${pl.id}/items?limit=50&offset=${o}`).catch(() => null);
          page?.items.forEach((it) => addHit(it.item ?? it.track, { source: `playlist:${pl.id}`, weight: 0.4 }));
          n += page?.items.length ?? 0;
        }),
      );
      playlistRows.push({ user_id: userId, playlist_id: pl.id, name: pl.name, image_url: pl.images?.[0]?.url ?? null, track_count: n });
      plDone++;
      report("playlist", 50 + 42 * (plDone / Math.max(1, playlists.length)), { name: pl.name, done: plDone, total: playlists.length });
    }),
  );

  // 5) Salva tudo.
  report("saving", 93, { tracks: tracks.size });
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
