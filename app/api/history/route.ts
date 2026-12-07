// Recebe o resumo do histórico completo do Spotify (em blocos) e junta à biblioteca da pessoa.
// No último bloco: põe as músicas mais ouvidas na fila de análise e reaprende o modelo.

import type { NextRequest } from "next/server";
import { z } from "zod";
import { HttpError, readJson, requireUser, route } from "@/lib/api";
import { chunks, db, must } from "@/lib/db/supabase";
import { enqueueForTracks } from "@/lib/enrich/queue";
import { historyWeight, isHistoryReject } from "@/lib/history/parse";
import { rebuildModel } from "@/lib/pipeline/learning";

export const maxDuration = 300;

const Item = z.object({
  id: z.string().regex(/^[A-Za-z0-9]{22}$/),
  name: z.string().min(1).max(300),
  artist: z.string().min(1).max(300),
  album: z.string().max(300).nullable(),
  streams: z.number().int().min(0),
  skips: z.number().int().min(0),
  ms: z.number().min(0),
  first: z.string().max(40),
  last: z.string().max(40),
});
const Body = z.object({ items: z.array(Item).max(2000), final: z.boolean().optional() });

/** Quantas das mais ouvidas entram na fila de análise (o resto só conta como "já ouvida"). */
const ENRICH_TOP = 2500;

export const POST = route(async (req: NextRequest) => {
  const uid = requireUser(req);
  const parsed = Body.safeParse(await readJson(req));
  if (!parsed.success) throw new HttpError(400, "Arquivo do histórico em formato inesperado.");
  const items = parsed.data.items.filter((it) => it.streams > 0 || isHistoryReject(it));

  if (items.length) {
    // Faixas novas entram no catálogo só com o básico (as que já existem não são tocadas).
    const trackRows = items.map((it) => ({
      spotify_id: it.id,
      name: it.name,
      artist_ids: [],
      artist_names: [it.artist],
      album_name: it.album,
      album_image_url: null,
      release_date: null,
      duration_ms: null,
      isrc: null,
    }));
    for (const part of chunks(trackRows, 500)) {
      must(await db().from("tracks").upsert(part, { onConflict: "spotify_id", ignoreDuplicates: true }), "salvar faixas do histórico");
    }

    // Junta com o que a pessoa já tem: várias fontes somam ("noisy-or"); mandar o arquivo de novo não soma duas vezes.
    const ids = items.map((it) => it.id);
    const existing = new Map<string, { sources: string[]; affinity: number; last_played_at: string | null; plays_seen: number }>();
    for (const part of chunks(ids, 300)) {
      const rows = must(await db().from("user_tracks").select("track_id, sources, affinity, last_played_at, plays_seen").eq("user_id", uid).in("track_id", part), "ler biblioteca") as {
        track_id: string;
        sources: string[];
        affinity: number;
        last_played_at: string | null;
        plays_seen: number;
      }[];
      rows.forEach((r) => existing.set(r.track_id, r));
    }
    const rows = items.map((it) => {
      const reject = isHistoryReject(it);
      const w = reject ? 0.06 : historyWeight(it);
      const src = reject ? "history_skip" : "history";
      const old = existing.get(it.id);
      const sources = [...new Set([...(old?.sources ?? []).filter((s) => s !== "history" && s !== "history_skip"), src])];
      const hadHistory = old?.sources.some((s) => s.startsWith("history"));
      const affinity = !old ? w : hadHistory ? Math.max(old.affinity, w) : 1 - (1 - old.affinity) * (1 - Math.min(0.95, w));
      const last = [old?.last_played_at, it.last].filter(Boolean).sort().pop() ?? null;
      return { user_id: uid, track_id: it.id, sources, affinity, last_played_at: last, plays_seen: Math.max(old?.plays_seen ?? 0, it.streams) };
    });
    for (const part of chunks(rows, 500)) {
      must(await db().from("user_tracks").upsert(part, { onConflict: "user_id,track_id" }), "salvar histórico");
    }
  }

  if (!parsed.data.final) return { ok: true, received: items.length };

  // Fim: as mais ouvidas do histórico (que ainda não foram analisadas) entram na fila; o modelo reaprende.
  const all = must(
    await db().from("user_tracks").select("track_id, affinity").eq("user_id", uid).contains("sources", ["history"]).order("affinity", { ascending: false }).limit(ENRICH_TOP),
    "ler histórico",
  ) as { track_id: string; affinity: number }[];
  await enqueueForTracks(
    all.map((r) => r.track_id),
    new Map(all.map((r) => [r.track_id, r.affinity])),
  );
  await rebuildModel(uid);
  return { ok: true, received: items.length, queued: all.length };
});
