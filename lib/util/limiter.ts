// Limitador simples: no máximo `rps` chamadas por segundo e `concurrency` em paralelo.

export type Limiter = <T>(fn: () => Promise<T>) => Promise<T>;

export function createLimiter(rps: number, concurrency = 4): Limiter {
  const interval = 1000 / rps;
  let next = 0;
  let active = 0;
  const queue: (() => void)[] = [];

  const acquire = async () => {
    if (active >= concurrency) await new Promise<void>((r) => queue.push(r));
    active++;
    const now = Date.now();
    const wait = Math.max(0, next - now);
    next = Math.max(now, next) + interval;
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  };
  const release = () => {
    active--;
    queue.shift()?.();
  };

  return async (fn) => {
    await acquire();
    try {
      return await fn();
    } finally {
      release();
    }
  };
}

export async function fetchJson<T>(url: string, init: RequestInit = {}, timeoutMs = 15000): Promise<{ ok: boolean; status: number; data: T | null; headers: Headers }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal });
    let data: T | null = null;
    const text = await res.text();
    if (text) {
      try {
        data = JSON.parse(text) as T;
      } catch {
        data = null;
      }
    }
    return { ok: res.ok, status: res.status, data, headers: res.headers };
  } finally {
    clearTimeout(timer);
  }
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Erro passageiro (serviço ocupado, limite de requisições, fora do ar): a faixa NÃO é marcada
 * como "sem dado"; o job volta para a fila e o cron diário dá nova chance.
 */
export class TransientError extends Error {
  constructor(source: string, detail: string | number) {
    super(`temporário: ${source} ${detail}`);
    this.name = "TransientError";
  }
}

export const isTransientStatus = (status: number) => status === 429 || status >= 500;
