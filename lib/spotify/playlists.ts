// Confere suas playlists no Spotify depois da importação e traz só as novas ou que mudaram
// (o snapshot_id muda a cada edição). Barato: 1 ou 2 chamadas quando nada mudou.

import { chunks, db, missingColumn, must } from "@/lib/db/supabase";
import { trackRowFromSpotify, upsertTracks, type TrackRow } from "@/lib/db/catalog";
import { enqueueForTracks } from "@/lib/enrich/queue";
import { spotify } from "@/lib/spotify/client";
import { listOwnPlaylists, playlistTotal, playlistTracks, PLAYLIST_WEIGHT, siteMadePlaylists, type Get, type SpotifyPlaylist } from "@/lib/spotify/import";
import { createLimiter } from "@/lib/util/limiter";

export type PlaylistSync = { skipped: boolean; added: { id: string; name: string }[]; changed: number; removed: number; newTracks: number };

type Stored = { playlist_id: string; snapshot_id?: string | null; track_count: number };
type Fetched = { pl: SpotifyPlaylist; ids: Set<string>; count: number };

/**
 * Mudou desde a última leitura? Usa o snapshot_id; sem ele (resposta antiga ou banco sem a migração 0005,
 * `stored.snapshot_id` undefined), compara o total de faixas — pega playlist nova e faixas postas ou tiradas.
 */
export function playlistChanged(pl: SpotifyPlaylist, stored: Stored | undefined): boolean {
  if (!stored) return true;
  if (pl.snapshot_id && stored.snapshot_id !== undefined) return stored.snapshot_id !== pl.snapshot_id;
  return stored.track_count !== playlistTotal(pl);
}

// Banco sem a migração 0005: sem coluna pra lembrar a última conferência, o intervalo mínimo fica na memória
// (vale enquanto a mesma instância do servidor estiver de pé; o pior caso é conferir de novo, que é barato).
const lastSyncInMemory = new Map<string, number>();

/**
 * Soma ou tira a fonte "playlist:<id>" de cada faixa, com a mesma conta da importação
 * (noisy-or: tirar desfaz exatamente o que pôr fez). Devolve só as linhas que mudaram.
 */
export function mergePlaylistSources(
  current: Map<string, { sources: string[]; affinity: number }>,
  wanted: Map<string, Set<string>>,
  ids: Iterable<string>,
): { trackId: string; sources: string[]; affinity: number; isNew: boolean }[] {
  const out: { trackId: string; sources: string[]; affinity: number; isNew: boolean }[] = [];
  for (const id of ids) {
    const cur = current.get(id);
    let sources = [...(cur?.sources ?? [])];
    let a = cur?.affinity ?? 0;
    let touched = false;
    for (const [src, members] of wanted) {
      const had = sources.includes(src);
      if (members.has(id) && !had) {
        sources.push(src);
        a = 1 - (1 - a) * (1 - PLAYLIST_WEIGHT);
        touched = true;
      } else if (!members.has(id) && had) {
        sources = sources.filter((s) => s !== src);
        a = Math.max(0, 1 - (1 - a) / (1 - PLAYLIST_WEIGHT));
        touched = true;
      }
    }
    if (touched) out.push({ trackId: id, sources, affinity: Math.round(a * 1e4) / 1e4, isNew: !cur });
  }
  return out;
}

