import type { NextRequest } from "next/server";
import { z } from "zod";
import { HttpError, readJson, requireUser, route } from "@/lib/api";
import { db, must } from "@/lib/db/supabase";
import { getTrackRows } from "@/lib/db/catalog";
import { publicJob, startJob } from "@/lib/jobs";
import { recommend, type PatternInfo } from "@/lib/pipeline/recommend";

export const maxDuration = 300;

const Body = z.object({
  mode: z.enum(["style", "track", "playlist", "random", "surprise"]),
  clusterId: z.string().nullish(),
  trackId: z.string().nullish(),
  playlistId: z.string().nullish(),
  distance: z.number().min(1).max(10).nullish(),
  count: z.number().min(5).max(30).optional(),
  origin: z.enum(["swipe", "pack"]).optional(),
});

export const POST = route(async (req: NextRequest) => {
  const uid = requireUser(req);
  const parsed = Body.safeParse(await readJson(req));
  if (!parsed.success) throw new HttpError(400, "Pedido inválido.");
  // Roda no servidor e grava o progresso: recarregar ou trocar de página não perde a lista.
  // O modo deslizar tem a sua própria fila, para não esbarrar numa lista grande sendo gerada.
  const kind = parsed.data.origin === "swipe" ? "recommend_swipe" : "recommend";
  const { job, started } = await startJob(uid, kind, parsed.data, (report) => recommend(uid, parsed.data, report));
  return { job: publicJob(job), started };
});

/** A última lista gerada (para não perder ao recarregar a página). */
export const GET = route(async (req: NextRequest) => {
  const uid = requireUser(req);
  const batch = must(await db().from("recommendation_batches").select("id, mode, params, created_at").eq("user_id", uid).in("mode", ["style", "track", "playlist", "random", "surprise"]).order("created_at", { ascending: false }).limit(1).maybeSingle(), "ler lote") as {
    id: string;
    mode: string;
    params: { note?: string | null; pattern?: PatternInfo | null } | null;
    created_at: string;
  } | null;
  if (!batch) return { batch: null };
  const recs = must(await db().from("recommendations").select("id, track_id, position, predicted, reason, hypothesis_id, cluster_id, scalars").eq("batch_id", batch.id).order("position"), "ler recomendações") as {
    id: string;
    track_id: string;
    predicted: number;
    reason: string;
    hypothesis_id: string | null;
    scalars: Record<string, number>;
  }[];
  const tracks = await getTrackRows(recs.map((r) => r.track_id));
  return {
    batch: { id: batch.id, mode: batch.mode, note: batch.params?.note ?? null, pattern: batch.params?.pattern ?? null, createdAt: batch.created_at },
    items: recs.map((r) => {
      const t = tracks.get(r.track_id);
      return {
        recommendationId: r.id,
        trackId: r.track_id,
        name: t?.name ?? "",
        artists: t?.artist_names ?? [],
        albumImageUrl: t?.album_image_url ?? null,
        durationMs: t?.duration_ms ?? null,
        releaseYear: t?.release_date ? Number(t.release_date.slice(0, 4)) : null,
        predictedPct: Math.round((r.predicted ?? 0) * 100),
        reason: r.reason,
        hypothesis: r.hypothesis_id ? { id: r.hypothesis_id, statement: "" } : null,
        clusterName: null,
        sources: [],
        scalars: r.scalars ?? {},
      };
    }),
  };
});
