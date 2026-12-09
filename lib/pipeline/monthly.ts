// Retrospectiva mensal: o mês em música (o que mais tocou, o que você garimpou aqui e como o gosto mudou).
// O mês atual é calculado na hora; os anteriores ficam guardados (foto do gosto no fim do mês, pra comparar).

import { getTrackRows } from "@/lib/db/catalog";
import { db, must } from "@/lib/db/supabase";
import { effectiveScalars } from "@/lib/model/settings";
import { packDay } from "@/lib/pack/rarity";
import { getSettings, loadModel } from "@/lib/pipeline/learning";
import { spotify } from "@/lib/spotify/client";
import type { ScalarKey } from "@/lib/types";

export type MonthTrack = { trackId?: string; name: string; artists: string[]; image: string | null };
export type MonthData = {
  month: string; // AAAA-MM
  partial: boolean; // mês ainda em andamento
  stats: { recs: number; played: number; liked: number; later: number; hitRate: number | null; swipes: number; packs: number; legendary: number };
  topTracks: MonthTrack[];
  topArtists: { name: string; image: string | null }[];
  best: (MonthTrack & { reason: string; predictedPct: number; year: number | null }) | null;
  discoveries: MonthTrack[];
  taste: Record<ScalarKey, number>;
  prevTaste: Record<ScalarKey, number> | null;
  clusters: { name: string; size: number }[];
};

const LIKED = ["thumb_up", "swipe_right", "save", "like_later"];
const PLAYED = ["complete", "preview_complete", "partial", "brief", "skip", "swipe_right", "swipe_left"];

export const monthOf = (day = packDay()) => day.slice(0, 7);
export function prevMonth(m: string): string {
  const [y, mo] = m.split("-").map(Number);
  return mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, "0")}`;
}
export function nextMonth(m: string): string {
  const [y, mo] = m.split("-").map(Number);
  return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, "0")}`;
}
/** Começo e fim do mês no horário de Brasília (UTC−3), em ISO. */
function range(m: string): [string, string] {
  const [y, mo] = m.split("-").map(Number);
  const start = new Date(Date.UTC(y, mo - 1, 1, 3));
  const end = new Date(Date.UTC(mo === 12 ? y + 1 : y, mo === 12 ? 0 : mo, 1, 3));
  return [start.toISOString(), end.toISOString()];
}

async function spotifyTops(userId: string): Promise<Pick<MonthData, "topTracks" | "topArtists">> {
  type T = { id: string; name: string; artists: { name: string }[]; album?: { images?: { url: string }[] } };
  type A = { name: string; images?: { url: string }[] };
  const [tracks, artists] = await Promise.all([
    spotify<{ items: T[] }>(userId, "/me/top/tracks?time_range=short_term&limit=5").catch(() => null),
    spotify<{ items: A[] }>(userId, "/me/top/artists?time_range=short_term&limit=5").catch(() => null),
  ]);
  return {
    topTracks: (tracks?.items ?? []).map((t) => ({ trackId: t.id, name: t.name, artists: t.artists.map((a) => a.name), image: t.album?.images?.[0]?.url ?? null })),
    topArtists: (artists?.items ?? []).map((a) => ({ name: a.name, image: a.images?.[0]?.url ?? null })),
  };
}

