// Trabalhos longos no servidor (importar a biblioteca, gerar uma lista).
//
// Antes, o trabalho vivia dentro da resposta da página: recarregar ou trocar de página matava tudo e
// começava do zero. Agora ele roda no servidor depois da resposta (after()), grava o progresso no
// banco e a página só acompanha. Recarregar, trocar de página ou abrir outra aba volta a mostrar o
// mesmo trabalho andando. Um batimento a cada 15 s diz que ele está vivo; parado há muito tempo
// (o servidor caiu, estourou o tempo), ele vira "interrompido" e pode ser começado de novo.

import { after } from "next/server";
import { db, must } from "@/lib/db/supabase";
import { SpotifyError } from "@/lib/spotify/client";

export type JobKind = "import" | "recommend" | "recommend_swipe" | "lab";
export type JobStatus = "running" | "done" | "error";
export type JobProgress = { message: string; pct: number } & Record<string, unknown>;

export type Job<R = unknown> = {
  id: string;
  kind: JobKind;
  status: JobStatus;
  params: Record<string, unknown> | null;
  progress: JobProgress;
  result: R | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
  finishedAt: string | null;
};

/** Passa o progresso adiante: mensagem, % e detalhes (contadores) para a página. */
export type Report = (message: string, pct: number, extra?: Record<string, unknown>) => void;

type Row = {
  id: string;
  kind: JobKind;
  status: JobStatus;
  params: Record<string, unknown> | null;
  progress: JobProgress | null;
  result: unknown;
  error: string | null;
  created_at: string;
  updated_at: string;
  finished_at: string | null;
};

export const HEARTBEAT_MS = 15_000;
export const STALE_MS = 75_000;
const WRITE_EVERY_MS = 600;

const toJob = <R>(r: Row): Job<R> => ({
  id: r.id,
  kind: r.kind,
  status: r.status,
  params: r.params,
  progress: r.progress ?? { message: "", pct: 0 },
  result: (r.result ?? null) as R | null,
  error: r.error,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  finishedAt: r.finished_at,
});

export function isStale(job: { status: JobStatus; updatedAt: string }, now = Date.now()): boolean {
  return job.status === "running" && now - new Date(job.updatedAt).getTime() > STALE_MS;
}

function jobError(e: unknown): string {
  if (e instanceof SpotifyError && e.status === 403) return "O Spotify recusou o acesso. Sua conta está cadastrada em User Management no app do Spotify Developer Dashboard?";
  return e instanceof Error ? e.message : String(e);
}

/** Marca como interrompido um trabalho que parou de bater. */
async function expire(job: Job): Promise<Job> {
  const now = new Date().toISOString();
  await db().from("jobs").update({ status: "error", error: "interrompido", finished_at: now }).eq("id", job.id).eq("status", "running");
  return { ...job, status: "error", error: "interrompido", finishedAt: now };
}

export async function getJob<R = unknown>(userId: string, id: string): Promise<Job<R> | null> {
  const row = must(await db().from("jobs").select("*").eq("id", id).eq("user_id", userId).maybeSingle(), "ler trabalho") as Row | null;
  if (!row) return null;
  const job = toJob<R>(row);
  return isStale(job) ? ((await expire(job)) as Job<R>) : job;
}

/** O trabalho mais recente desse tipo (andando, pronto ou com erro). */
export async function latestJob<R = unknown>(userId: string, kind: JobKind): Promise<Job<R> | null> {
  const row = must(await db().from("jobs").select("*").eq("user_id", userId).eq("kind", kind).order("created_at", { ascending: false }).limit(1).maybeSingle(), "ler trabalho") as Row | null;
  if (!row) return null;
  const job = toJob<R>(row);
  return isStale(job) ? ((await expire(job)) as Job<R>) : job;
}

/**
 * Começa um trabalho (ou devolve o que já está andando do mesmo tipo: duas abas, dois cliques ou
 * um recarregar não duplicam nada). O trabalho roda depois da resposta, até o maxDuration da rota.
 */
export async function startJob<R>(userId: string, kind: JobKind, params: Record<string, unknown> | null, run: (report: Report) => Promise<R>): Promise<{ job: Job<R>; started: boolean }> {
  const current = await latestJob<R>(userId, kind);
  if (current?.status === "running") return { job: current, started: false };

  const ins = await db().from("jobs").insert({ user_id: userId, kind, params, progress: { message: "Começando…", pct: 1 } }).select("*").single();
  if (ins.error) {
    // Outra aba começou no mesmo instante: acompanha a dela.
    const running = await latestJob<R>(userId, kind);
    if (running?.status === "running") return { job: running, started: false };
    throw new Error(`Banco (começar trabalho): ${ins.error.message}`);
  }
  const job = toJob<R>(ins.data as Row);
  after(() => execute(job.id, run));
  return { job, started: true };
}

/** Roda o trabalho gravando o progresso (no máximo a cada 0,6 s) e o batimento. Exportado para os testes. */
export async function execute<R>(jobId: string, run: (report: Report) => Promise<R>): Promise<void> {
  // As gravações vão em fila, para um progresso atrasado nunca sobrescrever o "pronto".
  let chain: Promise<unknown> = Promise.resolve();
  const write = (patch: Record<string, unknown>) => {
    chain = chain.then(() => db().from("jobs").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", jobId)).catch((e) => console.error("trabalho: gravar progresso", e));
    return chain;
  };
  let latest: JobProgress | null = null;
  let lastWrite = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const flush = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    if (!latest) return;
    lastWrite = Date.now();
    const progress = latest;
    latest = null;
    write({ progress });
  };
  const report: Report = (message, pct, extra) => {
    latest = { ...extra, message, pct: Math.max(0, Math.min(100, Math.round(pct))) };
    const wait = WRITE_EVERY_MS - (Date.now() - lastWrite);
    if (wait <= 0) flush();
    else if (!timer) timer = setTimeout(flush, wait);
  };
  const beat = setInterval(() => write({}), HEARTBEAT_MS);
  try {
    const result = await run(report);
    flush();
    await write({ status: "done", result: result ?? null, progress: { message: "Pronto!", pct: 100 }, finished_at: new Date().toISOString() });
  } catch (e) {
    console.error("trabalho falhou", e);
    if (timer) clearTimeout(timer);
    await write({ status: "error", error: jobError(e).slice(0, 500), finished_at: new Date().toISOString() });
  } finally {
    clearInterval(beat);
  }
}

/** O que a página recebe (sem os parâmetros internos). */
export function publicJob<R>(job: Job<R> | null) {
  if (!job) return null;
  const { id, kind, status, progress, result, error, createdAt, updatedAt, finishedAt } = job;
  return { id, kind, status, progress, result, error, createdAt, updatedAt, finishedAt };
}
