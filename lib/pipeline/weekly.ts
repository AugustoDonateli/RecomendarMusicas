// Playlist semanal automática: toda semana o site renova uma playlist "garimpo da semana" no seu Spotify.
// O que você tirar dela conta como "não gostei"; o que ouvir ou curtir depois conta como acerto
// (os sinais de sempre, em lib/spotify/signals.ts).

import { db, must } from "@/lib/db/supabase";
import { recommend, type Progress } from "@/lib/pipeline/recommend";
import { recordSignal } from "@/lib/pipeline/learning";
import { spotify, SpotifyError } from "@/lib/spotify/client";
import { playlistTrackIds } from "@/lib/spotify/signals";

export const WEEKLY_NAME = "garimpo da semana";
export const WEEKLY_SIZE = 30;
/** Renova quando a última tem 6,5 dias ou mais (o cron roda todo dia, então cai sempre no mesmo dia da semana). */
const WEEKLY_EVERY_MS = 6.5 * 86_400_000;

export type WeeklyState = { enabled: boolean; playlistId: string | null; updatedAt: string | null; url: string | null };

export async function getWeekly(userId: string): Promise<WeeklyState> {
  const u = must(await db().from("app_users").select("weekly_enabled, weekly_playlist_id, weekly_at").eq("id", userId).single(), "ler playlist semanal") as {
    weekly_enabled: boolean;
    weekly_playlist_id: string | null;
    weekly_at: string | null;
  };
  return {
    enabled: u.weekly_enabled,
    playlistId: u.weekly_playlist_id,
    updatedAt: u.weekly_at,
    url: u.weekly_playlist_id ? `https://open.spotify.com/playlist/${u.weekly_playlist_id}` : null,
  };
}

export async function setWeeklyEnabled(userId: string, enabled: boolean) {
  must(await db().from("app_users").update({ weekly_enabled: enabled }).eq("id", userId), "salvar playlist semanal");
}

export const weeklyDue = (s: Pick<WeeklyState, "enabled" | "updatedAt">, now = Date.now()) => s.enabled && (!s.updatedAt || now - new Date(s.updatedAt).getTime() >= WEEKLY_EVERY_MS);

/** Gera 30 recomendações novas e troca o conteúdo da playlist semanal (cria a playlist se ainda não existir ou foi apagada). */
export async function refreshWeekly(userId: string, progress: Progress = () => {}): Promise<WeeklyState & { tracks: number; removed: number }> {
  const state = await getWeekly(userId);
  let playlistId = state.playlistId;

  // Antes de trocar: o que a pessoa tirou da semana passada vira sinal negativo.
  let removed = 0;
  const last = must(
    await db().from("exports").select("id, track_ids").eq("user_id", userId).eq("kind", "weekly").order("created_at", { ascending: false }).limit(1).maybeSingle(),
    "ler semana passada",
  ) as { id: string; track_ids: string[] } | null;
  if (playlistId && last) {
    const current = await playlistTrackIds(userId, playlistId);
    if (current === null)
      playlistId = null; // apagou a playlist: cria outra
    else {
      const now = new Set(current);
      const prior = must(await db().from("events").select("track_id").eq("user_id", userId).eq("type", "remove_export").contains("meta", { export_id: last.id }), "ler sinais") as {
        track_id: string;
      }[];
      const done = new Set(prior.map((p) => p.track_id));
      for (const t of last.track_ids.filter((id) => !now.has(id) && !done.has(id))) {
        await recordSignal(userId, { type: "remove_export", trackId: t, recommendationId: null, meta: { export_id: last.id } });
        removed++;
      }
    }
  }

  const result = await recommend(userId, { mode: "style", count: WEEKLY_SIZE, origin: "weekly" }, progress);
  const ids = result.items.map((i) => i.trackId);
  if (!ids.length) throw new Error("Não deu pra montar a playlist desta semana (nenhuma recomendação nova).");
  progress("Atualizando a playlist no seu Spotify…", 96);

  const week = new Date().toLocaleDateString("pt-BR", { day: "numeric", month: "short" });
  const description = `30 garimpadas pra você, renovadas toda semana (esta: ${week}). Tirar uma música ensina o que você não curte.`;
  if (playlistId) {
    try {
      await spotify(userId, `/playlists/${playlistId}/items`, { method: "PUT", body: JSON.stringify({ uris: ids.map((id) => `spotify:track:${id}`) }) });
      await spotify(userId, `/playlists/${playlistId}`, { method: "PUT", body: JSON.stringify({ description }) }).catch(() => null);
    } catch (e) {
      if (!(e instanceof SpotifyError && (e.status === 404 || e.status === 403))) throw e;
      playlistId = null;
    }
  }
  if (!playlistId) {
    const created = await spotify<{ id: string }>(userId, "/me/playlists", { method: "POST", body: JSON.stringify({ name: WEEKLY_NAME, description, public: false }) });
    playlistId = created.id;
    await spotify(userId, `/playlists/${playlistId}/items`, { method: "POST", body: JSON.stringify({ uris: ids.map((id) => `spotify:track:${id}`) }) });
  }

  // As semanas anteriores saem da checagem de "tirou da playlist" (as faixas delas foram trocadas, não tiradas).
  must(await db().from("exports").delete().eq("user_id", userId).eq("kind", "weekly"), "limpar semanas anteriores");
  must(await db().from("exports").insert({ user_id: userId, spotify_playlist_id: playlistId, name: WEEKLY_NAME, track_ids: ids, kind: "weekly" }), "salvar semana");
  const at = new Date().toISOString();
  must(await db().from("app_users").update({ weekly_playlist_id: playlistId, weekly_at: at }).eq("id", userId), "salvar playlist semanal");
  return { enabled: state.enabled, playlistId, updatedAt: at, url: `https://open.spotify.com/playlist/${playlistId}`, tracks: ids.length, removed };
}
