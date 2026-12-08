// O "state" do login com o Spotify leva, cifrado, o verificador do PKCE. Assim a volta do Spotify
// funciona mesmo quando cai em outro navegador ou outro endereço do site: no celular, o app do Spotify
// costuma abrir o link de volta no navegador padrão, e não no que começou o login (ex.: o navegador
// de dentro de outro app). Antes, sem o cookie do login, dava erro e só a segunda tentativa passava.
//
// O verificador continua secreto (AES-256-GCM, chave derivada do SESSION_SECRET) e cada código do
// Spotify vale uma vez só. O cookie do login segue existindo: quando o navegador tem um, ele precisa
// bater com este state (se não bater, vale o login mais novo).

import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { env } from "@/lib/env";

export type LoginState = {
  /** Verificador do PKCE. */
  v: string;
  /** Quando o login começou (ms). */
  t: number;
  /** Identificador deste login (o mesmo vai no cookie). */
  n: string;
  /** 1 = já é a nova tentativa automática (não tenta de novo). */
  r: 0 | 1;
};

export const LOGIN_TTL_MS = 10 * 60_000;

const key = () => createHash("sha256").update(`garimpo-login-state:${env.sessionSecret()}`).digest();

export function packState(p: LoginState): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([c.update(JSON.stringify(p), "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString("base64url");
}

/** Abre o state; `null` se foi alterado, é de outro servidor ou passou do prazo. */
export function openState(s: string | null | undefined, now = Date.now()): LoginState | null {
  if (!s) return null;
  try {
    const buf = Buffer.from(s, "base64url");
    if (buf.length <= 28) return null;
    const d = createDecipheriv("aes-256-gcm", key(), buf.subarray(0, 12));
    d.setAuthTag(buf.subarray(12, 28));
    const p = JSON.parse(Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString("utf8")) as Partial<LoginState>;
    if (typeof p.v !== "string" || typeof p.n !== "string" || typeof p.t !== "number") return null;
    if (now - p.t > LOGIN_TTL_MS || p.t - now > 60_000) return null;
    return { v: p.v, t: p.t, n: p.n, r: p.r === 1 ? 1 : 0 };
  } catch {
    return null;
  }
}
