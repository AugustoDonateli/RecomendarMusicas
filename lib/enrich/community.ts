// A "comunidade": tags, popularidade e músicas e artistas parecidos, tirados das escutas de muita
// gente. Com a chave do Last.fm (paga desde dez/2026, no plano Pro), usa o Last.fm. Sem ela, usa o
// ListenBrainz, que é grátis e não pede chave. O resto do site não precisa saber qual está em uso.

import { env } from "@/lib/env";
import * as lastfm from "@/lib/enrich/lastfm";
import * as lb from "@/lib/enrich/listenbrainz";
import { searchArtist } from "@/lib/enrich/musicbrainz";
import { artistTop, searchArtistId } from "@/lib/enrich/deezer";
import type { TagCount } from "@/lib/types";
import { normalizeArtist } from "@/lib/util/text";

export const usingLastfm = () => env.hasLastfm();
export const communitySource = () => (usingLastfm() ? "Last.fm" : "ListenBrainz");

/** Resultado em lote: `null` = a fonte não conhece; `errors` = falhou (tenta de novo depois). */
export type Outcome<T> = { results: Map<string, T | null>; errors: Map<string, unknown> };

export type ArtistCommunity = { tags: TagCount[]; listeners: number | null };
export type TrackCommunity = {
  tags: TagCount[];
  listeners: number | null;
  playcount: number | null;
  /** O artista principal, quando a fonte já o devolve junto (ListenBrainz): poupa uma busca. */
  artist?: ArtistCommunity & { name: string };
};

// ── Enriquecimento ──────────────────────────────────────────────────

/** Tags e popularidade de várias faixas. `deep` = vale gastar uma chamada a mais por mais tags. */
export async function tracksCommunity(items: { id: string; artists: string[]; title: string; deep?: boolean }[]): Promise<Outcome<TrackCommunity>> {
  const results = new Map<string, TrackCommunity | null>();
  const errors = new Map<string, unknown>();
  if (!items.length) return { results, errors };

  if (usingLastfm()) {
    await Promise.all(
      items.map(async (it) => {
        try {
          const artist = it.artists[0] ?? "";
          const info = await lastfm.trackInfo(artist, it.title);
          let tags = info?.tags ?? [];
          if (it.deep && tags.length < 4) {
            const more = await lastfm.trackTopTags(artist, it.title);
            if (more.length) tags = more;
          }
          results.set(it.id, info || tags.length ? { tags, listeners: info?.listeners ?? null, playcount: info?.playcount ?? null } : null);
        } catch (e) {
          errors.set(it.id, e);
        }
      }),
    );
    return { results, errors };
  }

  try {
    const matches = await lb.matchRecordings(items);
    const mbids = matches.flatMap((m) => (m ? [m.mbid] : []));
    const artistMbids = [...new Set(matches.flatMap((m) => (m?.artistMbids[0] ? [m.artistMbids[0]] : [])))];
    const [meta, pop, artistPop] = await Promise.all([lb.recordingMeta(mbids), lb.recordingPopularity(mbids), lb.artistPopularity(artistMbids)]);
    items.forEach((it, i) => {
      const m = matches[i];
      if (!m) return results.set(it.id, null);
      const md = meta.get(m.mbid);
      const p = pop.get(m.mbid);
      const a = m.artistMbids[0];
      results.set(it.id, {
        tags: md?.tags ?? [],
        listeners: p?.listeners ?? null,
        playcount: p?.plays ?? null,
        artist: a && it.artists[0] ? { name: it.artists[0], tags: md?.artistTags ?? [], listeners: artistPop.get(a)?.listeners ?? null } : undefined,
      });
    });
  } catch (e) {
    for (const it of items) errors.set(it.id, e);
  }
  return { results, errors };
}

