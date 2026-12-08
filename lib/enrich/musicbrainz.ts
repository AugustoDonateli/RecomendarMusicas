// MusicBrainz: ano do PRIMEIRO lançamento (o Spotify às vezes mostra o ano do remaster)
// e, de reserva, a busca de artistas pelo nome.

import { env } from "@/lib/env";
import { createLimiter, fetchJson, isTransientStatus, sleep, TransientError } from "@/lib/util/limiter";
import { normalizeArtist } from "@/lib/util/text";
import type { TagCount } from "@/lib/types";

const limit = createLimiter(0.95, 1); // regra do MusicBrainz: 1 requisição por segundo

export async function firstReleaseYear(isrc: string): Promise<number | null> {
  type R = { recordings?: { "first-release-date"?: string }[] };
  const get = () =>
    limit(() =>
      fetchJson<R>(`https://musicbrainz.org/ws/2/isrc/${encodeURIComponent(isrc)}?fmt=json`, {
        headers: { "User-Agent": env.musicbrainzUserAgent(), Accept: "application/json" },
      }),
    );
  let res = await get();
  // "Servidor ocupado" (503) é comum no MusicBrainz: espera um pouco e tenta de novo uma vez.
  if (isTransientStatus(res.status)) {
    await sleep(1500);
    res = await get();
  }
  if (isTransientStatus(res.status)) throw new TransientError("MusicBrainz", res.status);
  if (!res.ok || !res.data?.recordings) return null; // 404 = ISRC desconhecido
  const years = res.data.recordings
    .map((r) => parseInt((r["first-release-date"] ?? "").slice(0, 4), 10))
    .filter((y) => Number.isFinite(y) && y > 1900);
  return years.length ? Math.min(...years) : null;
}

/**
 * Acha um artista pelo nome (o mais votado com o nome igual) e devolve o MBID e as tags dele.
 * Serve de reserva quando o ListenBrainz não reconhece nenhuma música do artista.
 */
export async function searchArtist(name: string): Promise<{ mbid: string; tags: TagCount[] } | null> {
  type R = { artists?: { id: string; name: string; score?: number; aliases?: { name: string }[]; tags?: { name: string; count: number }[] }[] };
  const q = `artist:"${name.replace(/["\\]/g, " ").trim()}"`;
  const get = () =>
    limit(() =>
      fetchJson<R>(`https://musicbrainz.org/ws/2/artist/?query=${encodeURIComponent(q)}&limit=5&fmt=json`, {
        headers: { "User-Agent": env.musicbrainzUserAgent(), Accept: "application/json" },
      }),
    );
  let res = await get();
  if (isTransientStatus(res.status)) {
    await sleep(1500);
    res = await get();
  }
  if (isTransientStatus(res.status)) throw new TransientError("MusicBrainz", res.status);
  const want = normalizeArtist(name);
  const hit = (res.data?.artists ?? []).find(
    (a) => (a.score ?? 0) >= 80 && (normalizeArtist(a.name) === want || (a.aliases ?? []).some((al) => normalizeArtist(al.name) === want)),
  );
  if (!hit) return null;
  const tags = (hit.tags ?? []).filter((t) => t.count > 0).sort((a, b) => b.count - a.count).slice(0, 30);
  const top = tags[0]?.count || 1;
  return { mbid: hit.id, tags: tags.map((t) => ({ name: t.name.toLowerCase(), count: Math.max(1, Math.round((t.count / top) * 100)) })) };
}
