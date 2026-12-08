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
  /** Opcional desde dez/2026 (o Last.fm passou a cobrar o Pro pela API). Sem ela, o site usa o ListenBrainz. */
  hasLastfm: () => Boolean(process.env.LASTFM_API_KEY?.trim()),
  // Haiku 5.5: o mais barato (US$0,10 / US$0,50 por milhão de tokens), uns 40x menos que o Opus.
  claudeModel: () => process.env.CLAUDE_MODEL || "claude-haiku-5-5",
  /** Teto de gasto com IA por mês (US$). Chegou nele, a IA desliga até o mês virar. */
  aiMonthlyLimitUsd: () => {
    const v = Number(process.env.AI_MONTHLY_LIMIT_USD);
    return Number.isFinite(v) && v >= 0 && process.env.AI_MONTHLY_LIMIT_USD ? v : 1;
  },
  supabaseUrl: () => required("SUPABASE_URL"),
  supabaseSecretKey: () => process.env.SUPABASE_SECRET_KEY || required("SUPABASE_SERVICE_ROLE_KEY"),
  sessionSecret: () => required("SESSION_SECRET"),
  cronSecret: () => process.env.CRON_SECRET || null,
  musicbrainzUserAgent: () => process.env.MUSICBRAINZ_USER_AGENT || "garimpo/0.1 (projeto pessoal)",
  hasAnthropic: () => Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN),
};
