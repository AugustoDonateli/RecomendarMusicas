// Last.fm: tags da comunidade, ouvintes (popularidade) e similares (dado coletivo de milhões de scrobbles).

import { env } from "@/lib/env";
import { createLimiter, fetchJson, isTransientStatus, TransientError } from "@/lib/util/limiter";
import type { TagCount } from "@/lib/types";

const limit = createLimiter(4.5, 4); // o Last.fm pede ~5 req/s no máximo

type LfmError = { error?: number; message?: string };

async function call<T>(params: Record<string, string>): Promise<T | null> {
  const qs = new URLSearchParams({ ...params, api_key: env.lastfmKey(), format: "json", autocorrect: "1" });
  const res = await limit(() => fetchJson<T & LfmError>(`https://ws.audioscrobbler.com/2.0/?${qs}`));
  if (!res.ok || !res.data || (res.data as LfmError).error) {
    const err = res.data as LfmError | null;
    if (err?.error === 6) return null; // "não encontrado"
    // 29 = limite de requisições · 8/11/16 = falha, fora do ar ou erro passageiro do Last.fm
    if (isTransientStatus(res.status) || [8, 11, 16, 29].includes(err?.error ?? 0)) throw new TransientError("Last.fm", err?.error ?? res.status);
    if (err?.error === 10 || err?.error === 26) throw new Error("Last.fm: chave de API inválida");
    return null;
  }
  return res.data;
}

const asArray = <T>(x: T | T[] | undefined): T[] => (x == null ? [] : Array.isArray(x) ? x : [x]);
const num = (x: unknown) => {
  const n = Number(x);
  return Number.isFinite(n) ? n : null;
};

export type LfmTrackInfo = { tags: TagCount[]; listeners: number | null; playcount: number | null; name: string; artist: string };

export async function trackInfo(artist: string, track: string): Promise<LfmTrackInfo | null> {
  type R = { track?: { name: string; artist: { name: string } | string; listeners: string; playcount: string; toptags?: { tag: { name: string }[] | { name: string } } } };
  const r = await call<R>({ method: "track.getInfo", artist, track });
  if (!r?.track) return null;
  const tags = asArray(r.track.toptags?.tag).map((t, i) => ({ name: t.name, count: 100 - i * 15 }));
  const a = r.track.artist;
  return { tags, listeners: num(r.track.listeners), playcount: num(r.track.playcount), name: r.track.name, artist: typeof a === "string" ? a : a.name };
}

export async function trackTopTags(artist: string, track: string): Promise<TagCount[]> {
  type R = { toptags?: { tag: { name: string; count: number | string }[] | { name: string; count: number | string } } };
  const r = await call<R>({ method: "track.getTopTags", artist, track });
  return asArray(r?.toptags?.tag)
    .map((t) => ({ name: t.name, count: Number(t.count) || 0 }))
    .filter((t) => t.count > 0)
    .slice(0, 30);
}

export async function artistTopTags(artist: string): Promise<TagCount[]> {
  type R = { toptags?: { tag: { name: string; count: number | string }[] | { name: string; count: number | string } } };
  const r = await call<R>({ method: "artist.getTopTags", artist });
  return asArray(r?.toptags?.tag)
    .map((t) => ({ name: t.name, count: Number(t.count) || 0 }))
    .filter((t) => t.count > 0)
    .slice(0, 30);
}

export async function artistListeners(artist: string): Promise<number | null> {
  type R = { artist?: { stats?: { listeners: string } } };
  const r = await call<R>({ method: "artist.getInfo", artist });
  return num(r?.artist?.stats?.listeners);
}

export type SimilarTrack = { artist: string; title: string; match: number; playcount: number | null };

export async function similarTracks(artist: string, track: string, max = 30): Promise<SimilarTrack[]> {
  type R = { similartracks?: { track: { name: string; match: number | string; playcount?: number | string; artist: { name: string } }[] } };
  const r = await call<R>({ method: "track.getSimilar", artist, track, limit: String(max) });
  return asArray(r?.similartracks?.track).map((t) => ({ artist: t.artist.name, title: t.name, match: Number(t.match) || 0, playcount: num(t.playcount) }));
}

export async function similarArtists(artist: string, max = 20): Promise<{ name: string; match: number }[]> {
  type R = { similarartists?: { artist: { name: string; match: number | string }[] } };
  const r = await call<R>({ method: "artist.getSimilar", artist, limit: String(max) });
  return asArray(r?.similarartists?.artist).map((a) => ({ name: a.name, match: Number(a.match) || 0 }));
}

export async function artistTopTracks(artist: string, max = 5): Promise<{ title: string; listeners: number | null }[]> {
  type R = { toptracks?: { track: { name: string; listeners?: string }[] } };
  const r = await call<R>({ method: "artist.getTopTracks", artist, limit: String(max) });
  return asArray(r?.toptracks?.track).map((t) => ({ title: t.name, listeners: num(t.listeners) }));
}

export async function tagTopTracks(tag: string, max = 30, page = 1): Promise<{ artist: string; title: string }[]> {
  type R = { tracks?: { track: { name: string; artist: { name: string } }[] } };
  const r = await call<R>({ method: "tag.getTopTracks", tag, limit: String(max), page: String(page) });
  return asArray(r?.tracks?.track).map((t) => ({ artist: t.artist.name, title: t.name }));
}
