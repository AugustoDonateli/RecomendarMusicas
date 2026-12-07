import type { NextRequest } from "next/server";
import { sessionFromRequest } from "@/lib/session";

/** Só diz se há sessão válida (sempre 200), para a página inicial não gerar 401 à toa. */
export async function GET(req: NextRequest) {
  let signedIn = false;
  try {
    signedIn = !!sessionFromRequest(req);
  } catch {
    // sem SESSION_SECRET configurado: ninguém está logado
  }
  return Response.json({ signedIn }, { headers: { "cache-control": "no-store" } });
}
