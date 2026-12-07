// Playlist semanal: ver o estado, ligar/desligar e gerar agora.

import type { NextRequest } from "next/server";
import { z } from "zod";
import { HttpError, ndjson, readJson, requireUser, route } from "@/lib/api";
import { getWeekly, refreshWeekly, setWeeklyEnabled } from "@/lib/pipeline/weekly";

export const maxDuration = 300;

export const GET = route(async (req: NextRequest) => getWeekly(requireUser(req)));

const Put = z.object({ enabled: z.boolean() });

export const PUT = route(async (req: NextRequest) => {
  const uid = requireUser(req);
  const parsed = Put.safeParse(await readJson(req));
  if (!parsed.success) throw new HttpError(400, "Pedido inválido.");
  await setWeeklyEnabled(uid, parsed.data.enabled);
  return getWeekly(uid);
});

/** Gera a playlist desta semana agora (com progresso ao vivo). */
export const POST = route(async (req: NextRequest) => {
  const uid = requireUser(req);
  return ndjson(async (send) => {
    const r = await refreshWeekly(uid, (message, pct) => send({ type: "progress", message, pct }));
    send({ type: "result", ...r });
  });
});
