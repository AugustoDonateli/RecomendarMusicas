"use client";

// Chamadas à API do próprio site (no navegador).

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

async function handle<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && typeof window !== "undefined" && window.location.pathname !== "/") window.location.assign(new URL("/", window.location.origin)); // recarrega tudo: a sessão acabou
    throw new ApiError(data?.error ?? `Erro ${res.status}`, res.status);
  }
  return data as T;
}

export const getJson = <T>(url: string) => fetch(url, { cache: "no-store" }).then((r) => handle<T>(r));

export const sendJson = <T>(url: string, body: unknown, method = "POST") =>
  fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then((r) => handle<T>(r));

/** Lê uma resposta NDJSON linha a linha (progresso ao vivo). */
// Trabalhos pesados em andamento (recomendação, importação…): a análise em segundo plano espera
// eles terminarem para não disputar o servidor nem processar as mesmas faixas duas vezes.
let heavy = 0;
export const heavyWorkRunning = () => heavy > 0;

export async function streamNdjson(url: string, body: unknown, onMessage: (msg: Record<string, unknown>) => void): Promise<void> {
  heavy++;
  try {
    await streamNdjsonInner(url, body, onMessage);
  } finally {
    heavy--;
  }
}

async function streamNdjsonInner(url: string, body: unknown, onMessage: (msg: Record<string, unknown>) => void): Promise<void> {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) });
  if (!res.ok || !res.body) {
    await handle(res);
    return;
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      const msg = JSON.parse(line) as Record<string, unknown>;
      if (msg.type === "error") throw new ApiError(String(msg.message ?? "Erro"), Number(msg.status ?? 500));
      onMessage(msg);
    }
  }
}

/** Envia sinais mesmo se a página estiver fechando. */
export function beaconEvents(events: { type: string; trackId: string; recommendationId?: string | null; meta?: Record<string, unknown> }[]) {
  if (!events.length) return;
  const body = JSON.stringify({ events: events.slice(0, 50) });
  if (typeof navigator !== "undefined" && navigator.sendBeacon) {
    navigator.sendBeacon("/api/events", new Blob([body], { type: "application/json" }));
  } else {
    fetch("/api/events", { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: true }).catch(() => {});
  }
}

export type Me = {
  user: { id: string; name: string; image: string | null; importedAt: string | null };
  tracks: number;
  events: number;
  playlists: { id: string; name: string; image: string | null; tracks: number }[];
  clusters: { id: string; name: string; label: string; size: number }[];
  modelReady: boolean;
  ai: boolean;
};
