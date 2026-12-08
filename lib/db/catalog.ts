// Catálogo global: faixas, features ("cartão") e vetores.

import { chunks, db, inChunks, must, toRealArray } from "@/lib/db/supabase";
import { buildTrackVector, VECTOR_VERSION } from "@/lib/features/trackVector";
import type { SpotifyTrack } from "@/lib/spotify/client";
import type { AiDescriptors, AudioFeatures, TagCount, TrackCard } from "@/lib/types";
import { normalizeArtist } from "@/lib/util/text";

export type TrackRow = {
  spotify_id: string;
  name: string;
  artist_ids: string[];
  artist_names: string[];
  album_name: string | null;
  album_image_url: string | null;
  release_date: string | null;
  duration_ms: number | null;
  isrc: string | null;
};

export type FeatureRow = {
  track_id: string;
  lastfm_tags: TagCount[] | null;
  lastfm_listeners: number | null;
  lastfm_playcount: number | null;
  deezer_rank: number | null;
  release_year: number | null;
  bpm: number | null;
  audio: AudioFeatures | null;
  ai_descriptors: AiDescriptors | null;
  sound: number[] | null;
  vector: number[] | null;
  vector_version: number | null;
  sources: Record<string, string>;
};

export function trackRowFromSpotify(t: SpotifyTrack): TrackRow {
  const images = t.album?.images ?? [];
  const img = images.find((i) => (i.width ?? 0) <= 320 && (i.width ?? 0) >= 200) ?? images[0];
  return {
    spotify_id: t.id,
    name: t.name,
    artist_ids: t.artists.map((a) => a.id),
    artist_names: t.artists.map((a) => a.name),
    album_name: t.album?.name ?? null,
    album_image_url: img?.url ?? null,
    release_date: t.album?.release_date ?? null,
    duration_ms: t.duration_ms ?? null,
    isrc: t.external_ids?.isrc ?? null,
  };
}

export async function upsertTracks(rows: TrackRow[]) {
  const unique = [...new Map(rows.map((r) => [r.spotify_id, r])).values()];
  for (const part of chunks(unique, 500)) {
    must(await db().from("tracks").upsert(part, { onConflict: "spotify_id" }), "salvar faixas");
  }
}

export async function getTrackRows(ids: string[]): Promise<Map<string, TrackRow>> {
  const out = new Map<string, TrackRow>();
  for (const part of inChunks([...new Set(ids)])) {
    const rows = must(await db().from("tracks").select("*").in("spotify_id", part), "ler faixas") as TrackRow[];
    rows.forEach((r) => out.set(r.spotify_id, r));
  }
  return out;
}

export async function getFeatureRows(ids: string[]): Promise<Map<string, FeatureRow>> {
  const out = new Map<string, FeatureRow>();
  for (const part of inChunks([...new Set(ids)])) {
    const rows = must(await db().from("track_features").select("*").in("track_id", part), "ler features") as FeatureRow[];
    rows.forEach((r) => out.set(r.track_id, r));
  }
  return out;
}

export type FeaturePatch = { id: string; patch: Partial<Omit<FeatureRow, "track_id">>; source?: [string, string] };

/**
 * Garante as linhas em track_features e aplica patches parciais — em lote.
 * Antes era uma faixa por vez (ler + gravar = 2 idas ao banco por faixa); agora são poucas
 * idas para o lote inteiro. Linhas com colunas diferentes vão em upserts separados: num upsert
 * em lote, coluna ausente numa linha viraria NULL e apagaria o que já existe.
 */
export async function patchFeaturesMany(items: FeaturePatch[]) {
  if (!items.length) return;
  // Uma faixa repetida no lote: junta os patches (o último vence) e as fontes.
  const merged = new Map<string, { patch: Record<string, unknown>; sources: Record<string, string> }>();
  for (const it of items) {
    const cur = merged.get(it.id) ?? { patch: {}, sources: {} };
    Object.assign(cur.patch, it.patch);
    if (it.source) cur.sources[it.source[0]] = it.source[1];
    merged.set(it.id, cur);
  }
  const ids = [...merged.keys()];
  const existing = new Map<string, Record<string, string>>();
  for (const part of inChunks(ids)) {
    const rows = must(await db().from("track_features").select("track_id, sources").in("track_id", part), "ler fontes") as { track_id: string; sources: Record<string, string> | null }[];
    rows.forEach((r) => existing.set(r.track_id, r.sources ?? {}));
  }
  const now = new Date().toISOString();
  const groups = new Map<string, Record<string, unknown>[]>();
  for (const [id, m] of merged) {
    const row = { track_id: id, ...m.patch, sources: { ...(existing.get(id) ?? {}), ...m.sources }, updated_at: now };
    const shape = Object.keys(row).sort().join(",");
    groups.set(shape, [...(groups.get(shape) ?? []), row]);
  }
  for (const rows of groups.values()) {
    for (const part of chunks(rows, 200)) must(await db().from("track_features").upsert(part, { onConflict: "track_id" }), "salvar features");
  }
}

