import { after, type NextRequest } from "next/server";
import { requireUser, route } from "@/lib/api";
import { refreshVectors } from "@/lib/db/catalog";
import { getLatestDossier, refreshDossier } from "@/lib/pipeline/dossier";
import { getLibrary, rebuildModel } from "@/lib/pipeline/learning";

export const maxDuration = 300;

/** Recalcula os vetores da biblioteca e reconstrói seu modelo (e o dossiê, se ainda não existe). */
export const POST = route(async (req: NextRequest) => {
  const uid = requireUser(req);
  const lib = await getLibrary(uid);
  await refreshVectors(lib.map((l) => l.trackId));
  const model = await rebuildModel(uid);
  const dossier = await getLatestDossier(uid);
  const withDossier = req.nextUrl.searchParams.get("dossier");
  if (withDossier === "now" || (!dossier && withDossier !== "skip")) {
    if (withDossier === "now") await refreshDossier(uid);
    else after(() => refreshDossier(uid).catch((e) => console.error("dossiê", e)));
  }
  return { clusters: model.clusters.map((c) => ({ id: c.id, name: c.name ?? c.label, size: c.size })) };
});
