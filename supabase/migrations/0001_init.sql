-- RecomendarMúsicas: esquema inicial.
-- Rode este arquivo no SQL Editor do Supabase (ou com `supabase db push`).
-- Todas as tabelas têm RLS ligado e NENHUMA policy: só o servidor (chave secreta) acessa.

-- ── Usuários e tokens ────────────────────────────────────────────────
create table if not exists app_users (
  id uuid primary key default gen_random_uuid(),
  spotify_id text unique not null,
  display_name text,
  image_url text,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz,
  last_signal_check_at timestamptz,
  recently_played_cursor bigint,          -- ms do último play já processado
  imported_at timestamptz
);

create table if not exists oauth_tokens (
  user_id uuid primary key references app_users(id) on delete cascade,
  access_token text not null,
  refresh_token text not null,
  expires_at timestamptz not null,
  scope text
);

-- ── Catálogo global (compartilhado entre usuários) ───────────────────
create table if not exists tracks (
  spotify_id text primary key,
  name text not null,
  artist_ids text[] not null default '{}',
  artist_names text[] not null default '{}',
  album_name text,
  album_image_url text,
  release_date text,
  duration_ms int,
  isrc text,
  created_at timestamptz not null default now()
);
create index if not exists tracks_isrc_idx on tracks(isrc);

create table if not exists artists (
  name_key text primary key,              -- nome normalizado
  name text not null,
  spotify_id text,
  lastfm_tags jsonb,                      -- [{name, count}]
  lastfm_listeners bigint,
  similar_artists jsonb,                  -- [{name, match}]
  enriched_at timestamptz
);

-- "Cartão" de cada faixa: tudo que sabemos dela + o vetor de features.
create table if not exists track_features (
  track_id text primary key references tracks(spotify_id) on delete cascade,
  lastfm_tags jsonb,                      -- [{name, count}]
  lastfm_listeners bigint,
  lastfm_playcount bigint,
  deezer_rank int,
  release_year int,
  bpm real,
  audio jsonb,                            -- {energy, valence, danceability, acousticness, instrumentalness, speechiness, tempo}
  ai_descriptors jsonb,
  vector real[],
  vector_version int,
  sources jsonb not null default '{}',    -- {lastfm:'ok'|'missing'|'error', ...}
  updated_at timestamptz not null default now()
);

-- Resolução (artista, título) → faixa do Spotify, para não buscar duas vezes.
create table if not exists resolve_cache (
  key text primary key,                   -- "artista|titulo" normalizado
  track_id text,                          -- null = não encontrada
  created_at timestamptz not null default now()
);

-- ── Biblioteca e modelo de cada usuário ──────────────────────────────
create table if not exists user_tracks (
  user_id uuid not null references app_users(id) on delete cascade,
  track_id text not null references tracks(spotify_id) on delete cascade,
  sources text[] not null default '{}',   -- top_short, top_medium, top_long, saved, recent, playlist:<id>
  affinity real not null default 0,
  first_seen_at timestamptz not null default now(),
  last_played_at timestamptz,
  plays_seen int not null default 0,
  primary key (user_id, track_id)
);
create index if not exists user_tracks_track_idx on user_tracks(track_id);

create table if not exists user_playlists (
  user_id uuid not null references app_users(id) on delete cascade,
  playlist_id text not null,
  name text not null,
  image_url text,
  track_count int not null default 0,
  primary key (user_id, playlist_id)
);

create table if not exists user_models (
  user_id uuid primary key references app_users(id) on delete cascade,
  vector_version int not null,
  mean real[] not null,
  precision real[] not null,
  n_updates int not null default 0,
  clusters jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists user_settings (
  user_id uuid primary key references app_users(id) on delete cascade,
  settings jsonb not null default '{}',
  updated_at timestamptz not null default now()
);

create table if not exists dossiers (
  id bigserial primary key,
  user_id uuid not null references app_users(id) on delete cascade,
  content jsonb not null,
  events_count int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists dossiers_user_idx on dossiers(user_id, created_at desc);

-- ── Recomendações, sinais e exportações ─────────────────────────────
create table if not exists recommendation_batches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references app_users(id) on delete cascade,
  mode text not null,
  params jsonb,
  created_at timestamptz not null default now()
);
create index if not exists batches_user_idx on recommendation_batches(user_id, created_at desc);

create table if not exists recommendations (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references recommendation_batches(id) on delete cascade,
  user_id uuid not null references app_users(id) on delete cascade,
  track_id text not null references tracks(spotify_id),
  position int not null,
  predicted real,
  model_score real,
  reason text,
  cluster_id text,
  hypothesis_id text,
  scalars jsonb,                          -- {niche, energy, era, discovery, instrumental} no momento da recomendação
  outcome real not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists recs_user_idx on recommendations(user_id, created_at desc);
create index if not exists recs_user_track_idx on recommendations(user_id, track_id);
create index if not exists recs_batch_idx on recommendations(batch_id);
create index if not exists recs_track_idx on recommendations(track_id);

create table if not exists events (
  id bigserial primary key,
  user_id uuid not null references app_users(id) on delete cascade,
  track_id text,
  recommendation_id uuid references recommendations(id) on delete set null,
  type text not null,
  value real not null default 0,
  meta jsonb,
  created_at timestamptz not null default now()
);
create index if not exists events_user_idx on events(user_id, created_at);
create index if not exists events_rec_idx on events(recommendation_id);

create table if not exists exports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references app_users(id) on delete cascade,
  spotify_playlist_id text not null,
  name text,
  track_ids text[] not null,
  created_at timestamptz not null default now(),
  last_checked_at timestamptz
);
create index if not exists exports_user_idx on exports(user_id, created_at desc);

-- ── Fila de enriquecimento e lotes da IA ─────────────────────────────
create table if not exists enrichment_jobs (
  id bigserial primary key,
  kind text not null,                     -- lastfm_track, lastfm_artist, deezer, musicbrainz, audio, ai
  ref text not null,
  priority int not null default 0,
  status text not null default 'pending', -- pending, done, error
  attempts int not null default 0,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (kind, ref)
);
create index if not exists jobs_pending_idx on enrichment_jobs(status, kind, priority desc, id);

create table if not exists ai_batches (
  id text primary key,                    -- id do lote na Anthropic
  track_ids text[] not null,
  status text not null default 'submitted',
  created_at timestamptz not null default now()
);

create table if not exists llm_usage (
  id bigserial primary key,
  user_id uuid references app_users(id) on delete set null,
  purpose text not null,
  model text not null,
  input_tokens int not null default 0,
  output_tokens int not null default 0,
  cache_read_tokens int not null default 0,
  cache_write_tokens int not null default 0,
  cost_usd numeric(10, 5) not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists llm_usage_user_idx on llm_usage(user_id, created_at);
create index if not exists llm_usage_created_idx on llm_usage(created_at);

-- Segurança: só o servidor (chave secreta, que ignora RLS) acessa.
do $$
declare t text;
begin
  foreach t in array array[
    'app_users','oauth_tokens','tracks','artists','track_features','resolve_cache',
    'user_tracks','user_playlists','user_models','user_settings','dossiers',
    'recommendation_batches','recommendations','events','exports',
    'enrichment_jobs','ai_batches','llm_usage'
  ] loop
    execute format('alter table %I enable row level security', t);
  end loop;
end $$;

-- Defesa extra: os papéis públicos da API (anon/authenticated) não enxergam nenhuma tabela.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on all tables in schema public from anon, authenticated';
    execute 'revoke all on all sequences in schema public from anon, authenticated';
  end if;
end $$;
