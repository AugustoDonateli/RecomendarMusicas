-- Trabalhos longos (importar a biblioteca, gerar uma lista) rodam no servidor e guardam o progresso
-- aqui. Recarregar a página, trocar de página ou abrir outra aba não perde nada: a página só
-- volta a acompanhar o trabalho que já está andando.

create table if not exists jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references app_users(id) on delete cascade,
  kind text not null,                                 -- 'import' | 'recommend'
  status text not null default 'running',             -- running | done | error
  params jsonb,
  progress jsonb not null default '{}'::jsonb,        -- {message, pct, ...detalhes}
  result jsonb,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),      -- batimento: parado há muito tempo = interrompido
  finished_at timestamptz
);
create index if not exists jobs_user_kind_idx on jobs(user_id, kind, created_at desc);
-- Um só trabalho de cada tipo andando por pessoa (duas abas não importam duas vezes).
create unique index if not exists jobs_one_running_idx on jobs(user_id, kind) where status = 'running';

do $$
begin
  execute 'alter table jobs enable row level security';
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on jobs from anon, authenticated';
  end if;
end $$;
