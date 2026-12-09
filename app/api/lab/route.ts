import type { NextRequest } from "next/server";
import { requireUser, route } from "@/lib/api";
import { publicJob, startJob } from "@/lib/jobs";
import { runAndSaveLab } from "@/lib/eval/lab";

export const maxDuration = 300;

/** Roda o laboratório agora (no servidor; a página acompanha pelo /api/jobs?kind=lab). */
export const POST = route(async (req: NextRequest) => {
  const uid = requireUser(req);
  const { job, started } = await startJob(uid, "lab", null, (report) => runAndSaveLab(uid, report));
  return { job: publicJob(job), started };
});
