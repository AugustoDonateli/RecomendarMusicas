// Prévia de 30 s de uma faixa (Deezer). Os links das prévias expiram, então são buscados na hora.

import type { NextRequest } from "next/server";
import { HttpError, requireUser, route } from "@/lib/api";
import { getTrackRows } from "@/lib/db/catalog";
import { trackWithPreview } from "@/lib/enrich/deezer";

const cache = new Map<string, { url: string | null; at: number }>();
const TTL_MS = 20 * 60 * 1000;

export const GET = route(async (req: NextRequest) => {
  requireUser(req);
  const id = req.nextUrl.searchParams.get("trackId") ?? "";
  if (!/^[A-Za-z0-9]{22}$/.test(id)) throw new HttpError(400, "Faixa inválida.");
  const hit = cache.get(id);
  if (hit && Date.now() - hit.at < TTL_MS) return { url: hit.url };
  const t = (await getTrackRows([id])).get(id);
  if (!t) throw new HttpError(404, "Faixa não encontrada.");
  const url = (await trackWithPreview(t))?.preview ?? null;
  cache.set(id, { url, at: Date.now() });
  if (cache.size > 2000) cache.delete(cache.keys().next().value!);
  return { url };
});
