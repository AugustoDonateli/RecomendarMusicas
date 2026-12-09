// "Antes de bombar": no dia em que uma faixa é recomendada, guardamos quantos ouvintes ela tinha na
// comunidade. Uma vez por mês o cron mede de novo. As que cresceram muito viram prova concreta de que
// o site acha música boa antes da massa (algo que um app que recomenda o que já é popular não consegue).

import { db, must } from "@/lib/db/supabase";
import { getTrackRows } from "@/lib/db/catalog";
import { tracksCommunity } from "@/lib/enrich/community";

const today = () => new Date().toISOString().slice(0, 10);
const daysAgo = (n: number) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);

/** Guarda a foto de hoje (no máximo uma por faixa e dia). Faixas sem número de ouvintes ficam de fora. */
export async function snapshotListeners(items: { trackId: string; listeners: number | null; playcount: number | null }[]) {
  const rows = [...new Map(items.filter((i) => i.listeners != null && i.listeners > 0).map((i) => [i.trackId, i])).values()].map((i) => ({
    track_id: i.trackId,
    taken_on: today(),
    listeners: Math.round(i.listeners!),
    playcount: i.playcount == null ? null : Math.round(i.playcount),
  }));
  if (!rows.length) return 0;
  must(await db().from("listener_snapshots").upsert(rows, { onConflict: "track_id,taken_on", ignoreDuplicates: true }), "guardar ouvintes");
  return rows.length;
}

type Snap = { track_id: string; taken_on: string; listeners: number };

/** Acha as faixas cuja última medida tem mais de `staleDays` e mede de novo (lote pequeno, por dia). */
export async function refreshSnapshots({ limit = 60, staleDays = 28 } = {}) {
  const snaps = must(
    await db().from("listener_snapshots").select("track_id, taken_on, listeners").gte("taken_on", daysAgo(400)).order("taken_on", { ascending: true }).limit(20000),
    "ler fotos de ouvintes",
  ) as Snap[];
  const last = new Map<string, string>();
  for (const s of snaps) last.set(s.track_id, s.taken_on);
  const cutoff = daysAgo(staleDays);
  const due = [...last].filter(([, d]) => d <= cutoff).sort((a, b) => a[1].localeCompare(b[1])).slice(0, limit).map(([id]) => id);
  if (!due.length) return { measured: 0, due: 0 };
  const tracks = await getTrackRows(due);
  const items = due.flatMap((id) => {
    const t = tracks.get(id);
    return t ? [{ id, artists: t.artist_names, title: t.name }] : [];
  });
  const { results } = await tracksCommunity(items);
  const measured = await snapshotListeners([...results].map(([trackId, r]) => ({ trackId, listeners: r?.listeners ?? null, playcount: r?.playcount ?? null })));
  return { measured, due: due.length };
}

export type Riser = {
  trackId: string;
  name: string;
  artists: string[];
  albumImageUrl: string | null;
  recommendedOn: string;
  before: number;
  now: number;
  growth: number;
  liked: boolean;
};

/**
 * As faixas recomendadas a este usuário que mais cresceram desde a recomendação.
 * Só conta crescimento de verdade: pelo menos 50% a mais, 3 semanas depois, e com base mínima.
 */
export async function risers(userId: string, { limit = 6, minGrowth = 1.5, minDays = 21 } = {}): Promise<Riser[]> {
  const recs = must(
    await db().from("recommendations").select("track_id, created_at, outcome").eq("user_id", userId).gte("created_at", new Date(Date.now() - 400 * 86400000).toISOString()).limit(5000),
    "ler recomendações",
  ) as { track_id: string; created_at: string; outcome: number | null }[];
  if (!recs.length) return [];
  const first = new Map<string, { on: string; liked: boolean }>();
  for (const r of recs) {
    const on = r.created_at.slice(0, 10);
    const prev = first.get(r.track_id);
    const liked = (r.outcome ?? 0) >= 0.5 || !!prev?.liked;
    if (!prev || on < prev.on) first.set(r.track_id, { on, liked });
    else prev.liked = liked;
  }
  const ids = [...first.keys()];
  const snaps: Snap[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    snaps.push(...(must(await db().from("listener_snapshots").select("track_id, taken_on, listeners").in("track_id", ids.slice(i, i + 200)), "ler fotos de ouvintes") as Snap[]));
  }
  const byTrack = new Map<string, Snap[]>();
  for (const s of snaps) byTrack.set(s.track_id, [...(byTrack.get(s.track_id) ?? []), s]);
  const out: Omit<Riser, "name" | "artists" | "albumImageUrl">[] = [];
  for (const [id, list] of byTrack) {
    const f = first.get(id)!;
    list.sort((a, b) => a.taken_on.localeCompare(b.taken_on));
    // A foto "de antes" é a do dia da recomendação (ou a primeira depois dele).
    const before = list.find((s) => s.taken_on >= f.on) ?? null;
    const latest = list[list.length - 1];
    if (!before || before.listeners < 20) continue;
    const days = (Date.parse(latest.taken_on) - Date.parse(before.taken_on)) / 86400000;
    const growth = latest.listeners / before.listeners;
    if (days >= minDays && growth >= minGrowth) out.push({ trackId: id, recommendedOn: f.on, before: before.listeners, now: latest.listeners, growth, liked: f.liked });
  }
  out.sort((a, b) => Number(b.liked) - Number(a.liked) || b.growth - a.growth);
  const top = out.slice(0, limit);
  const tracks = await getTrackRows(top.map((r) => r.trackId));
  return top.map((r) => {
    const t = tracks.get(r.trackId);
    return { ...r, name: t?.name ?? "?", artists: t?.artist_names ?? [], albumImageUrl: t?.album_image_url ?? null };
  });
}
