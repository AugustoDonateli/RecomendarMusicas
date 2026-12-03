// Utilitários das rotas da API: sessão, respostas JSON, erros legíveis e streaming.

import { unstable_rethrow } from "next/navigation";
import type { NextRequest } from "next/server";
import { sessionFromRequest } from "@/lib/session";
import { SpotifyError } from "@/lib/spotify/client";

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export function requireUser(req: NextRequest): string {
  const s = sessionFromRequest(req);
  if (!s) throw new HttpError(401, "Faça login com o Spotify.");
  return s.uid;
}

export function errorStatus(e: unknown): number {
  if (e instanceof HttpError) return e.status;
  if (e instanceof SpotifyError) return e.status === 401 ? 401 : e.status === 429 ? 429 : 502;
  return 500;
}

export function errorMessage(e: unknown): string {
  if (e instanceof SpotifyError && e.status === 403) {
    return "O Spotify recusou o acesso. Sua conta está cadastrada em User Management no app do Spotify Developer Dashboard?";
  }
  return e instanceof Error ? e.message : String(e);
}

/** Envolve um handler: devolve JSON e transforma erros em mensagens claras. */
export function route<Ctx = unknown>(fn: (req: NextRequest, ctx: Ctx) => Promise<unknown>) {
  return async (req: NextRequest, ctx: Ctx): Promise<Response> => {
    try {
      const out = await fn(req, ctx);
      if (out instanceof Response) return out;
      return Response.json(out ?? { ok: true });
    } catch (e) {
      unstable_rethrow(e); // sinais internos do Next (ex.: "esta rota é dinâmica") passam direto
      const status = errorStatus(e);
      if (status >= 500) console.error(e);
      return Response.json({ error: errorMessage(e) }, { status });
    }
  };
}

export type Send = (msg: Record<string, unknown>) => void;

/** Resposta em NDJSON (uma linha JSON por evento), para mostrar o progresso ao vivo. */
export function ndjson(run: (send: Send) => Promise<void>): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      let open = true;
      const send: Send = (msg) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(JSON.stringify(msg) + "\n"));
        } catch {
          open = false;
        }
      };
      try {
        await run(send);
      } catch (e) {
        console.error(e);
        send({ type: "error", message: errorMessage(e), status: errorStatus(e) });
      } finally {
        open = false;
        controller.close();
      }
    },
  });
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store", "X-Accel-Buffering": "no" } });
}

export async function readJson<T = Record<string, unknown>>(req: NextRequest): Promise<T> {
  try {
    return (await req.json()) as T;
  } catch {
    throw new HttpError(400, "Corpo da requisição inválido.");
  }
}
