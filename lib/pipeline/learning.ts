// O aprendizado: reconstrói o modelo do usuário (biblioteca + todos os sinais),
// aplica cada sinal novo na hora e ajusta os controles do perfil aos poucos.

import { db, must, toRealArray } from "@/lib/db/supabase";
import { getCards, getVectors } from "@/lib/db/catalog";
import { trackScalars, VECTOR_DIM, VECTOR_VERSION } from "@/lib/features/trackVector";
import { backgroundVectors, presenceOf } from "@/lib/model/background";
import { fit, update, type Observation, type Posterior } from "@/lib/model/bayesLogistic";
import { priorPrecision } from "@/lib/model/groups";
import { STEER_SIGNAL, steerVector } from "@/lib/model/steer";
import { findClusters, type Cluster } from "@/lib/model/clusters";
import { defaultSettings, initFromLibrary, learnFromSignal, normalizeSettings, type UserSettings } from "@/lib/model/settings";
import { SIGNAL_WEIGHTS, STEER_EVENT, type SignalType } from "@/lib/pipeline/signals";
import type { Scalars } from "@/lib/types";
import { mulberry32, shuffle } from "@/lib/util/random";

export type LibraryItem = { trackId: string; affinity: number; sources: string[] };

export async function getSettings(userId: string): Promise<UserSettings> {
  const row = must(await db().from("user_settings").select("settings").eq("user_id", userId).maybeSingle(), "ler configurações") as { settings: unknown } | null;
  return normalizeSettings(row?.settings ?? defaultSettings());
}

export async function saveSettings(userId: string, settings: UserSettings) {
  must(await db().from("user_settings").upsert({ user_id: userId, settings, updated_at: new Date().toISOString() }, { onConflict: "user_id" }), "salvar configurações");
}

/** Biblioteca respeitando quais fontes o usuário quer que contem. */
export async function getLibrary(userId: string, settings?: UserSettings): Promise<LibraryItem[]> {
  const s = settings ?? (await getSettings(userId));
  const rows: { track_id: string; affinity: number; sources: string[] }[] = [];
  for (let from = 0; ; from += 1000) {
    const page = must(await db().from("user_tracks").select("track_id, affinity, sources").eq("user_id", userId).range(from, from + 999), "ler biblioteca") as typeof rows;
    rows.push(...page);
    if (page.length < 1000) break;
  }
  const allow = (src: string) => {
    if (src.startsWith("playlist:")) return s.sources.playlists && !s.sources.excludedPlaylists.includes(src.slice(9));
    if (src.startsWith("history")) return s.sources.history !== false; // histórico completo (e as que ele só pulava)
    return (s.sources as unknown as Record<string, boolean>)[src] !== false;
  };
  return rows
    .map((r) => {
      const kept = r.sources.filter(allow);
      // Reduz a afinidade proporcionalmente às fontes desligadas.
      const affinity = kept.length === r.sources.length ? r.affinity : kept.length ? r.affinity * (kept.length / r.sources.length) : 0;
      return { trackId: r.track_id, affinity, sources: kept };
    })
    .filter((r) => r.affinity > 0.05);
}

export type StoredModel = { posterior: Posterior; clusters: Cluster[]; nUpdates: number; updatedAt: string };

export async function loadModel(userId: string): Promise<StoredModel | null> {
  const row = must(await db().from("user_models").select("*").eq("user_id", userId).maybeSingle(), "ler modelo") as {
    mean: number[];
    precision: number[];
    clusters: Cluster[] | null;
    n_updates: number;
    vector_version: number;
    updated_at: string;
  } | null;
  if (!row || row.vector_version !== VECTOR_VERSION || row.mean.length !== VECTOR_DIM) return null;
  return { posterior: { mean: row.mean, precision: row.precision }, clusters: row.clusters ?? [], nUpdates: row.n_updates, updatedAt: row.updated_at };
}

/** Grava só um posterior novo (atualização online), mantendo os grupos do modelo. */
export async function saveModelPosterior(userId: string, posterior: Posterior, m: StoredModel) {
  await saveModel(userId, { posterior, clusters: m.clusters, nUpdates: m.nUpdates + 1 });
}

