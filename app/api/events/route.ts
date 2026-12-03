import { after, type NextRequest } from "next/server";
import { z } from "zod";
import { HttpError, readJson, requireUser, route } from "@/lib/api";
import { maybeRefreshDossier } from "@/lib/pipeline/dossier";
import { recordSignal } from "@/lib/pipeline/learning";
import { SIGNAL_WEIGHTS, type SignalType } from "@/lib/pipeline/signals";

const Event = z.object({
  type: z.enum(Object.keys(SIGNAL_WEIGHTS) as [SignalType, ...SignalType[]]),
  trackId: z.string().min(5).max(40),
  recommendationId: z.string().uuid().nullish(),
  meta: z.record(z.string(), z.unknown()).optional(),
});
const Body = z.union([Event, z.object({ events: z.array(Event).max(50) })]);

/** Sinais do site (play, pulo, 👍, "já conheço", ignorou…). Cada um ensina o modelo na hora. */
export const POST = route(async (req: NextRequest) => {
  const uid = requireUser(req);
  const parsed = Body.safeParse(await readJson(req));
  if (!parsed.success) throw new HttpError(400, "Sinal inválido.");
  const events = "events" in parsed.data ? parsed.data.events : [parsed.data];
  for (const e of events) await recordSignal(uid, e);
  after(() => maybeRefreshDossier(uid).catch((err) => console.error("dossiê", err)));
  return { ok: true, recorded: events.length };
});