/** Calcula o mês a partir do que está no banco (e, se pedido, as mais ouvidas do Spotify nas últimas 4 semanas). */
export async function computeMonth(userId: string, m: string, opts: { partial: boolean; withTops: boolean }): Promise<MonthData> {
  const [from, to] = range(m);
  const [recs, events, packs, settings, model, prev] = await Promise.all([
    db().from("recommendations").select("id, track_id, outcome, predicted, reason").eq("user_id", userId).gte("created_at", from).lt("created_at", to).limit(5000),
    db().from("events").select("type, track_id, recommendation_id").eq("user_id", userId).gte("created_at", from).lt("created_at", to).limit(20000),
    db()
      .from("daily_packs")
      .select("cards, opened_at")
      .eq("user_id", userId)
      .gte("day", `${m}-01`)
      .lt("day", `${nextMonth(m)}-01`)
      .not("opened_at", "is", null),
    getSettings(userId),
    loadModel(userId),
    db()
      .from("monthly_snapshots")
      .select("data")
      .eq("user_id", userId)
      .eq("month", `${prevMonth(m)}-01`)
      .maybeSingle(),
  ]);
  const recRows = must(recs, "ler recomendações do mês") as { id: string; track_id: string; outcome: number; predicted: number | null; reason: string | null }[];
  const evRows = must(events, "ler sinais do mês") as { type: string; track_id: string | null; recommendation_id: string | null }[];
  const packRows = must(packs, "ler pacotes do mês") as { cards: { rarity: string }[] }[];
  const prevData = (must(prev, "ler mês anterior") as { data: MonthData } | null)?.data ?? null;

  const byRec = new Map<string, Set<string>>();
  for (const e of evRows) {
    if (!e.recommendation_id) continue;
    const s = byRec.get(e.recommendation_id) ?? new Set<string>();
    s.add(e.type);
    byRec.set(e.recommendation_id, s);
  }
  const has = (id: string, types: string[]) => types.some((t) => byRec.get(id)?.has(t));
  const played = recRows.filter((r) => has(r.id, PLAYED)).length;
  const likedRecs = recRows.filter((r) => has(r.id, LIKED));
  const later = recRows.filter((r) => has(r.id, ["listen_later", "listen_repeat"])).length;
  const tried = recRows.filter((r) => has(r.id, [...PLAYED, ...LIKED, "thumb_down"])).length;

  // O melhor achado: a recomendação que mais deu certo no mês.
  const bestRec = [...recRows].filter((r) => r.outcome > 0).sort((a, b) => b.outcome - a.outcome)[0];
  const discoveryIds = [...new Set(likedRecs.sort((a, b) => b.outcome - a.outcome).map((r) => r.track_id))].slice(0, 8);
  const rows = await getTrackRows([...new Set([...(bestRec ? [bestRec.track_id] : []), ...discoveryIds])]);
  const toTrack = (id: string): MonthTrack | null => {
    const t = rows.get(id);
    return t ? { trackId: id, name: t.name, artists: t.artist_names, image: t.album_image_url } : null;
  };
  const bestRow = bestRec ? rows.get(bestRec.track_id) : null;

  const tops = opts.withTops ? await spotifyTops(userId) : { topTracks: [], topArtists: [] };
  return {
    month: m,
    partial: opts.partial,
    stats: {
      recs: recRows.length,
      played,
      liked: likedRecs.length,
      later,
      hitRate: tried >= 5 ? likedRecs.length / tried : null,
      swipes: evRows.filter((e) => e.type === "swipe_right" || e.type === "swipe_left").length,
      packs: packRows.length,
      legendary: packRows.reduce((s, p) => s + p.cards.filter((c) => c.rarity === "lendaria").length, 0),
    },
    ...tops,
    best:
      bestRec && bestRow
        ? {
            trackId: bestRec.track_id,
            name: bestRow.name,
            artists: bestRow.artist_names,
            image: bestRow.album_image_url,
            reason: bestRec.reason ?? "",
            predictedPct: Math.round((bestRec.predicted ?? 0) * 100),
            year: bestRow.release_date ? Number(bestRow.release_date.slice(0, 4)) : null,
          }
        : null,
    discoveries: discoveryIds.map(toTrack).filter((t): t is MonthTrack => !!t),
    taste: effectiveScalars(settings),
    prevTaste: prevData?.taste ?? null,
    clusters: (model?.clusters ?? []).map((c) => ({ name: c.name ?? c.label, size: c.size })),
  };
}

/** Guarda a foto de um mês que já acabou (uma vez só). */
export async function ensureMonthSnapshot(userId: string, m: string): Promise<MonthData | null> {
  const row = must(await db().from("monthly_snapshots").select("data").eq("user_id", userId).eq("month", `${m}-01`).maybeSingle(), "ler retrospectiva") as { data: MonthData } | null;
  if (row) return row.data;
  const u = must(await db().from("app_users").select("imported_at").eq("id", userId).single(), "ler usuário") as { imported_at: string | null };
  if (!u.imported_at || u.imported_at >= range(m)[1]) return null; // ainda nem usava o site
  // Nos primeiros dias do mês seguinte, "as mais ouvidas das últimas 4 semanas" ainda são desse mês.
  const day = Number(packDay().slice(8, 10));
  const data = await computeMonth(userId, m, { partial: false, withTops: m === prevMonth(monthOf()) && day <= 10 });
  must(
    await db()
      .from("monthly_snapshots")
      .upsert({ user_id: userId, month: `${m}-01`, data }, { onConflict: "user_id,month", ignoreDuplicates: true }),
    "salvar retrospectiva",
  );
  return data;
}

/** Meses com retrospectiva (o atual sempre; os anteriores que ficaram guardados). */
export async function listMonths(userId: string): Promise<string[]> {
  const rows = must(await db().from("monthly_snapshots").select("month").eq("user_id", userId).order("month", { ascending: false }).limit(24), "ler meses") as { month: string }[];
  return [...new Set([monthOf(), ...rows.map((r) => r.month.slice(0, 7))])];
}

export async function getMonth(userId: string, m?: string | null): Promise<{ data: MonthData | null; months: string[] }> {
  const current = monthOf();
  const want = m && /^\d{4}-\d{2}$/.test(m) ? m : current;
  // O mês passado vira foto assim que o novo começa (pra comparar o gosto).
  await ensureMonthSnapshot(userId, prevMonth(current)).catch(() => null);
  const data = want === current ? await computeMonth(userId, current, { partial: true, withTops: true }) : await ensureMonthSnapshot(userId, want);
  return { data, months: await listMonths(userId) };
}