/** Tags e ouvintes de artistas, pelo nome. (No ListenBrainz, só os que as faixas não trouxeram.) */
export async function artistsCommunity(names: string[]): Promise<Outcome<ArtistCommunity>> {
  const results = new Map<string, ArtistCommunity | null>();
  const errors = new Map<string, unknown>();
  if (!names.length) return { results, errors };

  if (usingLastfm()) {
    await Promise.all(
      names.map(async (name) => {
        try {
          const [tags, listeners] = await Promise.all([lastfm.artistTopTags(name), lastfm.artistListeners(name)]);
          results.set(name, { tags, listeners });
        } catch (e) {
          errors.set(name, e);
        }
      }),
    );
    return { results, errors };
  }

  // Busca no MusicBrainz (1 por segundo) e pega os ouvintes no ListenBrainz, em lote.
  const found = new Map<string, { mbid: string; tags: TagCount[] }>();
  for (const name of names) {
    try {
      const hit = await searchArtist(name);
      if (hit) found.set(name, hit);
      else results.set(name, null);
    } catch (e) {
      errors.set(name, e);
    }
  }
  try {
    const pop = found.size ? await lb.artistPopularity([...found.values()].map((f) => f.mbid)) : new Map<string, lb.LbPopularity>();
    for (const [name, f] of found) results.set(name, { tags: f.tags, listeners: pop.get(f.mbid)?.listeners ?? null });
  } catch {
    for (const [name, f] of found) results.set(name, { tags: f.tags, listeners: null });
  }
  return { results, errors };
}

// ── Candidatas ──────────────────────────────────────────────────────

export type SimilarTrack = { artist: string; title: string; match: number; mbid?: string };
export type SimilarArtist = { name: string; match: number; mbid?: string };

/** Faixas parecidas com cada semente (uma lista por semente; lista vazia se a fonte não conhece). */
export async function similarTracksFor(seeds: { artists: string[]; title: string; mbid?: string }[], max: number): Promise<SimilarTrack[][]> {
  if (usingLastfm()) return Promise.all(seeds.map((s) => lastfm.similarTracks(s.artists[0] ?? "", s.title, max).catch(() => [])));
  const mbids: (string | null)[] = seeds.map((s) => s.mbid ?? null);
  const need = seeds.flatMap((s, i) => (s.mbid ? [] : [i]));
  if (need.length) {
    const matches = await lb.matchRecordings(need.map((i) => seeds[i])).catch(() => need.map(() => null));
    need.forEach((i, k) => (mbids[i] = matches[k]?.mbid ?? null));
  }
  return Promise.all(mbids.map((m) => (m ? lb.similarRecordings(m, max).catch(() => []) : Promise.resolve([]))));
}

/** Artistas parecidos com cada um (uma lista por artista). `title` = uma música dele, ajuda a achá-lo. */
export async function similarArtistsFor(items: { name: string; title?: string; mbid?: string }[], max = 25): Promise<SimilarArtist[][]> {
  if (usingLastfm()) return Promise.all(items.map((it) => lastfm.similarArtists(it.name, max).catch(() => [])));
  const mbids = await artistMbids(items);
  return Promise.all(mbids.map((m) => (m ? lb.similarArtists(m, max).catch(() => []) : Promise.resolve([]))));
}

async function artistMbids(items: { name: string; title?: string; mbid?: string }[]): Promise<(string | null)[]> {
  const out: (string | null)[] = items.map((it) => it.mbid ?? null);
  // 1) Por uma música conhecida do artista: rápido e em lote.
  const byTitle = items.flatMap((it, i) => (!out[i] && it.title ? [i] : []));
  if (byTitle.length) {
    const m = await lb.matchRecordings(byTitle.map((i) => ({ artists: [items[i].name], title: items[i].title! }))).catch(() => []);
    byTitle.forEach((i, k) => (out[i] = m[k]?.artistMbids[0] ?? null));
  }
  // 2) Reserva: busca pelo nome no MusicBrainz (1 por segundo).
  for (let i = 0; i < items.length; i++) {
    if (!out[i]) out[i] = (await searchArtist(items[i].name).catch(() => null))?.mbid ?? null;
  }
  return out;
}

/** As faixas mais conhecidas de um artista. */
export async function artistTopTracks(name: string, max = 5): Promise<{ title: string }[]> {
  if (usingLastfm()) return lastfm.artistTopTracks(name, max);
  // O top do artista no ListenBrainz é enorme (milhares de faixas por chamada): o do Deezer é leve.
  const id = await searchArtistId(name);
  if (!id) return [];
  const want = normalizeArtist(name);
  return (await artistTop(id, max)).filter((t) => normalizeArtist(t.artist) === want).map((t) => ({ title: t.title }));
}

/** Faixas com uma tag. `page` maior = menos conhecidas. */
export async function tagTopTracks(tag: string, max = 30, page = 1): Promise<{ artist: string; title: string }[]> {
  if (usingLastfm()) return lastfm.tagTopTracks(tag, max, page);
  return lb.tagRecordings(tag, max, page);
}
