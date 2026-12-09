"use client";

// Estado global do que está andando (importação, análise, modelo, lista sendo gerada).
// Vive fora das páginas: trocar de página não perde nada, e qualquer parte do site (a cápsula na
// barra, a sala de espera, o Descobrir) mostra o mesmo progresso.

import { useRef, useSyncExternalStore } from "react";
import type { JobView } from "@/components/client";

export type Phase = "unknown" | "signedOut" | "importing" | "analyzing" | "modeling" | "ready";

export type Analysis = {
  pending: Record<string, number>;
  max: Record<string, number>;
  /** % das análises que liberam o painel (tags + áudio) e % de tudo. */
  readyPct: number;
  pct: number;
  ready: boolean;
  done: boolean;
  /** Segundos estimados até liberar o painel (null = ainda medindo). */
  eta: number | null;
  /** Esta aba está processando (a outra só mostra). */
  leader: boolean;
};

export type RecResult = { items: Record<string, unknown>[]; note?: string | null; pattern?: unknown } & Record<string, unknown>;

export type Toast = { id: number; title: string; body?: string; href?: string; action?: string; tone?: "good" | "bad" };

export type State = {
  phase: Phase;
  me: { name: string; image: string | null; importedAt: string | null; tracks: number; playlists: number } | null;
  importJob: JobView | null;
  importError: string | null;
  analysis: Analysis | null;
  modelReady: boolean;
  clusters: { id: string; name: string; size: number }[];
  /** A lista grande (Descobrir) sendo gerada ou recém-terminada. */
  rec: JobView<RecResult> | null;
  recError: string | null;
  offline: boolean;
  notify: boolean;
  toasts: Toast[];
};

let state: State = {
  phase: "unknown",
  me: null,
  importJob: null,
  importError: null,
  analysis: null,
  modelReady: false,
  clusters: [],
  rec: null,
  recError: null,
  offline: false,
  notify: false,
  toasts: [],
};

/** O estado do servidor (nada carregado). A hidratação compara com ele, mesmo que o motor já tenha avançado. */
const INITIAL = state;

const listeners = new Set<() => void>();

export const getState = () => state;

export function setState(patch: Partial<State> | ((s: State) => Partial<State>)) {
  const next = typeof patch === "function" ? patch(state) : patch;
  state = { ...state, ...next };
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

function shallowEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  return ka.every((k) => Object.is((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/**
 * Lê um pedaço do estado. Seletores que montam um objeto novo (ex.: headline) devolvem o mesmo
 * objeto enquanto nada mudou: o React exige isso, senão re-renderiza em laço.
 */
export function useProgress<T>(select: (s: State) => T): T {
  const cache = useRef<{ state: State; value: T } | null>(null);
  const server = useRef<{ value: T } | null>(null);
  const get = () => {
    const c = cache.current;
    if (c && c.state === state) return c.value;
    const value = select(state);
    const keep = c && shallowEqual(c.value, value) ? c.value : value;
    cache.current = { state, value: keep };
    return keep;
  };
  // Partes da página que hidratam depois (streaming) precisam ver o mesmo que o servidor desenhou.
  const getServer = () => (server.current ??= { value: select(INITIAL) }).value;
  return useSyncExternalStore(subscribe, get, getServer);
}

let toastId = 0;
export function toast(t: Omit<Toast, "id">, ms = 9000) {
  const id = ++toastId;
  setState((s) => ({ toasts: [...s.toasts.slice(-2), { ...t, id }] }));
  if (ms) setTimeout(() => dismiss(id), ms);
  return id;
}
export const dismiss = (id: number) => setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));

/** O que mostrar na cápsula da barra (ou null para esconder). */
export function headline(s: State): { label: string; pct: number | null; href: string; busy: boolean } | null {
  if (s.importJob?.status === "running") return { label: s.modelReady ? "Atualizando biblioteca" : "Lendo sua biblioteca", pct: s.importJob.progress.pct, href: "/importar", busy: true };
  if (s.phase === "importing" && s.importError) return { label: "Importação parou", pct: null, href: "/importar", busy: false };
  if (s.phase === "analyzing" && s.analysis) return { label: s.analysis.eta ? `Analisando · ~${fmtEta(s.analysis.eta)}` : "Analisando suas músicas", pct: s.analysis.readyPct, href: "/importar", busy: true };
  if (s.phase === "analyzing") return { label: "Analisando suas músicas", pct: null, href: "/importar", busy: true };
  if (s.phase === "modeling") return { label: "Montando seu modelo", pct: null, href: "/importar", busy: true };
  if (s.rec?.status === "running") return { label: "Garimpando sua lista", pct: s.rec.progress.pct, href: "/descobrir", busy: true };
  return null;
}

export function fmtEta(sec: number): string {
  if (sec < 50) return "menos de 1 min";
  const m = Math.round(sec / 60);
  return m <= 1 ? "1 min" : `${m} min`;
}
