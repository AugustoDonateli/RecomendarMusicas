-- Playlist semanal automática, pacote do dia, retrospectiva mensal e "ouvido" (análise do som das prévias).

-- Playlist semanal: liga/desliga, qual playlist do Spotify e quando foi renovada.
alter table app_users add column if not exists weekly_enabled boolean not null default false;
alter table app_users add column if not exists weekly_playlist_id text;
alter table app_users add column if not exists weekly_at timestamptz;

-- Exportações: "manual" (você salvou) ou "weekly" (a playlist semanal, renovada sozinha).
alter table exports add column if not exists kind text not null default 'manual';

-- Pacote do dia: 5 cartas por dia, com raridade; abrir em dias seguidos faz sequência.
create table if not exists daily_packs (
  user_id uuid not null references app_users(id) on delete cascade,
  day date not null,
  cards jsonb not null,
  opened_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (user_id, day)
);

-- Retrospectiva mensal: uma foto do gosto e do mês (pra comparar com o mês anterior).
create table if not exists monthly_snapshots (
  user_id uuid not null references app_users(id) on delete cascade,
  month date not null,
  data jsonb not null,
  created_at timestamptz not null default now(),
  primary key (user_id, month)
);

-- "Ouvido": impressão digital do som de cada faixa (timbre, brilho, dinâmica, ritmo, tonalidade),
-- calculada da prévia de 30 s. Cache global, como o resto do catálogo.
alter table track_features add column if not exists sound real[];

do $$
declare t text;
begin
  foreach t in array array['daily_packs', 'monthly_snapshots'] loop
    execute format('alter table %I enable row level security', t);
  end loop;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on daily_packs, monthly_snapshots from anon, authenticated';
  end if;
end $$;
