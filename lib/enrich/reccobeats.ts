// ReccoBeats (sem chave): energia, dançabilidade, valência etc. no estilo dos antigos "audio features".

import type { AudioFeatures } from "@/lib/types";
import { createLimiter, fetchJson, isTransientStatus, TransientError } from "@/lib/util/limiter";

const limit = createLimiter(3, 2);

type Item = AudioFeatures & { href?: string; id?: string };

/** Busca features de até 40 faixas por chamada, pelo ID do Spotify. */
export async function audioFeatures(spotifyIds: string[]): Promise<Map<string, AudioFeatures>> {
  const out = new Map<string, AudioFeatures>();
  for (let i = 0; i < spotifyIds.length; i += 40) {
    const ids = spotifyIds.slice(i, i + 40);
    const res = await limit(() => fetchJson<{ content?: Item[] }>(`https://api.reccobeats.com/v1/audio-features?ids=${ids.join(",")}`, { headers: { Accept: "application/json" } }));
    if (isTransientStatus(res.status)) throw new TransientError("ReccoBeats", res.status);
    for (const it of res.data?.content ?? []) {
      const sid = it.href?.split("/track/")[1]?.split("?")[0];
      if (!sid) continue;
      out.set(sid, {
        energy: it.energy,
        valence: it.valence,
        danceability: it.danceability,
        acousticness: it.acousticness,
        instrumentalness: it.instrumentalness,
        speechiness: it.speechiness,
        tempo: it.tempo,
      });
    }
  }
  return out;
}
