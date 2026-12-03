// Sessão em cookie httpOnly assinado com HMAC (sem guardar nada sensível no navegador).

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import { env } from "@/lib/env";

export const SESSION_COOKIE = "rm_session";
export const OAUTH_COOKIE = "rm_oauth";

function sign(value: string): string {
  return createHmac("sha256", env.sessionSecret()).update(value).digest("base64url");
}

export function seal(payload: unknown): string {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${body}.${sign(body)}`;
}

export function unseal<T>(token: string | undefined | null): T | null {
  if (!token) return null;
  const [body, mac] = token.split(".");
  if (!body || !mac) return null;
  const expected = Buffer.from(sign(body));
  const given = Buffer.from(mac);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    return JSON.parse(Buffer.from(body, "base64url").toString()) as T;
  } catch {
    return null;
  }
}

export type Session = { uid: string; iat: number };

export function sessionFromRequest(req: NextRequest): Session | null {
  const s = unseal<Session>(req.cookies.get(SESSION_COOKIE)?.value);
  if (!s?.uid) return null;
  // Sessões valem 60 dias.
  if (Date.now() - s.iat > 60 * 24 * 3600 * 1000) return null;
  return s;
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

export const cookieOptions = (maxAgeSeconds: number) => ({
  httpOnly: true,
  sameSite: "lax" as const,
  secure: env.appUrl().startsWith("https://"),
  path: "/",
  maxAge: maxAgeSeconds,
});
