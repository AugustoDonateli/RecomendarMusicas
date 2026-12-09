-- Playlists conferidas de novo depois da importação: o Spotify muda o snapshot_id a cada edição,
-- então dá pra trazer só as playlists novas ou que mudaram.
alter table user_playlists add column if not exists snapshot_id text;
alter table app_users add column if not exists playlists_synced_at timestamptz;
