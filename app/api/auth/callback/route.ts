import { NextResponse, type NextRequest } from "next/server";
import { db, must } from "@/lib/db/supabase";
import { env } from "@/lib/env";
import { exchangeCode } from "@/lib/spotify/auth";
import { openState } from "@/lib/spotify/loginState";
import { cookieOptions, OAUTH_COOKIE, seal, SESSION_COOKIE, unseal } from "@/lib/session";

function fail(message: string) {
  const res = NextResponse.redirect(`${env.appUrl()}/?erro=${encodeURIComponent(message)}`);
  res.cookies.delete(OAUTH_COOKIE);
  return res;
}

/** Começa o login de novo, sozinho. O Spotify já autorizado volta direto, sem perguntar nada. */
function restart() {
  const res = NextResponse.redirect(`${env.appUrl()}/api/auth/login?retry=1`);
  res.cookies.delete(OAUTH_COOKIE);
  return res;
}

export async function GET(req: NextRequest) {
  const params = req.nextUrl.searchParams;
  const state = openState(params.get("state"));
  // Um tropeço na volta (prazo, aba trocada, Spotify instável) tenta de novo uma vez antes de virar erro.
  const retryOr = (message: string) => (state?.r === 1 ? fail(message) : restart());

  const error = params.get("error");
  if (error === "access_denied") return fail("Você cancelou o login no Spotify.");
  if (error) return retryOr(`O Spotify não completou o login (${error}). Tente de novo.`);

  const code = params.get("code");
  if (!state || !code) return retryOr("O login demorou demais. Tente de novo.");
  // Se este navegador tem um login em andamento, ele precisa ser este (senão, vale o mais novo).
  // Sem cookie nenhum, a volta caiu em outro navegador: o state cifrado basta.
  const pending = unseal<{ n?: string }>(req.cookies.get(OAUTH_COOKIE)?.value);
  if (pending && pending.n !== state.n) return retryOr("Havia outro login aberto. Tente de novo.");

  try {
    const token = await exchangeCode(code, state.v);
    const meRes = await fetch("https://api.spotify.com/v1/me", { headers: { Authorization: `Bearer ${token.access_token}` } });
    if (meRes.status === 403) {
      return fail("Sua conta do Spotify ainda não foi liberada neste app. O dono precisa adicionar seu e-mail em User Management no Spotify Developer Dashboard.");
    }
    if (!meRes.ok) {
      console.error("login: /me respondeu", meRes.status);
      return retryOr("O Spotify não respondeu direito agora. Tente de novo em instantes.");
    }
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
    console.error("login", e);
    const detail = (e as Error).message?.slice(0, 140);
    return retryOr(`Não deu para completar o login agora${detail ? ` (${detail})` : ""}. Tente de novo em instantes.`);
  }
}
