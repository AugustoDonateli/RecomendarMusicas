import type { NextRequest } from "next/server";
import { readJson, requireUser, route } from "@/lib/api";
import { usingLastfm } from "@/lib/enrich/community";
import { processTick } from "@/lib/enrich/queue";

export const maxDuration = 60;

/** Um "tick" da análise: trabalha ~40 s e devolve quanto falta. A página chama em loop. */
export const POST = route(async (req: NextRequest) => {
  const uid = requireUser(req);
  const body = await readJson<{ aiSync?: number }>(req).catch(() => ({}) as { aiSync?: number });
  const aiSync = Math.max(0, Math.min(50, Number(body.aiSync ?? 0)));
  const r = await processTick(40000, { aiSync, userId: uid });
  const p = r.pending;
  // Pronto para recomendar: tags e popularidade das faixas e o áudio. No ListenBrainz os artistas vêm
  // junto com as faixas; os que sobram são buscados um por segundo no MusicBrainz e não seguram a
  // entrada (a análise continua em segundo plano e o modelo é refeito no fim).
  const ready = (p.lastfm_track ?? 0) === 0 && (p.audio ?? 0) === 0 && (!usingLastfm() || (p.lastfm_artist ?? 0) === 0);
  return { ...r, ready };
});