async function saveModel(userId: string, m: { posterior: Posterior; clusters: Cluster[]; nUpdates: number }) {
  must(
    await db().from("user_models").upsert(
      {
        user_id: userId,
        vector_version: VECTOR_VERSION,
        mean: toRealArray(m.posterior.mean),
        precision: toRealArray(m.posterior.precision),
        clusters: m.clusters,
        n_updates: m.nUpdates,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id" },
    ),
    "salvar modelo",
  );
}

type EventRow = { id: number; track_id: string | null; type: string; value: number; created_at: string; recommendation_id: string | null; meta?: Record<string, unknown> | null };

export async function getEvents(userId: string, sinceDays = 365): Promise<EventRow[]> {
  const since = new Date(Date.now() - sinceDays * 86400000).toISOString();
  const out: EventRow[] = [];
  for (let from = 0; ; from += 1000) {
    const page = must(
      await db().from("events").select("id, track_id, type, value, created_at, recommendation_id, meta").eq("user_id", userId).gte("created_at", since).order("created_at").range(from, from + 999),
      "ler sinais",
    ) as EventRow[];
    out.push(...page);
    if (page.length < 1000) break;
  }
  return out;
}

export type TrainingSet = {
  obs: Observation[];
  positives: LibraryItem[];
  vectors: Map<string, number[]>;
  cards: Awaited<ReturnType<typeof getCards>>;
  settings: UserSettings;
  events: EventRow[];
};

/**
 * Tudo que o modelo aprende: biblioteca (positivos), amostra do catálogo (negativos fracos),
 * "pedidos" de mais/menos de uma característica e todos os sinais, com os recentes pesando mais.
 * `cutoff` e `exclude` servem ao laboratório: treinar só com o passado e testar em músicas novas.
 */
export async function trainingSet(userId: string, opts: { cutoff?: string; exclude?: Set<string>; seed?: number } = {}): Promise<TrainingSet> {
  const settings = await getSettings(userId);
  const exclude = opts.exclude ?? new Set<string>();
  const library = (await getLibrary(userId, settings)).filter((l) => !exclude.has(l.trackId));
  const vectors = await getVectors(library.map((l) => l.trackId));
  // As que a pessoa só pulava no histórico ensinam o contrário; as ouvidas de passagem (peso < 0,12)
  // servem só pra não serem recomendadas de novo, não pra ensinar.
  const rejected = library.filter((l) => vectors.has(l.trackId) && l.sources.length === 1 && l.sources[0] === "history_skip");
  // "Não curto mais" (afinando o gosto): a faixa sai dos positivos e dos seus lados; o sinal negativo entra lá embaixo.
  const all = (await getEvents(userId)).filter((e) => e.value !== 0 && (!opts.cutoff || e.created_at < opts.cutoff));
  const events = all.filter((e) => e.track_id && !exclude.has(e.track_id));
  const steers = all.filter((e) => !e.track_id && e.type === STEER_EVENT);
  const outgrown = new Set(events.filter((e) => e.type === "outgrown").map((e) => e.track_id!));
  const positives = library.filter((l) => vectors.has(l.trackId) && l.affinity >= 0.12 && !outgrown.has(l.trackId) && !(l.sources.length === 1 && l.sources[0] === "history_skip"));

  // Negativos fracos: faixas do catálogo que não estão na biblioteca (ex.: candidatas antigas).
  const libSet = new Set(library.map((l) => l.trackId));
  const sample = must(await db().from("track_features").select("track_id, vector").eq("vector_version", VECTOR_VERSION).limit(3000), "amostra") as { track_id: string; vector: number[] }[];
  // As do catálogo costumam ser parecidas com o seu gosto (foram candidatas), então até 70%
  // do contraste vem delas e o resto de "música em geral" (faixas sintéticas de todos os
  // estilos). No começo, com o catálogo vazio, o contraste é todo de música em geral.
  const target = Math.min(1500, Math.max(200, Math.round(positives.length * 1.2)));
  const negatives = shuffle(
    sample.filter((s) => !libSet.has(s.track_id) && !exclude.has(s.track_id) && s.vector?.length === VECTOR_DIM),
    mulberry32(opts.seed ?? Date.now() % 100000),
  ).slice(0, Math.round(target * 0.7));
  const cards = await getCards(positives.map((p) => p.trackId));
  const presence = presenceOf(positives.flatMap((p) => cards.get(p.trackId)?.card ?? []));
  const background = backgroundVectors(Math.min(600, target - negatives.length), presence);

  const obs: Observation[] = [
    ...positives.map((l) => ({ x: vectors.get(l.trackId)!, signal: 0.3 + 0.7 * l.affinity })),
    ...negatives.map((n) => ({ x: n.vector, signal: -0.2 })),
    ...background.map((x) => ({ x, signal: -0.2 })),
    ...rejected.map((r) => ({ x: vectors.get(r.trackId)!, signal: -0.35 })),
  ];

  // Sinais (comportamento) — decaem com o tempo (meia-vida ~90 dias).
  const now = opts.cutoff ? Date.parse(opts.cutoff) : Date.now();
  const evVectors = await getVectors([...new Set(events.map((e) => e.track_id!))]);
  for (const e of events) {
    const x = evVectors.get(e.track_id!);
    if (!x) continue;
    const ageDays = (now - new Date(e.created_at).getTime()) / 86400000;
    obs.push({ x, signal: Math.max(-1, Math.min(1, e.value * 1.5)) * Math.pow(0.5, ageDays / 90) });
  }
  // "Mais disso / menos disso": vale o último pedido de cada característica, sem decair (é explícito).
  const lastSteer = new Map<string, number>();
  for (const e of steers) {
    const key = typeof e.meta?.key === "string" ? e.meta.key : null;
    if (key) lastSteer.set(key, e.value);
  }
  for (const [key, value] of lastSteer) {
    const v = steerVector(key);
    if (v) obs.push({ x: v.x, signal: Math.sign(value) * STEER_SIGNAL });
  }
  return { obs, positives, vectors, cards, settings, events };
}

export type StoredLab = { brakes?: Record<string, number> | null } & Record<string, unknown>;

export async function loadLab(userId: string): Promise<StoredLab | null> {
  const row = must(await db().from("user_models").select("lab").eq("user_id", userId).maybeSingle(), "ler laboratório") as { lab: StoredLab | null } | null;
  return row?.lab ?? null;
}

/** O prior do usuário: uniforme, com os freios que o laboratório escolheu para os grupos que atrapalham. */
export async function userPrior(userId: string): Promise<Posterior> {
  const lab = await safeLab(userId);
  return { mean: new Array(VECTOR_DIM).fill(0), precision: priorPrecision(lab?.brakes) };
}
const safeLab = (userId: string) => loadLab(userId).catch(() => null);

/**
 * Reconstrói o modelo do zero (ver trainingSet), com o freio por grupo do laboratório.
 */
export async function rebuildModel(userId: string): Promise<StoredModel> {
  const ts = await trainingSet(userId);
  const { obs, positives, vectors, cards, events } = ts;
  let settings = ts.settings;
  const posterior = fit(await userPrior(userId), obs, 30);
  const clusters = findClusters(positives.map((l) => ({ id: l.trackId, x: vectors.get(l.trackId)!, w: l.affinity })));

  // Preserva nomes de clusters dados pela IA, se o centro não mudou muito.
  const previous = await loadModel(userId);
  if (previous?.clusters?.length) {
    for (const c of clusters) {
      const same = previous.clusters.find((p) => p.memberIds.filter((id) => c.memberIds.includes(id)).length >= 4);
      if (same?.name) c.name = same.name;
    }
  }

  const model = { posterior, clusters, nUpdates: events.length };
  await saveModel(userId, model);

  // Primeira vez: os controles partem da média da biblioteca.
  const untouched = Object.values(settings.scalars).every((s) => s.mode === "auto" && s.evidence === 0);
  if (untouched) {
    settings = initFromLibrary(
      settings,
      positives.map((p) => ({ scalars: trackScalars(cards.get(p.trackId)?.card ?? { id: p.trackId, name: "", artists: [] }), weight: p.affinity })),
    );
    await saveSettings(userId, settings);
  }
  return { ...model, updatedAt: new Date().toISOString() };
}

export async function ensureModel(userId: string): Promise<StoredModel> {
  return (await loadModel(userId)) ?? (await rebuildModel(userId));
}

/**
 * Registra um sinal e aprende com ele na hora: atualiza o modelo (online),
 * os controles do perfil (deriva sutil) e o resultado da recomendação.
 */
export async function recordSignal(userId: string, s: { type: SignalType; trackId: string; recommendationId?: string | null; meta?: Record<string, unknown> }) {
  // Prévia de 30 s ouvida até o fim vale menos que a faixa inteira (vale também para clientes antigos).
  if (s.type === "complete" && s.meta?.preview === true) s = { ...s, type: "preview_complete" };
  const value = SIGNAL_WEIGHTS[s.type];
  must(
    await db().from("events").insert({ user_id: userId, track_id: s.trackId, recommendation_id: s.recommendationId ?? null, type: s.type, value, meta: s.meta ?? null }),
    "salvar sinal",
  );
  if (value === 0) return;

  // Resultado da recomendação (para calibrar e testar hipóteses).
  let scalars: Scalars | null = null;
  if (s.recommendationId) {
    const rec = must(await db().from("recommendations").select("outcome, scalars").eq("id", s.recommendationId).maybeSingle(), "ler recomendação") as { outcome: number; scalars: Scalars | null } | null;
    if (rec) {
      scalars = rec.scalars;
      await db().from("recommendations").update({ outcome: Math.max(-1, Math.min(2, rec.outcome + value)) }).eq("id", s.recommendationId);
    }
  }

  // Modelo: atualização online.
  const model = await loadModel(userId);
  const vec = (await getVectors([s.trackId])).get(s.trackId);
  if (model && vec) {
    const posterior = update(model.posterior, { x: vec, signal: Math.max(-1, Math.min(1, value * 1.5)) });
    await saveModel(userId, { posterior, clusters: model.clusters, nUpdates: model.nUpdates + 1 });
  }

  // Controles do perfil: deriva sutil na direção do que você curte.
  if (!scalars) {
    const card = (await getCards([s.trackId])).get(s.trackId)?.card;
    scalars = card ? trackScalars(card) : null;
  }
  if (scalars) {
    const settings = await getSettings(userId);
    await saveSettings(userId, learnFromSignal(settings, scalars, value));
  }
}

/** Faixas que o usuário já conhece (biblioteca + "já conheço" + recomendadas recentemente). */
export async function knownTrackIds(userId: string): Promise<{ library: Set<string>; known: Set<string>; recent: Set<string> }> {
  const library = new Set((await getLibrary(userId, { ...defaultSettings() })).map((l) => l.trackId));
  const events = must(await db().from("events").select("track_id").eq("user_id", userId).eq("type", "known"), "ler conhecidas") as { track_id: string }[];
  const since = new Date(Date.now() - 30 * 86400000).toISOString();
  const recent = must(await db().from("recommendations").select("track_id").eq("user_id", userId).gte("created_at", since), "ler recentes") as { track_id: string }[];
  return { library, known: new Set(events.map((e) => e.track_id)), recent: new Set(recent.map((r) => r.track_id)) };
}

export async function deleteUserData(userId: string) {
  for (const t of ["events", "recommendations", "recommendation_batches", "exports", "daily_packs", "monthly_snapshots", "dossiers", "user_models", "user_settings", "user_playlists", "user_tracks", "oauth_tokens"]) {
    await db().from(t).delete().eq("user_id", userId);
  }
  await db().from("app_users").delete().eq("id", userId);
}



/** Guarda os nomes que a IA deu aos clusters. */
export async function saveClusterNames(userId: string, names: Map<string, string>) {
  const model = await loadModel(userId);
  if (!model) return;
  const clusters = model.clusters.map((c) => (names.has(c.id) ? { ...c, name: names.get(c.id) } : c));
  await db().from("user_models").update({ clusters }).eq("user_id", userId);
}
