// Fila de enriquecimento: busca tags, áudio, ano, BPM e descrições da IA para cada
// faixa, em pedaços pequenos (cada "tick" trabalha alguns segundos e para).
// (Os jobs "lastfm_track" e "lastfm_artist" têm esse nome por história: são as tags e a
// popularidade da comunidade, que vêm do Last.fm ou, sem a chave dele, do ListenBrainz.)

import { collectDescriptorBatch, describeTracks, submitDescriptorBatch } from "@/lib/ai/descriptors";
import { aiAvailable } from "@/lib/ai/budget";
import { chunks, db, inChunks, must } from "@/lib/db/supabase";
import { getArtistRows, getCards, getFeatureRows, getTrackRows, patchFeatures, refreshVectors, yearFromRelease } from "@/lib/db/catalog";
import { artistsCommunity, tracksCommunity, usingLastfm, type ArtistCommunity } from "@/lib/enrich/community";
import { firstReleaseYear } from "@/lib/enrich/musicbrainz";
import { trackByIsrc, trackBySearch, trackWithPreview } from "@/lib/enrich/deezer";
import { soundFromPreview } from "@/lib/features/sound";
import { audioFeatures } from "@/lib/enrich/reccobeats";
import { env } from "@/lib/env";
import { normalizeArtist } from "@/lib/util/text";

export type JobKind = "lastfm_track" | "lastfm_artist" | "audio" | "deezer" | "musicbrainz" | "sound" | "ai";
type Job = { id: number; kind: JobKind; ref: string; priority: number; attempts: number };

const MB_TOP_N = 200; // MusicBrainz é lento (1/s): só para as faixas mais importantes

/**
 * Enriquecimento imediato de faixas específicas (ex.: candidatas a recomendação):
 * áudio, tags do artista e da faixa — em segundos, sem esperar a fila.
 */
export async function enrichNow(trackIds: string[], budgetMs = 15000): Promise<number> {
  if (!trackIds.length) return 0;
  const urgent = new Map(trackIds.map((id) => [id, 2] as const));
  // Sem IA aqui: só as melhores candidatas são descritas pela IA (no pipeline), para não gastar à toa.
  await enqueueForTracks(trackIds, urgent, { ai: false });
  const rows = await getTrackRows(trackIds);
  const refs = [...trackIds, ...new Set([...rows.values()].map((t) => t.artist_names[0]).filter(Boolean))];
  const start = Date.now();
  let total = 0;
  while (Date.now() - start < budgetMs - 2500) {
    const r = await processTick(budgetMs - (Date.now() - start), { refs, kinds: ["audio", "lastfm_artist", "lastfm_track"] });
    total += r.processed;
    if (r.done) break;
  }
  return total;
}

export async function enqueueForTracks(trackIds: string[], priority: Map<string, number> = new Map(), opts: { ai?: boolean } = {}) {
  const tracks = await getTrackRows(trackIds);
  const ranked = [...tracks.values()].sort((a, b) => (priority.get(b.spotify_id) ?? 0) - (priority.get(a.spotify_id) ?? 0));
  const jobs: { kind: JobKind; ref: string; priority: number }[] = [];
  const artists = new Map<string, number>();
  ranked.forEach((t, rank) => {
    const p = Math.round((priority.get(t.spotify_id) ?? 0.3) * 100);
    jobs.push({ kind: "lastfm_track", ref: t.spotify_id, priority: p });
    jobs.push({ kind: "audio", ref: t.spotify_id, priority: p });
    if (opts.ai !== false) jobs.push({ kind: "ai", ref: t.spotify_id, priority: p });
    jobs.push({ kind: "deezer", ref: t.spotify_id, priority: p }); // sem ISRC, procura por nome (e descobre o ISRC)
    jobs.push({ kind: "sound", ref: t.spotify_id, priority: p - 5 }); // ouvido: depois do resto (é o mais pesado)
    if (t.isrc && rank < MB_TOP_N) jobs.push({ kind: "musicbrainz", ref: t.spotify_id, priority: p });
    const a = t.artist_names[0];
    if (a) artists.set(a, Math.max(artists.get(a) ?? 0, p));
  });
  for (const [name, p] of artists) jobs.push({ kind: "lastfm_artist", ref: name, priority: p });
  for (const part of chunks(jobs, 500)) {
    must(await db().from("enrichment_jobs").upsert(part, { onConflict: "kind,ref", ignoreDuplicates: true }), "enfileirar");
  }
}

