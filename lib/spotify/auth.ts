// Login com Spotify: Authorization Code + PKCE.

import { createHash } from "node:crypto";
import { env } from "@/lib/env";
import { randomToken } from "@/lib/session";

export const SPOTIFY_SCOPES = [
  "user-top-read",
  "user-read-recently-played",
  "user-read-currently-playing",
  "user-library-read",
  "playlist-read-private",
  "playlist-read-collaborative",
  "playlist-modify-private",
  "playlist-modify-public",
].join(" ");

export const redirectUri = () => `${env.appUrl()}/api/auth/callback`;

export function createPkce() {
  const verifier = randomToken(48);
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge, state: randomToken(16) };
}

export function authorizeUrl(challenge: string, state: string): string {
  const p = new URLSearchParams({
    client_id: env.spotifyClientId(),
    response_type: "code",
    redirect_uri: redirectUri(),
    scope: SPOTIFY_SCOPES,
    code_challenge_method: "S256",
    code_challenge: challenge,
    state,
  });
  return `https://accounts.spotify.com/authorize?${p}`;
}

export type TokenResponse = {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
  scope?: string;
};

async function tokenRequest(body: Record<string, string>): Promise<TokenResponse> {
  const headers: Record<string, string> = { "Content-Type": "application/x-www-form-urlencoded" };
  const secret = env.spotifyClientSecret();
  if (secret) headers.Authorization = `Basic ${Buffer.from(`${env.spotifyClientId()}:${secret}`).toString("base64")}`;
  const res = await fetch("https://accounts.spotify.com/api/token", {
    method: "POST",
    headers,
    body: new URLSearchParams({ client_id: env.spotifyClientId(), ...body }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Spotify recusou o token (${res.status}): ${data.error_description ?? data.error ?? "erro"}`);
  return data as TokenResponse;
}

export function exchangeCode(code: string, verifier: string) {
  return tokenRequest({ grant_type: "authorization_code", code, redirect_uri: redirectUri(), code_verifier: verifier });
}

export function refreshAccessToken(refreshToken: string) {
  return tokenRequest({ grant_type: "refresh_token", refresh_token: refreshToken });
}
