import { NextResponse, type NextRequest } from "next/server";
import { db, must } from "@/lib/db/supabase";
import { env } from "@/lib/env";
import { exchangeCode } from "@/lib/spotify/auth";
import { cookieOptions, OAUTH_COOKIE, seal, SESSION_COOKIE, unseal } from "@/lib/session";

function fail(message: string) {
  const res = NextResponse.redirect(`${env.appUrl()}/?erro=${encodeURIComponent(message)}`);
  res.cookies.delete(OAUTH_COOKIE);
  return res;
}

export async function GET(req: NextRequest) {
  const params = req.nextUrl.searchParams;
  if (params.get("error")) return fail(params.get("error") === "access_denied" ? "Você cancelou o login no Spotify." : `Spotify: ${params.get("error")}`);
  const pending = unseal<{ verifier: string; state: string; iat: number }>(req.cookies.get(OAUTH_COOKIE)?.value);
  const code = params.get("code");
  if (!pending || !code || pending.state !== params.get("state") || Date.now() - pending.iat > 600_000) {
    return fail("O login expirou ou veio de outra aba. Tente de novo.");
  }
  try {
    const token = await exchangeCode(code, pending.verifier);
    const meRes = await fetch("https://api.spotify.com/v1/me", { headers: { Authorization: `Bearer ${token.access_token}` } });
    if (meRes.status === 403) {
      return fail("Sua conta do Spotify ainda não foi liberada neste app. O dono precisa adicionar seu e-mail em User Management no Spotify Developer Dashboard.");
    }
    if (!meRes.ok) return fail(`Spotify respondeu ${meRes.status} ao ler seu perfil.`);
    const me = (await meRes.json()) as { id: string; display_name: string | null; images?: { url: string }[] };

    const user = must(
      await db()
        .from("app_users")
        .upsert({ spotify_id: me.id, display_name: me.display_name ?? me.id, image_url: me.images?.[0]?.url ?? null, last_seen_at: new Date().toISOString() }, { onConflict: "spotify_id" })
        .select("id, imported_at")
        .single(),
      "salvar usuário",
    ) as { id: string; imported_at: string | null };

    must(
      await db().from("oauth_tokens").upsert(
        {
          user_id: user.id,
          access_token: token.access_token,
          refresh_token: token.refresh_token ?? "",
          expires_at: new Date(Date.now() + token.expires_in * 1000).toISOString(),
          scope: token.scope ?? null,
        },
        { onConflict: "user_id" },
      ),
      "salvar token",
    );

    const res = NextResponse.redirect(`${env.appUrl()}${user.imported_at ? "/descobrir" : "/importar"}`);
    res.cookies.set(SESSION_COOKIE, seal({ uid: user.id, iat: Date.now() }), cookieOptions(60 * 24 * 3600));
    res.cookies.delete(OAUTH_COOKIE);
    return res;
  } catch (e) {
    console.error(e);
    return fail((e as Error).message);
  }
}
