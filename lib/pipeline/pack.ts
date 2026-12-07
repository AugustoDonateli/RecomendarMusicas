// Pacote do dia: 5 cartas novas por dia, com raridade. Abrir em dias seguidos faz sequência.

import { db, must } from "@/lib/db/supabase";
import { bestStreak, buildPack, packDay, RARITIES, streakOf, type Rarity } from "@/lib/pack/rarity";
import { recommend, type Progress } from "@/lib/pipeline/recommend";

export type PackCard = {
  recommendationId: string;
  trackId: string;
  name: string;
  artists: string[];
  albumImageUrl: string | null;
  releaseYear: number | null;
  predictedPct: number;
  niche: number | null;
  reason: string;
  rarity: Rarity;
};

export type PackState = {
  day: string;
  cards: PackCard[] | null;
  openedAt: string | null;
  streak: number;
  best: number;
  collection: Record<Rarity, number>;
};

type Row = { day: string; cards: PackCard[]; opened_at: string | null };

export async function getPack(userId: string): Promise<PackState> {
  const day = packDay();
  const rows = must(await db().from("daily_packs").select("day, cards, opened_at").eq("user_id", userId).order("day", { ascending: false }).limit(400), "ler pacotes") as Row[];
  const today = rows.find((r) => r.day === day) ?? null;
  const opened = rows.filter((r) => r.opened_at).map((r) => r.day);
  const collection = Object.fromEntries(RARITIES.map((r) => [r, 0])) as Record<Rarity, number>;
  for (const r of rows) if (r.opened_at) for (const c of r.cards) collection[c.rarity]++;
  return { day, cards: today?.cards ?? null, openedAt: today?.opened_at ?? null, streak: streakOf(opened, day), best: bestStreak(opened), collection };
}

/** Monta o pacote de hoje (se ainda não existe). */
export async function makePack(userId: string, progress: Progress = () => {}): Promise<PackState> {
  const day = packDay();
  const existing = must(await db().from("daily_packs").select("day").eq("user_id", userId).eq("day", day).maybeSingle(), "ler pacote") as { day: string } | null;
  if (!existing) {
    const r = await recommend(userId, { mode: "style", count: 12, origin: "pack" }, progress);
    const cards: PackCard[] = buildPack(r.items.map((i) => ({ ...i, niche: i.scalars.niche ?? null, predicted: i.predictedPct / 100 }))).map((c) => ({
      recommendationId: c.recommendationId,
      trackId: c.trackId,
      name: c.name,
      artists: c.artists,
      albumImageUrl: c.albumImageUrl,
      releaseYear: c.releaseYear,
      predictedPct: c.predictedPct,
      niche: c.niche,
      reason: c.reason,
      rarity: c.rarity,
    }));
    if (!cards.length) throw new Error("Não deu pra montar o pacote de hoje (nenhuma novidade). Tente de novo mais tarde.");
    // ignoreDuplicates: se duas abas montarem ao mesmo tempo, vale o primeiro.
    must(await db().from("daily_packs").upsert({ user_id: userId, day, cards }, { onConflict: "user_id,day", ignoreDuplicates: true }), "salvar pacote");
  }
  return getPack(userId);
}

export async function openPack(userId: string): Promise<PackState> {
  must(await db().from("daily_packs").update({ opened_at: new Date().toISOString() }).eq("user_id", userId).eq("day", packDay()).is("opened_at", null), "abrir pacote");
  return getPack(userId);
}
