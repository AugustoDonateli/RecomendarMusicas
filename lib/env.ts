// Leitura das variáveis de ambiente com mensagens de erro claras.
// (Só lidas quando usadas, para o build funcionar sem elas.)

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Variável de ambiente ${name} não configurada. Veja o .env.example e o README.`);
  return v;
}

export const env = {
  // Na Vercel, sem APP_URL, usa o domínio de produção do projeto (variável de sistema da Vercel).
  appUrl: () =>
    (process.env.APP_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "http://127.0.0.1:3000")).replace(/\/$/, ""),
  spotifyClientId: () => required("SPOTIFY_CLIENT_ID"),
  spotifyClientSecret: () => process.env.SPOTIFY_CLIENT_SECRET || null,
  lastfmKey: () => required("LASTFM_API_KEY"),
  claudeModel: () => process.env.CLAUDE_MODEL || "claude-opus-5-5",
  supabaseUrl: () => required("SUPABASE_URL"),
  supabaseSecretKey: () => process.env.SUPABASE_SECRET_KEY || required("SUPABASE_SERVICE_ROLE_KEY"),
  sessionSecret: () => required("SESSION_SECRET"),
  cronSecret: () => process.env.CRON_SECRET || null,
  musicbrainzUserAgent: () => process.env.MUSICBRAINZ_USER_AGENT || "RecomendarMusicas/0.1 (projeto pessoal)",
  hasAnthropic: () => Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN),
};