async function pending(kind: JobKind, limit: number, refs?: string[]): Promise<Job[]> {
  if (refs && refs.length === 0) return [];
  const query = (part?: string[]) => {
    let q = db().from("enrichment_jobs").select("id, kind, ref, priority, attempts").eq("kind", kind).eq("status", "pending");
    if (part) q = q.in("ref", part);
    return q.order("priority", { ascending: false }).order("id").limit(limit);
  };
  if (!refs) return must(await query(), "ler fila") as Job[];
  const all: Job[] = [];
  for (const part of inChunks(refs)) all.push(...(must(await query(part), "ler fila") as Job[]));
  return all.sort((a, b) => b.priority - a.priority || a.id - b.id).slice(0, limit);
}

async function mark(ids: number[], status: "done" | "error" | "pending" | "running", error?: string) {
  if (!ids.length) return;
  for (const part of chunks(ids, 300)) {
    must(await db().from("enrichment_jobs").update({ status, last_error: error ?? null, updated_at: new Date().toISOString() }).in("id", part), "atualizar fila");
  }
}

async function failOrRetry(job: Job, err: unknown) {
  const msg = err instanceof Error ? err.message : String(err);
  const status = job.attempts >= 2 ? "error" : "pending";
  await db().from("enrichment_jobs").update({ status, attempts: job.attempts + 1, last_error: msg.slice(0, 300), updated_at: new Date().toISOString() }).eq("id", job.id);
}

/** Igual ao failOrRetry, mas para muitos jobs de uma vez (ex.: a IA recusou um lote inteiro). */
async function failMany(jobs: Job[], err: unknown) {
  const msg = (err instanceof Error ? err.message : String(err)).slice(0, 300);
  const byAttempts = new Map<number, number[]>();
  for (const j of jobs) byAttempts.set(j.attempts, [...(byAttempts.get(j.attempts) ?? []), j.id]);
  for (const [attempts, ids] of byAttempts) {
    for (const part of chunks(ids, 300)) {
      await db()
        .from("enrichment_jobs")
        .update({ status: attempts >= 2 ? "error" : "pending", attempts: attempts + 1, last_error: msg, updated_at: new Date().toISOString() })
        .in("id", part);
    }
  }
}

export type TickResult = { processed: number; pending: Record<string, number>; batchesInFlight: number; done: boolean };

/** Trabalha por até `budgetMs` e devolve o progresso. */
export async function processTick(budgetMs = 20000, opts: { aiSync?: number; userId?: string; refs?: string[]; kinds?: JobKind[] } = {}): Promise<TickResult> {
  return tick(budgetMs, opts);
}

