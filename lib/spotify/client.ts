// Cliente da Web API do Spotify por usuário: renova token sozinho e respeita limites (429).

import { db, must } from "@/lib/db/supabase";
import { refreshAccessToken } from "@/lib/spotify/auth";
import { sleep } from "@/lib/util/limiter";

export class SpotifyError extends Error {
  constructor(
    message: string,
    public status: number,
    public reason?: string,
  ) {
    super(message);
  }
}

type TokenRow = { access_token: string; refresh_token: string; expires_at: string };
const tokenCache = new Map<string, TokenRow>();

async function getToken(userId: string, force = false): Promise<string> {
  let row = tokenCache.get(userId);
  if (!row) {
    row = must(await db().from("oauth_tokens").select("access_token, refresh_token, expires_at").eq("user_id", userId).single(), "token") as TokenRow;
  }
  const expiresSoon = new Date(row.expires_at).getTime() - Date.now() < 60_000;
  if (force || expiresSoon) {
    const t = await refreshAccessToken(row.refresh_token);
    row = {
      access_token: t.access_token,
      refresh_token: t.refresh_token ?? row.refresh_token,
      expires_at: new Date(Date.now() + t.expires_in * 1000).toISOString(),
    };
    must(await db().from("oauth_tokens").update(row).eq("user_id", userId), "salvar token");
  }
  tokenCache.set(userId, row);
  return row.access_token;
}

export function forgetToken(userId: string) {
  tokenCache.delete(userId);
}

/** Chamada autenticada. `path` pode ser "/me/top/tracks?..." ou uma URL completa (paginação). */
export async function spotify<T>(userId: string, path: string, init: RequestInit = {}): Promise<T> {
  const url = path.startsWith("http") ? path : `https://api.spotify.com/v1${path}`;
  let refreshed = false;
  for (let attempt = 0; attempt < 5; attempt++) {
    const token = await getToken(userId, false);
    const res = await fetch(url, {
      ...init,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init.headers ?? {}) },
    });
    if (res.status === 401 && !refreshed) {
      refreshed = true;
      await getToken(userId, true);
      continue;
    }
    if (res.status === 429) {
      const body = await res.json().catch(() => ({}));
      const reason = body?.error?.reason ?? body?.reason;
      const retryAfter = Number(res.headers.get("retry-after") ?? "2");
      if (reason === "QUOTA_EXCEEDED" || retryAfter > 20) {
        throw new SpotifyError("Limite da API do Spotify atingido. Tente de novo mais tarde.", 429, reason);
      }
      await sleep((retryAfter + 0.5) * 1000);
      continue;
    }
    if (res.status >= 500) {
      await sleep(1000 * (attempt + 1));
      continue;
    }
    if (res.status === 204) return null as T;
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const msg = data?.error?.message ?? `HTTP ${res.status}`;
      throw new SpotifyError(`Spotify: ${msg}`, res.status, data?.error?.reason);
    }
    return data as T;
  }
  throw new SpotifyError("Spotify não respondeu depois de várias tentativas.", 503);
}

// ── Tipos mínimos da API ──
export type SpotifyArtist = { id: string; name: string };
export type SpotifyTrack = {
  id: string;
  name: string;
  type?: string;
  is_local?: boolean;
  duration_ms: number;
  artists: SpotifyArtist[];
  album: { name: string; release_date?: string; images?: { url: string; width?: number }[] };
  external_ids?: { isrc?: string };
};
export type Paging<T> = { items: T[]; next: string | null; total?: number };
