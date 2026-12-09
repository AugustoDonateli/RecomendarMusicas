-- Medir antes de mexer: cada lista mistura escolhas de duas "políticas" (ex.: a IA e o modelo) e
-- grava quem escolheu cada faixa. O resultado (ouviu, salvou, pulou) diz qual política acerta mais.

alter table recommendations add column if not exists arm text;            -- 'ia' | 'modelo' | 'combinador' | 'manual' | 'viagem'
alter table recommendations add column if not exists model_rank smallint;  -- posição na ordem do modelo (0 = a melhor)
alter table recommendations add column if not exists ai_rank smallint;     -- posição na escolha da IA (null = a IA não escolheu)
alter table recommendations add column if not exists factors jsonb;        -- fatores do ranking, em escala log (treinam o combinador)
alter table recommendations add column if not exists traits jsonb;         -- os motivos clicáveis ("mais disso / menos disso")
create index if not exists recs_factors_idx on recommendations(created_at) where factors is not null;

-- Laboratório de cada modelo: freio escolhido, grupos de características que ajudam ou atrapalham.
alter table user_models add column if not exists lab jsonb;

-- Parâmetros aprendidos com todo mundo junto (ex.: os pesos do combinador).
create table if not exists app_params (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

-- "Antes de bombar": quantos ouvintes cada faixa recomendada tinha, ao longo do tempo.
create table if not exists listener_snapshots (
  track_id text not null references tracks(spotify_id) on delete cascade,
  taken_on date not null,
  listeners bigint,
  playcount bigint,
  primary key (track_id, taken_on)
);

do $$
begin
  execute 'alter table app_params enable row level security';
  execute 'alter table listener_snapshots enable row level security';
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on app_params from anon, authenticated';
    execute 'revoke all on listener_snapshots from anon, authenticated';
  end if;
end $$;