async function tick(budgetMs: number, opts: { aiSync?: number; userId?: string; refs?: string[]; kinds?: JobKind[] }): Promise<TickResult> {
  const want = (k: JobKind) => !opts.kinds || opts.kinds.includes(k);
  const start = Date.now();
  const timeLeft = () => budgetMs - (Date.now() - start);
  const touched = new Set<string>();
  let processed = 0;

  // ── Áudio (ReccoBeats, em lote) ──
  if (want("audio")) {
    const jobs = await pending("audio", 160, opts.refs);
    if (jobs.length) {
      try {
        const feats = await audioFeatures(jobs.map((j) => j.ref));
        for (const j of jobs) {
          const f = feats.get(j.ref);
          await patchFeatures(j.ref, f ? { audio: f } : {}, ["audio", f ? "ok" : "missing"]);
          touched.add(j.ref);
        }
        await mark(jobs.map((j) => j.id), "done");
        processed += jobs.length;
      } catch (e) {
        await failMany(jobs, e);
      }
    }
  }

  // ── Artistas (tags e ouvintes da comunidade) ──
  if (want("lastfm_artist") && timeLeft() > 3000) {
    let jobs = await pending("lastfm_artist", usingLastfm() ? 24 : 40, opts.refs);
    if (!usingLastfm() && jobs.length) {
      // No ListenBrainz, os artistas vêm junto com as faixas (bloco de baixo). Aqui ficam só os que
      // sobraram: já preenchidos → feito; com faixa ainda na fila → espera por ela; o resto → busca
      // pelo nome no MusicBrainz (1 por segundo).
      const rows = await getArtistRows(jobs.map((j) => j.ref));
      const filled = jobs.filter((j) => rows.get(normalizeArtist(j.ref))?.enriched_at);
      await mark(filled.map((j) => j.id), "done");
      processed += filled.length;
      jobs = jobs.filter((j) => !filled.includes(j));
      if (jobs.length) {
        let q = db().from("enrichment_jobs").select("id", { count: "exact", head: true }).eq("kind", "lastfm_track").eq("status", "pending");
        if (opts.refs) q = q.in("ref", opts.refs.slice(0, 300));
        const { count } = await q;
        if ((count ?? 0) > 0) jobs = [];
      }
      jobs = jobs.slice(0, Math.max(0, Math.floor((timeLeft() - 2500) / 1100)));
    }
    const { results, errors } = await artistsCommunity(jobs.map((j) => j.ref));
    for (const j of jobs) {
      if (errors.has(j.ref)) {
        await failOrRetry(j, errors.get(j.ref));
        continue;
      }
      try {
        const r = results.get(j.ref) ?? null;
        must(
          await db()
            .from("artists")
            .upsert({ name_key: normalizeArtist(j.ref), name: j.ref, lastfm_tags: r?.tags ?? [], lastfm_listeners: r?.listeners ?? null, enriched_at: new Date().toISOString() }, { onConflict: "name_key" }),
          "salvar artista",
        );
        await mark([j.id], "done");
        processed++;
      } catch (e) {
        await failOrRetry(j, e);
      }
    }
  }

  // ── Faixas (tags e popularidade da comunidade) ──
  if (want("lastfm_track") && timeLeft() > 4000) {
    const jobs = await pending("lastfm_track", usingLastfm() ? 36 : 120, opts.refs);
    const rows = await getTrackRows(jobs.map((j) => j.ref));
    const gone = jobs.filter((j) => !rows.has(j.ref));
    await mark(gone.map((j) => j.id), "error", "faixa sumiu");
    const live = jobs.filter((j) => rows.has(j.ref));
    const { results, errors } = await tracksCommunity(
      live.map((j) => {
        const t = rows.get(j.ref)!;
        return { id: j.ref, artists: t.artist_names, title: t.name, deep: j.priority >= 50 };
      }),
    );
    const artists = new Map<string, ArtistCommunity & { name: string }>();
    for (const j of live) {
      if (errors.has(j.ref)) {
        await failOrRetry(j, errors.get(j.ref));
        continue;
      }
      try {
        const r = results.get(j.ref) ?? null;
        await patchFeatures(j.ref, { lastfm_tags: r?.tags ?? [], lastfm_listeners: r?.listeners ?? null, lastfm_playcount: r?.playcount ?? null }, ["lastfm", r ? "ok" : "missing"]);
        if (r?.artist) artists.set(normalizeArtist(r.artist.name), r.artist);
        touched.add(j.ref);
        await mark([j.id], "done");
        processed++;
      } catch (e) {
        await failOrRetry(j, e);
      }
    }
    // O ListenBrainz devolve o artista junto com a faixa: salva e dá baixa na fila dos artistas.
    if (artists.size) {
      const now = new Date().toISOString();
      const list = [...artists.values()];
      must(
        await db()
          .from("artists")
          .upsert(list.map((a) => ({ name_key: normalizeArtist(a.name), name: a.name, lastfm_tags: a.tags, lastfm_listeners: a.listeners, enriched_at: now })), { onConflict: "name_key" }),
        "salvar artistas",
      );
      for (const part of inChunks(list.map((a) => a.name))) {
        await db().from("enrichment_jobs").update({ status: "done", updated_at: now }).eq("kind", "lastfm_artist").eq("status", "pending").in("ref", part);
      }
    }
  }

  // ── Deezer (BPM, popularidade, data) ──
  if (want("deezer") && timeLeft() > 3000) {
    const jobs = await pending("deezer", 40, opts.refs);
    const rows = await getTrackRows(jobs.map((j) => j.ref));
    const feats = await getFeatureRows(jobs.map((j) => j.ref));
    await Promise.all(
      jobs.map(async (j) => {
        const t = rows.get(j.ref);
        if (!t) return mark([j.id], "done");
        try {
          const d = t.isrc ? await trackByIsrc(t.isrc) : t.artist_names[0] ? await trackBySearch(t.artist_names[0], t.name) : null;
          // Faixa que veio só com o básico (histórico): o Deezer completa o ISRC e a capa.
          if (d && !t.isrc && (d.isrc || d.cover)) {
            const fill: Record<string, string> = {};
            if (d.isrc) fill.isrc = d.isrc;
            if (d.cover && !t.album_image_url) fill.album_image_url = d.cover;
            await db().from("tracks").update(fill).eq("spotify_id", t.spotify_id);
          }
          const f = feats.get(j.ref);
          const patch: Record<string, unknown> = {};
          if (d?.bpm) patch.bpm = d.bpm;
          if (d?.rank) patch.deezer_rank = d.rank;
          const dzYear = yearFromRelease(d?.releaseDate);
          const spYear = yearFromRelease(t.release_date);
          if (dzYear && !f?.release_year && (!spYear || dzYear < spYear)) patch.release_year = dzYear;
          await patchFeatures(j.ref, patch, ["deezer", d ? "ok" : "missing"]);
          touched.add(j.ref);
          await mark([j.id], "done");
          processed++;
        } catch (e) {
          await failOrRetry(j, e);
        }
      }),
    );
  }

  // ── MusicBrainz (ano do primeiro lançamento; 1 por segundo) ──
  if (want("musicbrainz") && timeLeft() > 3000) {
    const n = Math.max(0, Math.min(12, Math.floor((timeLeft() - 2000) / 1100)));
    const jobs = n ? await pending("musicbrainz", n, opts.refs) : [];
    const rows = await getTrackRows(jobs.map((j) => j.ref));
    for (const j of jobs) {
      if (timeLeft() < 1500) break;
      const t = rows.get(j.ref);
      try {
        const year = t?.isrc ? await firstReleaseYear(t.isrc) : null;
        const spYear = yearFromRelease(t?.release_date);
        await patchFeatures(j.ref, year && (!spYear || year <= spYear) ? { release_year: year } : {}, ["musicbrainz", year ? "ok" : "missing"]);
        touched.add(j.ref);
        await mark([j.id], "done");
        processed++;
      } catch (e) {
        await failOrRetry(j, e);
      }
    }
  }

  // ── Ouvido (baixa a prévia de 30 s e mede o som; 3 por vez, pra não estourar a memória) ──
  if (want("sound") && timeLeft() > 6000) {
    const jobs = await pending("sound", Math.max(3, Math.min(30, Math.floor((timeLeft() - 4000) / 400))), opts.refs);
    const rows = await getTrackRows(jobs.map((j) => j.ref));
    for (const group of chunks(jobs, 3)) {
      if (timeLeft() < 4000) break;
      await Promise.all(
        group.map(async (j) => {
          const t = rows.get(j.ref);
          if (!t) return mark([j.id], "done");
          try {
            const d = await trackWithPreview(t);
            const s = d?.preview ? await soundFromPreview(d.preview) : null;
            await patchFeatures(j.ref, s ? { sound: s } : {}, ["sound", s ? "ok" : "missing"]);
            if (s) touched.add(j.ref);
            await mark([j.id], "done");
            processed++;
          } catch (e) {
            await failOrRetry(j, e);
          }
        }),
      );
    }
  }

  // ── IA (descrições) ──
  let batchesInFlight = 0;
  if (want("ai") && (await aiAvailable())) {
    // 1) Lotes já enviados: terminaram?
    const batches = must(await db().from("ai_batches").select("id, track_ids").eq("status", "submitted"), "ler lotes") as { id: string; track_ids: string[] }[];
    for (const b of batches) {
      if (timeLeft() < 2000) {
        batchesInFlight++;
        continue;
      }
      try {
        const res = await collectDescriptorBatch(b.id, b.track_ids);
        if (!res) {
          batchesInFlight++;
          continue;
        }
        for (const [id, d] of res) {
          await patchFeatures(id, { ai_descriptors: d }, ["ai", "ok"]);
          touched.add(id);
        }
        const doneIds = b.track_ids.filter((id) => res.has(id));
        const missing = b.track_ids.filter((id) => !res.has(id));
        for (const part of inChunks(doneIds)) await db().from("enrichment_jobs").update({ status: "done" }).eq("kind", "ai").in("ref", part);
        for (const part of inChunks(missing)) await db().from("enrichment_jobs").update({ status: "pending" }).eq("kind", "ai").in("ref", part);
        await db().from("ai_batches").update({ status: "ended" }).eq("id", b.id);
        processed += doneIds.length;
      } catch {
        batchesInFlight++;
      }
    }

    // 2) Novas descrições: só depois das tags da comunidade (para a IA ver as tags).
    const aiJobs = await pending("ai", 500, opts.refs);
    if (aiJobs.length) {
      const lastfmPending = new Set<string>();
      for (const part of inChunks(aiJobs.map((j) => j.ref))) {
        const rows = must(await db().from("enrichment_jobs").select("ref").eq("kind", "lastfm_track").eq("status", "pending").in("ref", part), "ler fila") as { ref: string }[];
        rows.forEach((r) => lastfmPending.add(r.ref));
      }
      const ready = aiJobs.filter((j) => !lastfmPending.has(j.ref));
      const syncN = Math.min(opts.aiSync ?? 0, ready.length);
      if (syncN > 0 && timeLeft() > 8000) {
        const jobs = ready.slice(0, syncN);
        const cards = await getCards(jobs.map((j) => j.ref));
        try {
          const res = await describeTracks([...cards.values()].map((c) => c.card), opts.userId ?? null);
          for (const [id, d] of res) {
            await patchFeatures(id, { ai_descriptors: d }, ["ai", "ok"]);
            touched.add(id);
          }
          await mark(jobs.filter((j) => res.has(j.ref)).map((j) => j.id), "done");
          processed += res.size;
        } catch (e) {
          await failMany(jobs, e);
        }
      } else if (batchesInFlight === 0 && (ready.length >= 25 || (ready.length > 0 && lastfmPending.size === 0))) {
        const jobs = ready.slice(0, 500);
        const cards = await getCards(jobs.map((j) => j.ref));
        const list = jobs.map((j) => cards.get(j.ref)?.card).filter((c): c is NonNullable<typeof c> => !!c);
        if (list.length) {
          // Se a IA falhar (chave inválida, sem créditos…), a análise continua sem ela.
          try {
            const { batchId, trackIds } = await submitDescriptorBatch(list);
            must(await db().from("ai_batches").insert({ id: batchId, track_ids: trackIds }), "salvar lote");
            await mark(jobs.map((j) => j.id), "running");
            batchesInFlight++;
          } catch (e) {
            console.error("lote da IA", e);
            await failMany(jobs, e);
          }
        }
      }
    }
  }

  if (touched.size) await refreshVectors([...touched]);
  if (opts.refs) return { processed, pending: {}, batchesInFlight, done: processed === 0 };

  const counts: Record<string, number> = {};
  // Sem chave da Anthropic, as descrições da IA ficam para depois e não seguram o "pronto".
  const kinds: JobKind[] = ["lastfm_track", "lastfm_artist", "audio", "deezer", "musicbrainz", "sound", ...(env.hasAnthropic() ? (["ai"] as JobKind[]) : [])];
  for (const kind of kinds) {
    const { count } = await db().from("enrichment_jobs").select("id", { count: "exact", head: true }).eq("kind", kind).in("status", ["pending", "running"]);
    counts[kind] = count ?? 0;
  }
  const done = Object.values(counts).every((c) => c === 0);
  return { processed, pending: counts, batchesInFlight, done };
}
