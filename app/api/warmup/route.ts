import type { NextRequest } from "next/server";
import { requireUser, route } from "@/lib/api";
import { getTrackRows } from "@/lib/db/catalog";
import { db, must } from "@/lib/db/supabase";
import { getLibrary } from "@/lib/pipeline/learning";
import { mulberry32, shuffle } from "@/lib/util/random";

/**
 * "Isso ainda é você?": enquanto a análise roda, a pessoa afina o próprio gosto com músicas da
 * biblioteca. O Spotify mistura o que você ama hoje com o que já enjoou (o top de 1 ano, curtidas
 * antigas); separar uma coisa da outra é o sinal mais valioso que dá pra pedir em poucos toques.
 */
export const GET = route(async (req: NextRequest) => {
  const uid = requireUser(req);
  const library = await getLibrary(uid);
  const answered = new Set(
    (must(await db().from("events").select("track_id").eq("user_id", uid).in("type", ["thumb_up", "outgrown"]), "ler respostas") as { track_id: string }[]).map((e) => e.track_id),
  );
  const has = (l: { sources: string[] }, s: string) => l.sources.includes(s);
  const fresh = library.filter((l) => !answered.has(l.trackId));
  const rng = mulberry32(uid.split("").reduce((a, c) => a + c.charCodeAt(0), 0) + new Date().getUTCDate());
  const pick = (list: typeof fresh, n: number, hint: string) => shuffle(list, rng).slice(0, n).map((l) => ({ id: l.trackId, hint }));

  // O que mais provavelmente "já foi": estava no top do ano, sumiu das últimas semanas.
  const faded = fresh.filter((l) => (has(l, "top_long") || has(l, "top_medium")) && !has(l, "top_short") && !has(l, "recent"));
  const now = fresh.filter((l) => has(l, "top_short") || has(l, "recent"));
  const oldSaved = fresh.filter((l) => has(l, "saved") && !l.sources.some((s) => s.startsWith("top_") || s === "recent"));
  const seen = new Set<string>();
  const picks = [...pick(faded, 6, "Estava no seu top do ano, mas sumiu das últimas semanas"), ...pick(now, 4, "Uma das que você mais ouviu nas últimas semanas"), ...pick(oldSaved, 4, "Você curtiu essa há um tempo")]
    .filter((p) => !seen.has(p.id) && seen.add(p.id));
  // Intercala os tipos (ninguém quer seis "já foi" seguidas).
  const order = shuffle(picks, rng).slice(0, 12);
  const rows = await getTrackRows(order.map((p) => p.id));
  return {
    cards: order
      .map((p) => {
        const t = rows.get(p.id);
        return t ? { trackId: p.id, name: t.name, artists: t.artist_names, image: t.album_image_url, year: t.release_date ? Number(t.release_date.slice(0, 4)) : null, hint: p.hint } : null;
      })
      .filter(Boolean),
    answered: answered.size,
  };
});
