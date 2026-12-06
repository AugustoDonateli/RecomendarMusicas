import { connection } from "next/server";
import { setupStatus } from "@/lib/setup";

/** Estado da configuração (sem valores de chaves). Usado pelo aviso da página inicial. */
export async function GET() {
  await connection(); // sempre na hora: nunca uma resposta gerada no build
  const status = await setupStatus();
  return Response.json(status, { status: status.ok ? 200 : 503, headers: { "cache-control": "no-store" } });
}
