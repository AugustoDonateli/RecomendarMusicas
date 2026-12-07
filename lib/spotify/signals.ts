// Sinais que você dá sem perceber, direto no Spotify:
// ouviu depois uma recomendação, curtiu depois, ou tirou da playlist exportada.

import { chunks, db, must } from "@/lib/db/supabase";
import { recordSignal } from "@/lib/pipeline/learning";
import type { SignalType } from "@/lib/pipeline/signals";
import { spotify, SpotifyError } from "@/lib/spotify/client";

const MIN_INTERVAL_MS = 10 * 60 * 1000;

type RecRow = { id: string; track_id: string; created_at: string };
type PlayedItem = { played_at: string; track: { id: string } | null };
type Recent = { items: PlayedItem[]; cursors?: { after?: string } | null };

export type SignalReport = { skipped: boolean; listened: number; liked: number; removed: number; errors: string[] };

export async function checkSpotifySignals(userId: string, opts: { force?: boolean } = {}): Promise<SignalReport> {
  const report: SignalReport = { skipped: false, listened: 0, liked: 0, removed: 0, errors: [] };
  const user = must(await db().from("app_users").select("last_signal_check_at, recently_played_cursor").eq("id", userId).single(), "ler usuário") as {
    last_signal_check_at: string | null;
    recently_played_cursor: number | null;
  };
  if (!opts.force && user.last_signal_check_at && Date.now() - new Date(user.last_signal_check_at).getTime() < MIN_INTERVAL_MS) {
    return { ...report, skipped: true };
  }
  await db().from("app_users").update({ last_signal_check_at: new Date().toISOString() }).eq("id", userId);

  const since = new Date(Date.now() - 45 * 86400000).toISOString();
  const recs = must(await db().from("recommendations").select("id, track_id, created_at").eq("user_id", userId).gte("created_at", since).order("created_at", { ascending: false }), "ler recomendações") as RecRow[];
  if (!recs.length) return report;
  const recByTrack = new Map<string, RecRow>();
  for (const r of recs) if (!recByTrack.has(r.track_id)) recByTrack.set(r.track_id, r);

  // Sinais que já registramos (para não contar duas vezes).
  const prior = must(
    await db().from("events").select("track_id, type, meta").eq("user_id", userId).in("type", ["listen_later", "listen_repeat", "like_later", "save", "remove_export"]).gte("created_at", since),
    "ler sinais anteriores",
  ) as { track_id: string; type: SignalType; meta: { played_at?: string; export_id?: string } | null }[];
  const has = (track: string, types: SignalType[]) => prior.some((p) => p.track_id === track && types.includes(p.type));
  const seenPlays = new Set(prior.filter((p) => p.meta?.played_at).map((p) => `${p.track_id}|${p.meta!.played_at}`));

  // 1) Ouviu depois, no Spotify.
  try {
    const after = user.recently_played_cursor ?? new Date(recs[recs.length - 1].created_at).getTime();
    const recent = await spotify<Recent>(userId, `/me/player/recently-played?limit=50&after=${after}`);
    const items = (recent?.items ?? []).filter((i) => i.track?.id).sort((a, b) => a.played_at.localeCompare(b.played_at));
    for (const it of items) {
      const rec = recByTrack.get(it.track!.id);
      if (!rec || new Date(it.played_at) < new Date(rec.created_at)) continue;
      const key = `${rec.track_id}|${it.played_at}`;
      if (seenPlays.has(key)) continue;
      seenPlays.add(key);
      const first = !has(rec.track_id, ["listen_later"]);
      await recordSignal(userId, { type: first ? "listen_later" : "listen_repeat", trackId: rec.track_id, recommendationId: rec.id, meta: { played_at: it.played_at } });
      if (first) prior.push({ track_id: rec.track_id, type: "listen_later", meta: null });
      report.listened++;
    }
    const newest = items.length ? new Date(items[items.length - 1].played_at).getTime() : null;
    const cursor = Number(recent?.cursors?.after ?? newest ?? 0);
    if (cursor > (user.recently_played_cursor ?? 0)) await db().from("app_users").update({ recently_played_cursor: cursor }).eq("id", userId);
  } catch (e) {
    report.errors.push(`recentes: ${(e as Error).message}`);
  }

  // 2) Curtiu depois, no Spotify.
  try {
    const toCheck = [...recByTrack.values()].filter((r) => !has(r.track_id, ["like_later", "save"])).slice(0, 200);
    for (const group of chunks(toCheck, 40)) {
      const flags = await libraryContains(userId, group.map((r) => r.track_id));
      for (let i = 0; i < group.length; i++) {
        if (!flags[i]) continue;
        await recordSignal(userId, { type: "like_later", trackId: group[i].track_id, recommendationId: group[i].id });
        report.liked++;
      }
    }
  } catch (e) {
    report.errors.push(`curtidas: ${(e as Error).message}`);
  }

  // 3) Tirou da playlist exportada.
  try {
    const exports = must(
      await db().from("exports").select("id, spotify_playlist_id, track_ids").eq("user_id", userId).gte("created_at", new Date(Date.now() - 90 * 86400000).toISOString()),
      "ler exportações",
    ) as { id: string; spotify_playlist_id: string; track_ids: string[] }[];
    for (const ex of exports.slice(0, 10)) {
      const current = await playlistTrackIds(userId, ex.spotify_playlist_id);
      if (!current) continue;
      const now = new Set(current);
      for (const t of ex.track_ids.filter((id) => !now.has(id))) {
        const rec = recByTrack.get(t);
        await recordSignal(userId, { type: "remove_export", trackId: t, recommendationId: rec?.id ?? null, meta: { export_id: ex.id } });
        report.removed++;
      }
      await db().from("exports").update({ track_ids: current, last_checked_at: new Date().toISOString() }).eq("id", ex.id);
    }
  } catch (e) {
    report.errors.push(`playlists: ${(e as Error).message}`);
  }
  return report;
}

async function libraryContains(userId: string, ids: string[]): Promise<boolean[]> {
  try {
    const uris = ids.map((id) => `spotify:track:${id}`).join(",");
    return await spotify<boolean[]>(userId, `/me/library/contains?uris=${encodeURIComponent(uris)}`);
  } catch (e) {
    if (e instanceof SpotifyError && (e.status === 404 || e.status === 400)) {
      return await spotify<boolean[]>(userId, `/me/tracks/contains?ids=${ids.join(",")}`);
    }
    throw e;
  }
}

export async function playlistTrackIds(userId: string, playlistId: string): Promise<string[] | null> {
  type Item = { item?: { id: string | null } | null; track?: { id: string | null } | null };
  const ids: string[] = [];
  let url: string | null = `/playlists/${playlistId}/items?limit=100`;
  try {
    while (url) {
      const page: { items: Item[]; next: string | null } = await spotify(userId, url);
      for (const it of page.items) {
        const id = (it.item ?? it.track)?.id;
        if (id) ids.push(id);
      }
      url = page.next;
    }
  } catch (e) {
    if (e instanceof SpotifyError && (e.status === 404 || e.status === 403)) return null; // apagada ou sem acesso
    throw e;
  }
  return ids;
}
