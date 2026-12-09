import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { env } from "@/lib/env";

let client: SupabaseClient | null = null;

/** Cliente do banco com a chave secreta (só no servidor!). */
export function db(): SupabaseClient {
  if (!client) {
    client = createClient(env.supabaseUrl(), env.supabaseSecretKey(), {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return client;
}

/** Lança erro legível se a query do Supabase falhar. */
export function must<T>(res: { data: T; error: { message: string } | null }, what: string): T {
  if (res.error) throw new Error(`Banco (${what}): ${res.error.message}`);
  return res.data;
}

/** Erro de coluna que ainda não existe (migração nova que ainda não rodou no banco). */
export function missingColumn(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  return err.code === "42703" || err.code === "PGRST204" || /column .* does not exist|could not find the .* column/i.test(err.message ?? "");
}

/** Divide um array em pedaços (para upserts e filtros `in` grandes). */
export function chunks<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

/**
 * Divide valores de um filtro `.in()` para a URL não passar do limite do Supabase (~8 KB).
 * Conta o tamanho já codificado de cada valor (chaves com espaços/acentos crescem bastante).
 */
export function inChunks<T extends string | number>(values: T[], budget = 3500): T[][] {
  const out: T[][] = [];
  let cur: T[] = [];
  let size = 0;
  for (const v of values) {
    const len = encodeURIComponent(String(v)).length + 6; // vírgula e aspas codificadas
    if (cur.length && size + len > budget) {
      out.push(cur);
      cur = [];
      size = 0;
    }
    cur.push(v);
    size += len;
  }
  if (cur.length) out.push(cur);
  return out;
}

/**
 * Prepara números para colunas `real` (float4) do Postgres: valores minúsculos como 5e-48
 * (comuns depois de exponenciais) estouram o tipo e o Postgres recusa a linha inteira.
 */
export function toReal(x: number): number {
  if (!Number.isFinite(x)) return 0;
  if (Math.abs(x) < 1e-30) return 0;
  return Math.max(-3e38, Math.min(3e38, x));
}
export const toRealArray = (xs: number[]): number[] => xs.map(toReal);
