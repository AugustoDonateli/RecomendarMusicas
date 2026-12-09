import type { NextRequest } from "next/server";
import { HttpError, requireUser, route } from "@/lib/api";
import { getJob, latestJob, publicJob, type JobKind } from "@/lib/jobs";

const KINDS: JobKind[] = ["import", "recommend", "recommend_swipe", "lab"];

/** Acompanha um trabalho: ?id=… (um específico) ou ?kind=… (o mais recente daquele tipo). */
export const GET = route(async (req: NextRequest) => {
  const uid = requireUser(req);
  const id = req.nextUrl.searchParams.get("id");
  const kind = req.nextUrl.searchParams.get("kind") as JobKind | null;
  if (id) {
    const job = await getJob(uid, id);
    if (!job) throw new HttpError(404, "Trabalho não encontrado.");
    return { job: publicJob(job) };
  }
  if (kind && KINDS.includes(kind)) return { job: publicJob(await latestJob(uid, kind)) };
  throw new HttpError(400, "Informe id ou kind.");
});
