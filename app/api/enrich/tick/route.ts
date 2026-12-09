import type { NextRequest } from "next/server";
import { readJson, requireUser, route } from "@/lib/api";
import { usingLastfm } from "@/lib/enrich/community";
import { processTick, queueCounts } from "@/lib/enrich/queue";

export const maxDuration = 60;

/** Um "tick" da análise: trabalha ~40 s e devolve quanto falta. A página chama em loop. */
export const POST = route(async (req: NextRequest) => {
  const uid = requireUser(req);
  const body = await readJson<{ aiSync?: number }>(req).catch(() => ({}) as { aiSync?: number });
  const aiSync = Math.max(0, Math.min(50, Number(body.aiSync ?? 0)));
  const r = await processTick(40000, { aiSync, userId: uid });
  return { ...r, ready: isReady(r.pending) };
});

/** Só o andamento (para uma segunda aba mostrar o progresso sem processar nada em dobro). */
export const GET = route(async (req: NextRequest) => {
  requireUser(req);
  const pending = await queueCounts();
  return { processed: 0, pending, batchesInFlight: 0, done: Object.values(pending).every((c) => c === 0), ready: isReady(pending) };
});

// Pronto para recomendar: tags e popularidade das faixas e o áudio. No ListenBrainz os artistas vêm
// junto com as faixas; os que sobram são buscados um por segundo no MusicBrainz e não seguram a
// entrada (a análise continua em segundo plano e o modelo é refeito no fim).
function isReady(p: Record<string, number>) {
  return (p.lastfm_track ?? 0) === 0 && (p.audio ?? 0) === 0 && (!usingLastfm() || (p.lastfm_artist ?? 0) === 0);
}
