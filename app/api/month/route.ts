// Retrospectiva mensal (?m=AAAA-MM; sem m = o mês atual, até agora).

import type { NextRequest } from "next/server";
import { requireUser, route } from "@/lib/api";
import { getMonth } from "@/lib/pipeline/monthly";

export const maxDuration = 60;

export const GET = route(async (req: NextRequest) => getMonth(requireUser(req), req.nextUrl.searchParams.get("m")));