export async function syncPlaylists(userId: string, opts: { minIntervalMs?: number } = {}): Promise<PlaylistSync> {
  const result: PlaylistSync = { skipped: false, added: [], changed: 0, removed: 0, newTracks: 0 };
  type UserRow = { spotify_id: string; imported_at: string | null; playlists_synced_at?: string | null };
  let res = await db().from("app_users").select("spotify_id, imported_at, playlists_synced_at").eq("id", userId).single();
  // Banco sem a migração 0005 (sem snapshot_id e sem playlists_synced_at): funciona comparando o total de faixas.
  const legacy = missingColumn(res.error);
  if (legacy) res = await db().from("app_users").select("spotify_id, imported_at").eq("id", userId).single();
  const user = must(res, "ler usuário") as UserRow;
  // Sem importação ainda: ela mesma vai ler tudo.
  if (!user.imported_at) return { ...result, skipped: true };
  const min = opts.minIntervalMs ?? 0;
  const last = legacy ? lastSyncInMemory.get(userId) : user.playlists_synced_at ? new Date(user.playlists_synced_at).getTime() : undefined;
  if (min && last && Date.now() - last < min) return { ...result, skipped: true };
  if (legacy) lastSyncInMemory.set(userId, Date.now());
  else must(await db().from("app_users").update({ playlists_synced_at: new Date().toISOString() }).eq("id", userId), "marcar conferência");

  const limit = createLimiter(25, 6);
  const get: Get = <T>(path: string) => limit(() => spotify<T>(userId, path));
  const skip = await siteMadePlaylists(userId);
  const listed = await listOwnPlaylists(get, user.spotify_id, skip);
  const storedCols: string = legacy ? "playlist_id, track_count" : "playlist_id, snapshot_id, track_count";
  const stored = must(await db().from("user_playlists").select(storedCols).eq("user_id", userId), "ler playlists") as unknown as Stored[];
  const prev = new Map(stored.map((r) => [r.playlist_id, r]));

  // Só as novas ou editadas. Uma que não veio inteira fica para a próxima (o snapshot antigo continua).
  const tracks = new Map<string, TrackRow>();
  const fetched = new Map<string, Fetched>();
  await Promise.all(
    listed
      .filter((pl) => playlistChanged(pl, prev.get(pl.id)))
      .map(async (pl) => {
        const r = await playlistTracks(get, pl);
        if (!r.complete) return;
        r.tracks.forEach((t) => tracks.set(t.id, trackRowFromSpotify(t)));
        fetched.set(pl.id, { pl, ids: new Set(r.tracks.map((t) => t.id)), count: r.count });
      }),
  );

  // A semanal, se entrou numa importação antiga, deixa de contar como gosto.
  const unwanted = stored.filter((s) => skip.has(s.playlist_id)).map((s) => s.playlist_id);
  if (fetched.size || unwanted.length) {
    await upsertTracks([...tracks.values()]);
    const wanted = new Map([
      ...[...fetched.values()].map((f) => [`playlist:${f.pl.id}`, f.ids] as const),
      ...unwanted.map((id) => [`playlist:${id}`, new Set<string>()] as const),
    ]);
    // Faixas que entram (as da playlist) e que podem sair (as que estavam nela antes).
    const ids = new Set(tracks.keys());
    for (const src of wanted.keys()) {
      const had = must(await db().from("user_tracks").select("track_id").eq("user_id", userId).contains("sources", [src]), "ler faixas da playlist") as { track_id: string }[];
      had.forEach((h) => ids.add(h.track_id));
    }
    const current = new Map<string, { sources: string[]; affinity: number }>();
    for (const part of chunks([...ids], 300)) {
      const rows = must(await db().from("user_tracks").select("track_id, sources, affinity").eq("user_id", userId).in("track_id", part), "ler biblioteca") as {
        track_id: string;
        sources: string[] | null;
        affinity: number;
      }[];
      rows.forEach((r) => current.set(r.track_id, { sources: r.sources ?? [], affinity: r.affinity }));
    }
    const changes = mergePlaylistSources(current, wanted, ids);
    for (const part of chunks(changes, 500)) {
      must(
        await db()
          .from("user_tracks")
          .upsert(
            part.map((c) => ({ user_id: userId, track_id: c.trackId, sources: c.sources, affinity: c.affinity })),
            { onConflict: "user_id,track_id" },
          ),
        "salvar biblioteca",
      );
    }
    const fresh = changes.filter((c) => c.isNew).map((c) => c.trackId);
    // As faixas novas entram na fila de análise (a de sempre: o modelo é refeito quando ela termina).
    if (fresh.length) await enqueueForTracks(fresh, new Map(fresh.map((id) => [id, PLAYLIST_WEIGHT])));
    result.newTracks = fresh.length;
  }

  // Lista de playlists: nome e capa de todas; total e snapshot só das que vieram inteiras.
  const rows = listed.flatMap((pl) => {
    const f = fetched.get(pl.id);
    const s = prev.get(pl.id);
    if (!f && !s) return []; // nova, mas não veio inteira: tenta na próxima
    return [{
      user_id: userId,
      playlist_id: pl.id,
      name: pl.name,
      image_url: pl.images?.[0]?.url ?? null,
      track_count: f ? f.count : s!.track_count,
      ...(legacy ? {} : { snapshot_id: f ? (pl.snapshot_id ?? null) : (s!.snapshot_id ?? null) }),
    }];
  });
  if (rows.length) must(await db().from("user_playlists").upsert(rows, { onConflict: "user_id,playlist_id" }), "salvar playlists");
  const gone = stored.filter((s) => !listed.some((pl) => pl.id === s.playlist_id)).map((s) => s.playlist_id);
  if (gone.length) must(await db().from("user_playlists").delete().eq("user_id", userId).in("playlist_id", gone), "tirar playlists apagadas");

  result.added = [...fetched.values()].filter((f) => !prev.has(f.pl.id)).map((f) => ({ id: f.pl.id, name: f.pl.name }));
  result.changed = [...fetched.keys()].filter((id) => prev.has(id)).length;
  result.removed = gone.length;
  return result;
}
