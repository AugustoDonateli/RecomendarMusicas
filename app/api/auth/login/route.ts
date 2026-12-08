import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/lib/env";
import { authorizeUrl, createPkce } from "@/lib/spotify/auth";
import { packState } from "@/lib/spotify/loginState";
import { cookieOptions, OAUTH_COOKIE, randomToken, seal } from "@/lib/session";

export async function GET(req: NextRequest) {
  try {
    const { verifier, challenge } = createPkce();
    const n = randomToken(12);
    // retry=1: a volta anterior tropeçou e o site tenta de novo sozinho (uma vez só).
    const r = req.nextUrl.searchParams.get("retry") === "1" ? 1 : 0;
    const state = packState({ v: verifier, t: Date.now(), n, r });
    const res = NextResponse.redirect(authorizeUrl(challenge, state));
    res.cookies.set(OAUTH_COOKIE, seal({ n, iat: Date.now() }), cookieOptions(600));
    return res;
  } catch (e) {
    // Ex.: variável de ambiente faltando — mostra a explicação na página inicial.
    return NextResponse.redirect(`${env.appUrl()}/?erro=${encodeURIComponent((e as Error).message)}`);
  }
}
