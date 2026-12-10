// Checagem da configuração do site: o que falta preencher e se o banco responde.
// Só devolve "ok / não ok" e dicas fixas: nunca valores de chaves nem mensagens internas.

import { db } from "@/lib/db/supabase";
import { env } from "@/lib/env";

export type SetupItem = { id: string; label: string; ok: boolean; level: "required" | "recommended" | "optional"; hint: string };

const has = (name: string) => Boolean(process.env[name]?.trim());

export async function setupStatus(): Promise<{ ok: boolean; items: SetupItem[] }> {
  const onVercel = Boolean(process.env.VERCEL);
  const appUrl = env.appUrl();
  const items: SetupItem[] = [
    {
      id: "app_url",
      label: "Endereço do site (APP_URL)",
      ok: !onVercel || !/127\.0\.0\.1|localhost/.test(appUrl),
      level: "required",
      hint: "Na Vercel, use o endereço público (ex.: https://seu-projeto.vercel.app). O mesmo endereço + /api/auth/callback vai no app do Spotify.",
    },
    { id: "spotify_id", label: "Spotify: Client ID", ok: has("SPOTIFY_CLIENT_ID"), level: "required", hint: "Spotify Developer Dashboard → seu app → Settings." },
    { id: "spotify_secret", label: "Spotify: Client Secret", ok: has("SPOTIFY_CLIENT_SECRET"), level: "optional", hint: "Opcional (o login usa PKCE), mas deixa a renovação do acesso mais robusta." },
    {
      id: "lastfm",
      label: "Last.fm: API key",
      ok: has("LASTFM_API_KEY"),
      level: "optional",
      hint: "Opcional: o Last.fm passou a cobrar o Pro pela API. Sem ela, as tags e as músicas parecidas vêm do ListenBrainz, de graça.",
    },
    {
      id: "anthropic",
      label: "Claude (Anthropic): API key",
      ok: env.hasAnthropic(),
      level: "recommended",
      hint: "Sem ela o site funciona, mas sem dossiê, hipóteses, descrições das faixas e o reranking da IA.",
    },
    { id: "supabase_url", label: "Supabase: URL", ok: has("SUPABASE_URL"), level: "required", hint: "Supabase → Project Settings → API." },
    {
      id: "supabase_key",
      label: "Supabase: Secret key",
      ok: has("SUPABASE_SECRET_KEY") || has("SUPABASE_SERVICE_ROLE_KEY"),
      level: "required",
      hint: "Supabase → Project Settings → API Keys → Secret key (sb_secret_…). Nunca a publishable.",
    },
    {
      id: "session",
      label: "Segredo da sessão (SESSION_SECRET)",
      ok: (process.env.SESSION_SECRET?.length ?? 0) >= 32,
      level: "required",
      hint: "Texto aleatório de 32+ caracteres (o README mostra como gerar).",
    },
    { id: "cron", label: "Segredo do cron (CRON_SECRET)", ok: has("CRON_SECRET"), level: "recommended", hint: "Sem ele a checagem diária (sinais do Spotify, dossiê) fica desligada." },
  ];

  const dbReady = has("SUPABASE_URL") && (has("SUPABASE_SECRET_KEY") || has("SUPABASE_SERVICE_ROLE_KEY"));
  items.push({ id: "database", label: "Banco de dados", level: "required", ...(dbReady ? await checkDatabase() : { ok: false, hint: "Preencha a URL e a Secret key do Supabase." }) });

  const ok = items.every((i) => i.ok || i.level !== "required");
  return { ok, items };
}

async function checkDatabase(): Promise<{ ok: boolean; hint: string }> {
  try {
    const res = await Promise.race([
      db().from("app_users").select("id").limit(1),
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error("timeout")), 8000)),
    ]);
    if (!res.error) {
      // Atualização 0002 (playlist semanal, pacote do dia, retrospectiva, ouvido).
      const v2 = await db().from("daily_packs").select("day").limit(1);
      if (v2.error) return { ok: false, hint: "Falta a atualização do banco: rode supabase/migrations/0002_weekly_pack_monthly_sound.sql no SQL Editor do Supabase." };
      // Atualização 0005 (conferir playlists novas ou editadas no Spotify).
      // Não trava o site: sem ela, a conferência de playlists compara só o total de faixas.
      const v5 = await db().from("user_playlists").select("snapshot_id").limit(1);
      if (v5.error) return { ok: true, hint: "Conectado. Falta rodar supabase/migrations/0005_playlist_sync.sql no SQL Editor do Supabase: sem ela, playlists editadas sem mudar o total de faixas não são relidas." };
      return { ok: true, hint: "Conectado, tabelas encontradas." };
    }
    const { code = "", message = "" } = res.error as { code?: string; message?: string };
    const status = (res as { status?: number }).status;
    if (!status || /fetch failed/i.test(message)) throw new Error("sem conexão");
    if (code === "42501" || /permission denied/i.test(message)) return { ok: false, hint: "Essa chave não tem acesso às tabelas: use a Secret key (sb_secret_…), não a publishable." };
    if (status === 401 || /invalid api key|jwt|unauthorized/i.test(message)) return { ok: false, hint: "A Secret key do Supabase não foi aceita: confira se copiou a chave inteira e do projeto certo." };
    if (code === "42P01" || code === "PGRST205" || /does not exist|could not find the table/i.test(message)) return { ok: false, hint: "As tabelas não existem: rode os arquivos de supabase/migrations/ (0001 e depois 0002) no SQL Editor do Supabase." };
    return { ok: false, hint: "O banco respondeu com erro. Confira a URL e a chave do Supabase." };
  } catch {
    return { ok: false, hint: "Não conectou ao Supabase: confira a URL (https://<id>.supabase.co) e se o projeto não está pausado." };
  }
}
