import { NextResponse } from "next/server";
import { env } from "@/lib/env";
import { authorizeUrl, createPkce } from "@/lib/spotify/auth";
import { cookieOptions, OAUTH_COOKIE, seal } from "@/lib/session";

export async function GET() {
  try {
    const { verifier, challenge, state } = createPkce();
    const res = NextResponse.redirect(authorizeUrl(challenge, state));
    res.cookies.set(OAUTH_COOKIE, seal({ verifier, state, iat: Date.now() }), cookieOptions(600));
    return res;
  } catch (e) {
    // Ex.: variável de ambiente faltando — mostra a explicação na página inicial.
    return NextResponse.redirect(`${env.appUrl()}/?erro=${encodeURIComponent((e as Error).message)}`);
  }
}
