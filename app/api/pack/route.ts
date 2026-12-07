// Pacote do dia: ver, montar (com progresso) e marcar como aberto.

import type { NextRequest } from "next/server";
import { ndjson, requireUser, route } from "@/lib/api";
import { getPack, makePack, openPack } from "@/lib/pipeline/pack";

export const maxDuration = 300;

export const GET = route(async (req: NextRequest) => getPack(requireUser(req)));

export const POST = route(async (req: NextRequest) => {
  const uid = requireUser(req);
  return ndjson(async (send) => {
    const p = await makePack(uid, (message, pct) => send({ type: "progress", message, pct }));
    send({ type: "result", ...p });
  });
});

export const PUT = route(async (req: NextRequest) => openPack(requireUser(req)));
