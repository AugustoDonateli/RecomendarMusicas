// MusicBrainz: ano do PRIMEIRO lançamento (o Spotify às vezes mostra o ano do remaster).

import { env } from "@/lib/env";
import { createLimiter, fetchJson } from "@/lib/util/limiter";

const limit = createLimiter(0.95, 1); // regra do MusicBrainz: 1 requisição por segundo

export async function firstReleaseYear(isrc: string): Promise<number | null> {
  type R = { recordings?: { "first-release-date"?: string }[] };
  const res = await limit(() =>
    fetchJson<R>(`https://musicbrainz.org/ws/2/isrc/${encodeURIComponent(isrc)}?fmt=json`, {
      headers: { "User-Agent": env.musicbrainzUserAgent(), Accept: "application/json" },
    }),
  );
  if (!res.ok || !res.data?.recordings) return null;
  const years = res.data.recordings
    .map((r) => parseInt((r["first-release-date"] ?? "").slice(0, 4), 10))
    .filter((y) => Number.isFinite(y) && y > 1900);
  return years.length ? Math.min(...years) : null;
}
