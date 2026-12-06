// Deezer (API pública, sem chave): BPM, popularidade (rank), data e artistas relacionados.

import { createLimiter, fetchJson, isTransientStatus, TransientError } from "@/lib/util/limiter";

const limit = createLimiter(8, 5); // limite do Deezer: 50 requisições a cada 5 s

type DzError = { error?: { code: number; message: string } };

async function dz<T>(path: string): Promise<T | null> {
  const res = await limit(() => fetchJson<T & DzError>(`https://api.deezer.com${path}`));
  if (isTransientStatus(res.status)) throw new TransientError("Deezer", res.status);
  const code = (res.data as DzError | null)?.error?.code;
  // 4 = limite de requisições, 700 = serviço ocupado. (800 = "não encontrado".)
  if (code === 4 || code === 700) throw new TransientError("Deezer", `erro ${code}`);
  if (!res.ok || !res.data || code) return null;
  return res.data;
}

export type DeezerTrack = { bpm: number | null; rank: number | null; releaseDate: string | null; artistId: number | null };

export async function trackByIsrc(isrc: string): Promise<DeezerTrack | null> {
  type R = { bpm?: number; rank?: number; release_date?: string; artist?: { id: number } };
  const r = await dz<R>(`/track/isrc:${encodeURIComponent(isrc)}`);
  if (!r) return null;
  return {
    bpm: r.bpm && r.bpm > 0 ? r.bpm : null,
    rank: r.rank && r.rank > 0 ? r.rank : null,
    releaseDate: r.release_date && !r.release_date.startsWith("0000") ? r.release_date : null,
    artistId: r.artist?.id ?? null,
  };
}

export async function searchArtistId(name: string): Promise<number | null> {
  type R = { data?: { id: number; name: string }[] };
  const r = await dz<R>(`/search/artist?q=${encodeURIComponent(name)}&limit=1`);
  return r?.data?.[0]?.id ?? null;
}

export async function relatedArtists(id: number, max = 12): Promise<string[]> {
  type R = { data?: { name: string }[] };
  const r = await dz<R>(`/artist/${id}/related?limit=${max}`);
  return (r?.data ?? []).map((a) => a.name);
}

export async function artistTop(id: number, max = 3): Promise<{ title: string; artist: string }[]> {
  type R = { data?: { title: string; artist: { name: string } }[] };
  const r = await dz<R>(`/artist/${id}/top?limit=${max}`);
  return (r?.data ?? []).map((t) => ({ title: t.title, artist: t.artist.name }));
}