/** Uma faixa só (atalho para o lote). */
export async function patchFeatures(trackId: string, patch: Partial<Omit<FeatureRow, "track_id">>, source?: [string, string]) {
  await patchFeaturesMany([{ id: trackId, patch, source }]);
}

export type ArtistRow = {
  name_key: string;
  name: string;
  lastfm_tags: TagCount[] | null;
  lastfm_listeners: number | null;
  similar_artists: { name: string; match: number; mbid?: string }[] | null;
  enriched_at: string | null;
};

export async function getArtistRows(names: string[]): Promise<Map<string, ArtistRow>> {
  const keys = [...new Set(names.map(normalizeArtist))];
  const out = new Map<string, ArtistRow>();
  for (const part of inChunks(keys)) {
    const rows = must(await db().from("artists").select("name_key, name, lastfm_tags, lastfm_listeners, similar_artists, enriched_at").in("name_key", part), "ler artistas") as ArtistRow[];
    rows.forEach((r) => out.set(r.name_key, r));
  }
  return out;
}

export function yearFromRelease(release: string | null | undefined): number | null {
  const y = release ? parseInt(release.slice(0, 4), 10) : NaN;
  return Number.isFinite(y) && y > 1900 ? y : null;
}

export function buildCard(track: TrackRow, f: FeatureRow | undefined, artist: ArtistRow | undefined): TrackCard {
  return {
    id: track.spotify_id,
    name: track.name,
    artists: track.artist_names,
    releaseYear: f?.release_year ?? yearFromRelease(track.release_date),
    tags: f?.lastfm_tags ?? null,
    artistTags: artist?.lastfm_tags ?? null,
    listeners: f?.lastfm_listeners ?? null,
    deezerRank: f?.deezer_rank ?? null,
    bpm: f?.bpm ?? null,
    audio: f?.audio ?? null,
    ai: f?.ai_descriptors ?? null,
    sound: f?.sound ?? null,
  };
}

/** Monta os cartões de várias faixas (faixa + features + tags do artista principal). */
export async function getCards(ids: string[]): Promise<Map<string, { track: TrackRow; card: TrackCard; feature?: FeatureRow }>> {
  const tracks = await getTrackRows(ids);
  const features = await getFeatureRows(ids);
  const artists = await getArtistRows([...tracks.values()].map((t) => t.artist_names[0] ?? ""));
  const out = new Map<string, { track: TrackRow; card: TrackCard; feature?: FeatureRow }>();
  for (const [id, track] of tracks) {
    const feature = features.get(id);
    const card = buildCard(track, feature, artists.get(normalizeArtist(track.artist_names[0] ?? "")));
    out.set(id, { track, card, feature });
  }
  return out;
}

/** Recalcula e salva os vetores das faixas indicadas. */
export async function refreshVectors(ids: string[]): Promise<Map<string, number[]>> {
  const cards = await getCards(ids);
  const out = new Map<string, number[]>();
  const rows = [...cards.values()].map(({ track, card }) => {
    const vector = buildTrackVector(card);
    out.set(track.spotify_id, vector);
    return { track_id: track.spotify_id, vector: toRealArray(vector), vector_version: VECTOR_VERSION, updated_at: new Date().toISOString() };
  });
  for (const part of chunks(rows, 200)) {
    must(await db().from("track_features").upsert(part, { onConflict: "track_id" }), "salvar vetores");
  }
  return out;
}

/** Vetores prontos (recalcula os que estão desatualizados). */
export async function getVectors(ids: string[]): Promise<Map<string, number[]>> {
  const features = await getFeatureRows(ids);
  const out = new Map<string, number[]>();
  const stale: string[] = [];
  for (const id of ids) {
    const f = features.get(id);
    if (f?.vector && f.vector_version === VECTOR_VERSION) out.set(id, f.vector);
    else stale.push(id);
  }
  if (stale.length) for (const [id, v] of await refreshVectors(stale)) out.set(id, v);
  return out;
}
