import { after, type NextRequest } from "next/server";
import { requireUser, route } from "@/lib/api";
import { refreshVectors } from "@/lib/db/catalog";
import { db } from "@/lib/db/supabase";
import { latestJob, startJob } from "@/lib/jobs";
import { getLatestDossier, refreshDossier } from "@/lib/pipeline/dossier";
import { getLibrary, loadModel, rebuildModel } from "@/lib/pipeline/learning";
import { recommend } from "@/lib/pipeline/recommend";

export const maxDuration = 300;

/** Recalcula os vetores da biblioteca e reconstrói seu modelo (e o dossiê, se ainda não existe). */
export const POST = route(async (req: NextRequest) => {
  const uid = requireUser(req);
  const lib = await getLibrary(uid);
  await refreshVectors(lib.map((l) => l.trackId));
  const first = !(await loadModel(uid));
  const model = await rebuildModel(uid);
  const dossier = await getLatestDossier(uid);
  const withDossier = req.nextUrl.searchParams.get("dossier");

  // Primeira vez: a primeira lista já começa a ser garimpada sozinha (dossiê primeiro, para a IA
  // escolher sabendo do seu gosto). Quando a pessoa abre o Descobrir, ela está pronta ou quase.
  let firstList = false;
  if (first && withDossier !== "now") {
    const { count } = await db().from("recommendation_batches").select("id", { count: "exact", head: true }).eq("user_id", uid);
    const running = (await latestJob(uid, "recommend"))?.status === "running";
    if (!count && !running) {
      firstList = true;
      await startJob(uid, "recommend", { mode: "style", auto: true }, async (report) => {
        if (!dossier) {
          report("Escrevendo o seu dossiê de gosto…", 2);
          await refreshDossier(uid).catch((e) => console.error("dossiê", e));
        }
        return recommend(uid, { mode: "style" }, report);
      });
    }
  }

  if (!firstList && (withDossier === "now" || (!dossier && withDossier !== "skip"))) {
    if (withDossier === "now") await refreshDossier(uid);
    else after(() => refreshDossier(uid).catch((e) => console.error("dossiê", e)));
  }
  return { clusters: model.clusters.map((c) => ({ id: c.id, name: c.name ?? c.label, size: c.size })), firstList };
});
