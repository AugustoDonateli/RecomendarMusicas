import { after, type NextRequest } from "next/server";
import { z } from "zod";
import { HttpError, readJson, requireUser, route } from "@/lib/api";
import { db, must } from "@/lib/db/supabase";
import { update } from "@/lib/model/bayesLogistic";
import { STEER_SIGNAL, steerVector } from "@/lib/model/steer";
import { loadModel, rebuildModel, saveModelPosterior } from "@/lib/pipeline/learning";
import { STEER_EVENT } from "@/lib/pipeline/signals";

export const maxDuration = 120;

type SteerRow = { id: number; value: number; meta: { key?: string; label?: string } | null; created_at: string };
export type Steer = { key: string; label: string; dir: 1 | -1; at: string };

async function steerRows(uid: string): Promise<SteerRow[]> {
  return must(await db().from("events").select("id, value, meta, created_at").eq("user_id", uid).eq("type", STEER_EVENT).order("created_at").limit(2000), "ler pedidos") as SteerRow[];
}

/** Vale o último pedido de cada característica. */
function active(rows: SteerRow[]): Steer[] {
  const last = new Map<string, Steer>();
  for (const r of rows) {
    if (!r.meta?.key || !r.value) continue;
    last.set(r.meta.key, { key: r.meta.key, label: r.meta.label ?? r.meta.key, dir: r.value > 0 ? 1 : -1, at: r.created_at });
  }
  return [...last.values()].sort((a, b) => b.at.localeCompare(a.at));
}

/** Os pedidos de "mais disso / menos disso" que estão valendo. */
export const GET = route(async (req: NextRequest) => {
  const uid = requireUser(req);
  return { steers: active(await steerRows(uid)) };
});

const Body = z.object({ key: z.string().min(3).max(120), dir: z.union([z.literal(1), z.literal(-1)]) });

/** "Mais disso" (+1) ou "menos disso" (−1) numa característica: o modelo aprende na hora. */
export const POST = route(async (req: NextRequest) => {
  const uid = requireUser(req);
  const parsed = Body.safeParse(await readJson(req));
  if (!parsed.success) throw new HttpError(400, "Pedido inválido.");
  const v = steerVector(parsed.data.key);
  if (!v) throw new HttpError(400, "Essa característica não dá pra ajustar.");
  const before = active(await steerRows(uid)).find((s) => s.key === parsed.data.key);
  if (before?.dir === parsed.data.dir) return { steers: active(await steerRows(uid)), label: v.label, unchanged: true };
  must(await db().from("events").insert({ user_id: uid, track_id: null, type: STEER_EVENT, value: parsed.data.dir, meta: { key: parsed.data.key, label: v.label } }), "salvar pedido");
  const model = await loadModel(uid);
  if (model) {
    // Trocar de "mais" para "menos" desfaz o anterior e aplica o novo (por isso o sinal dobra).
    const signal = parsed.data.dir * STEER_SIGNAL * (before ? 2 : 1);
    await saveModelPosterior(uid, update(model.posterior, { x: v.x, signal }), model);
    if (before) after(() => rebuildModel(uid).then(() => undefined).catch((e) => console.error("pedido: reconstruir", e)));
  }
  return { steers: active(await steerRows(uid)), label: v.label };
});

/** Desfaz o pedido de uma característica (?key=…). O modelo é refeito sem ele, em segundo plano. */
export const DELETE = route(async (req: NextRequest) => {
  const uid = requireUser(req);
  const key = req.nextUrl.searchParams.get("key");
  if (!key) throw new HttpError(400, "Informe a característica.");
  const ids = (await steerRows(uid)).filter((r) => r.meta?.key === key).map((r) => r.id);
  if (ids.length) {
    must(await db().from("events").delete().eq("user_id", uid).in("id", ids), "desfazer pedido");
    after(() => rebuildModel(uid).then(() => undefined).catch((e) => console.error("pedido: reconstruir", e)));
  }
  return { steers: active(await steerRows(uid)) };
});
