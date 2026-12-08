// O pipeline de recomendação: da semente à lista final.
//
// 1. Sementes (depende do modo) → 2. candidatas de várias fontes (comunidade, Deezer, IA)
// → 3. resolve no Spotify → 4. enriquece na hora → 5. filtros duros
// → 6. ranking estágio 1 (modelo bayesiano + Thompson + controles do perfil)
// → 7. ranking estágio 2 (Claude, com dossiê e hipóteses) → 8. calibração → salva.

import { aiCandidates } from "@/lib/ai/candidates";
import { aiAvailable } from "@/lib/ai/budget";
import { describeTracks } from "@/lib/ai/descriptors";
import { rerank } from "@/lib/ai/rerank";
import { analyzeSet, themeText, type SetTheme } from "@/lib/ai/theme";
import { db, must, toReal } from "@/lib/db/supabase";
import { getArtistRows, getCards, getTrackRows, getVectors, patchFeatures, patchFeaturesMany, refreshVectors, type TrackRow } from "@/lib/db/catalog";
import { relatedArtists, searchArtistId } from "@/lib/enrich/deezer";
import { artistTopTracks, communitySource, similarArtistsFor, similarTracksFor, tagTopTracks, type SimilarArtist } from "@/lib/enrich/community";
import { enrichNow } from "@/lib/enrich/queue";
import { FEATURE_LABELS, FEATURE_SEGMENT, SEGMENT_OFFSET, isHiddenFeature, trackScalars } from "@/lib/features/trackVector";
import { freeTagContributions, freeTagsOf, type FreeTag } from "@/lib/features/freeTags";
import { VOCAB } from "@/lib/features/vocabulary";
import { backgroundVectors, lookalikeVectors, presenceOf } from "@/lib/model/background";
import { nearestCluster, type Cluster } from "@/lib/model/clusters";
import { buildFocusProfile, profileText, type FocusProfile, type Rule, type TagRule } from "@/lib/model/profile";
import { effectiveScalars, SCALAR_INFO, setScalar, withTargetScalars, type UserSettings } from "@/lib/model/settings";
import { getLatestDossier } from "@/lib/pipeline/dossier";
import { ensureModel, getLibrary, getSettings, knownTrackIds, type LibraryItem } from "@/lib/pipeline/learning";
import { filterCandidates } from "@/lib/reco/filter";
import { mmrSelect } from "@/lib/reco/mmr";
import { patternTags } from "@/lib/reco/patternTags";
import { discoveryOf, rankCandidates, type RankContext } from "@/lib/reco/rank";
import type { Candidate } from "@/lib/reco/types";
import { calibrate, type CalibrationBucket } from "@/lib/reco/calibration";
import { resolveTracks } from "@/lib/spotify/search";
import { SCALAR_KEYS, type Scalars, type TrackCard } from "@/lib/types";
import { mulberry32, type Rng } from "@/lib/util/random";
import { clamp, normalizeArtist, trackKey } from "@/lib/util/text";
import type { Dossier } from "@/lib/ai/dossier";

export type RecommendMode = "style" | "track" | "playlist" | "random" | "surprise";

export type RecommendRequest = {
  mode: RecommendMode;
  clusterId?: string | null;
  trackId?: string | null;
  playlistId?: string | null;
  distance?: number | null; // 1..10 (modo aleatório)
  count?: number;
  /** Quem pediu, quando não é a tela Descobrir (a lista não aparece lá como "a última"). */
  origin?: "weekly" | "pack" | "swipe";
};

export type RecItem = {
  recommendationId: string;
  trackId: string;
  name: string;
  artists: string[];
  albumImageUrl: string | null;
  durationMs: number | null;
  releaseYear: number | null;
  predictedPct: number;
  reason: string;
  hypothesis: { id: string; statement: string } | null;
  clusterName: string | null;
  sources: string[];
  scalars: Scalars;
};

/** O padrão que o site encontrou numa playlist (ou num dos seus lados), para mostrar na tela. */
export type PatternInfo = {
  kind: "playlist" | "lado";
  name: string;
  size: number;
  theme: string | null; // o fio condutor, nas palavras da IA
  purpose: string | null;
  rules: string[]; // regras medidas: "pra jogar (60% das faixas, contra 8% nas vizinhas)"
  traits: string[];
  avoid: string[];
  tags: string[]; // tags da comunidade usadas para garimpar
  confidence: number | null;
};

export type RecommendResult = { batchId: string; items: RecItem[]; note: string | null; stats: Record<string, number>; pattern: PatternInfo | null };
export type Progress = (message: string, pct: number) => void;

type Raw = {
  artist: string;
  title: string;
  score: number;
  sources: Set<string>;
  seed?: string;
  why?: string;
  hypothesisId?: string | null;
  clusterId?: string | null;
};

class RawPool {
  map = new Map<string, Raw>();
  add(artist: string, title: string, score: number, source: string, extra: Partial<Raw> = {}) {
    if (!artist || !title) return;
    const key = trackKey(artist, title);
    const cur = this.map.get(key);
    if (cur) {
      cur.score = 1 - (1 - cur.score) * (1 - clamp(score)); // várias fontes concordando = mais forte
      cur.sources.add(source);
      cur.seed ??= extra.seed;
      cur.why ??= extra.why;
      cur.hypothesisId ??= extra.hypothesisId;
      cur.clusterId ??= extra.clusterId;
    } else {
      this.map.set(key, { artist, title, score: clamp(score), sources: new Set([source]), ...extra });
    }
  }
}

/** Amostra ponderada sem reposição (Efraimidis–Spirakis). */
function weightedSample<T>(items: T[], weight: (t: T) => number, k: number, rng: Rng): T[] {
  return items
    .map((it) => ({ it, key: Math.pow(rng(), 1 / Math.max(1e-6, weight(it))) }))
    .sort((a, b) => b.key - a.key)
    .slice(0, k)
    .map((x) => x.it);
}

const safe = async <T>(p: Promise<T>, fallback: T): Promise<T> => {
  try {
    return await p;
  } catch {
    return fallback;
  }
};

/** Artistas parecidos com cada um (guardados no banco: o grafo muda devagar). `title` = uma música dele. */
async function cachedSimilarArtists(items: { name: string; title?: string; mbid?: string }[]): Promise<SimilarArtist[][]> {
  const rows = await getArtistRows(items.map((it) => it.name));
  const out = items.map((it) => rows.get(normalizeArtist(it.name))?.similar_artists ?? []);
  const missing = items.flatMap((it, i) => (out[i].length ? [] : [i]));
  if (!missing.length) return out;
  const fresh = await safe(similarArtistsFor(missing.map((i) => items[i]), 25), []);
  await Promise.all(
    missing.map(async (i, k) => {
      const sim = fresh[k] ?? [];
      out[i] = sim;
      if (sim.length) await db().from("artists").upsert({ name_key: normalizeArtist(items[i].name), name: items[i].name, similar_artists: sim }, { onConflict: "name_key" });
    }),
  );
  return out;
}

// ── Calibração: o % previsto vs. o que aconteceu de verdade ───────────

export async function getCalibration(userId: string): Promise<CalibrationBucket[]> {
  const rows = must(
    await db().from("recommendations").select("predicted, outcome").eq("user_id", userId).not("predicted", "is", null).lte("created_at", new Date(Date.now() - 86400000).toISOString()).limit(5000),
    "ler calibração",
  ) as { predicted: number; outcome: number }[];
  const edges = [0, 0.4, 0.6, 0.8, 1.01];
  const buckets: CalibrationBucket[] = [];
  for (let i = 0; i < edges.length - 1; i++) {
    // Só conta recomendações com alguma interação (tocou, avaliou, ouviu depois...).
    const inB = rows.filter((r) => r.predicted >= edges[i] && r.predicted < edges[i + 1] && Math.abs(r.outcome) >= 0.1);
    const n = inB.length;
    buckets.push({
      from: edges[i],
      to: Math.min(1, edges[i + 1]),
      n,
      predicted: n ? inB.reduce((s, r) => s + r.predicted, 0) / n : 0,
      actual: n ? inB.filter((r) => r.outcome >= 0.5).length / n : 0,
    });
  }
  return buckets;
}

function calibrationText(buckets: CalibrationBucket[]): string {
  const used = buckets.filter((b) => b.n >= 5);
  if (!used.length) return "(ainda sem dados suficientes — seja moderado: 55–80% para boas apostas, menos para testes de hipótese)";
  return used.map((b) => `previsto ${Math.round(b.from * 100)}–${Math.round(b.to * 100)}% → acertou ${Math.round(b.actual * 100)}% (${b.n} faixas)`).join("; ");
}

// ── Textos para a IA ────────────────────────────────────────────────

function preferencesText(settings: UserSettings): string {
  const eff = effectiveScalars(settings);
  const lines = SCALAR_KEYS.map((k) => {
    const s = settings.scalars[k];
    const info = SCALAR_INFO[k];
    const mode = s.mode === "auto" ? "aprendido" : s.mode === "locked" ? "travado pelo usuário" : "escolhido pelo usuário";
    return `- ${info.label}: ${Math.round(eff[k] * 100)}% (0% = ${info.left}, 100% = ${info.right}) [${mode}]`;
  });
  if (settings.excludedArtists.length) lines.push(`- Nunca: ${settings.excludedArtists.join(", ")}`);
  if (settings.excludedTags.length) lines.push(`- Gêneros excluídos: ${settings.excludedTags.join(", ")}`);
  if (settings.languages.length) lines.push(`- Só idiomas: ${settings.languages.join(", ")}`);
  if (settings.aiFilter) lines.push("- Sem música gerada por IA");
  lines.push(`- Máximo ${settings.maxPerArtist} por artista`);
  return lines.join("\n");
}

/** Perfil médio (nicho, energia, época…) de um conjunto de faixas. */
async function averageScalars(ids: string[]): Promise<Scalars> {
  const cards = await getCards(ids);
  const sums: Record<string, [number, number]> = {};
  for (const { card } of cards.values()) {
    for (const [k, v] of Object.entries(trackScalars(card))) {
      if (typeof v !== "number") continue;
      const cur = sums[k] ?? [0, 0];
      sums[k] = [cur[0] + v, cur[1] + 1];
    }
  }
  return Object.fromEntries(Object.entries(sums).map(([k, [sum, n]]) => [k, sum / n]));
}

/** Uma linha por faixa para a IA: artista, ano, tags, ouvintes e a descrição (vocal, uso, contexto…). */
function cardLine(card: TrackCard, artists: string[] = card.artists, name: string = card.name): string {
  const tags = (card.tags?.length ? card.tags : card.artistTags ?? []).slice(0, 5).map((t) => t.name).join(", ");
  const ai = card.ai;
  const desc = ai
    ? [
        ai.vocal_gender !== "unknown" ? `vocal ${ai.vocal_gender}` : "",
        ai.vocal_styles?.join("/"),
        ai.production?.join("/"),
        ai.moods?.join("/"),
        ai.scene,
        ai.use_contexts?.length ? `uso: ${ai.use_contexts.join("/")}` : "",
        ai.cultural_contexts?.map((x) => `${x.type}${x.year ? " " + x.year : ""}`).join("/"),
        ai.notable ? `nota: ${ai.notable}` : "",
        ai.free_tags?.length ? `marcas: ${ai.free_tags.join("/")}` : "",
      ]
        .filter(Boolean)
        .join("; ")
    : "";
  const listeners = card.listeners != null ? `${Math.round(card.listeners / 1000)}k ouvintes` : "?";
  return `${artists.join(", ")} – ${name} | ${card.releaseYear ?? "?"} | ${tags || "-"} | ${listeners} | ${desc || "-"}`;
}

const shortCard = (c: Candidate) => cardLine(c.card, c.artists, c.name);

// ── Foco num conjunto (playlist ou um lado): o que o DEFINE ─────────────

type SetFocus = {
  kind: "playlist" | "lado";
  name: string;
  weight: number;
  members: number[][];
  memberCards: TrackCard[];
  /** Marcas livres das faixas do conjunto (para as regras de marca). */
  memberTags: FreeTag[][];
  rest: number[][];
  background: number[][];
  lookalikes: number[][];
  profile: FocusProfile;
  /** Regras do primeiro modelo (contra o resto da biblioteca e música em geral): as mais legíveis. */
  firstRules: Rule[];
  /** O mesmo para as marcas livres (ex.: “letra sobre saudade” em 60% das faixas). */
  firstTagRules: TagRule[];
  theme: SetTheme | null;
};

const ruleLine = (r: { label: string; share: number; contrastShare: number }, contrast: FocusProfile["contrast"]) =>
  `${r.label} — ${Math.round(r.share * 100)}% das faixas (contra ${Math.round(r.contrastShare * 100)}% ${contrast === "candidatas" ? "nas candidatas parecidas" : "fora do conjunto"})`;

/**
 * Treina um modelo só do conjunto: as faixas dele contra o resto da sua biblioteca, música em
 * geral e "parecidas no gênero". Com isso aparece o fio condutor (uso, época, viral, idioma…).
 */
async function prepareFocus(kind: SetFocus["kind"], name: string, memberIds: string[], restIds: string[], weight: number): Promise<SetFocus | null> {
  const ids = memberIds.slice(0, 400);
  const restSlice = restIds.slice(0, 600);
  const [cards, memberVecs, restVecs, restCards] = await Promise.all([getCards(ids), getVectors(ids), getVectors(restSlice), getCards(restSlice)]);
  const members = ids.map((id) => memberVecs.get(id)).filter((v): v is number[] => !!v);
  if (members.length < 5) return null;
  const memberCards = ids.map((id) => cards.get(id)?.card).filter((c): c is TrackCard => !!c);
  const presence = presenceOf(memberCards);
  const background = backgroundVectors(300, presence);
  const lookalikes = lookalikeVectors(memberCards, 300, presence);
  const rest = [...restVecs.values()];
  const memberTags = memberCards.map(freeTagsOf);
  const restTags = [...restCards.values()].map((r) => freeTagsOf(r.card));
  const profile = buildFocusProfile({ members, rest, background, lookalikes, freeTags: { members: memberTags, contrast: restTags } });
  return { kind, name, weight, members, memberCards, memberTags, rest, background, lookalikes, profile, firstRules: profile.rules, firstTagRules: profile.tagRules, theme: null };
}

/** Refaz o modelo do conjunto usando as candidatas desta lista como "vizinhas sem rótulo". */
function refitFocus(f: SetFocus, cands: Candidate[]): void {
  if (cands.length < 10) return;
  f.profile = buildFocusProfile({
    members: f.members,
    rest: f.rest,
    background: f.background,
    lookalikes: f.lookalikes,
    unlabeled: cands.map((c) => c.vector),
    freeTags: { members: f.memberTags, contrast: cands.map((c) => freeTagsOf(c.card)) },
  });
}

function focusText(f: SetFocus): string {
  const parts = [`Padrão medido nas ${f.profile.size} faixas: ${profileText(f.profile) || "(sem traços fortes)"}`];
  if (f.theme) parts.push(themeText(f.theme));
  return parts.join("\n");
}

/** Por que o modelo gostou: as características que mais somaram para esta faixa. */
function modelReason(c: Candidate, mean: number[]): string {
  const features = c.vector
    .map((x, i) => ({ v: x * mean[i], label: FEATURE_LABELS[i].toLowerCase(), i }))
    // (o som é centrado em 0: "som brilhante" só vale como motivo se a faixa é brilhante mesmo)
    .filter((d) => d.v > 0 && !isHiddenFeature(d.i) && (FEATURE_SEGMENT[d.i] !== "sound" || c.vector[d.i] > 0));
  // As marcas livres contam pela marca inteira ("“letra sobre saudade”"), não pelas casas do vetor.
  const tags = freeTagContributions(c.card, mean, SEGMENT_OFFSET.free)
    .filter((t) => t.v > 0)
    .map((t) => ({ v: t.v, label: `“${t.label}”` }));
  const contrib = [...features, ...tags]
    .sort((a, b) => b.v - a.v)
    .slice(0, 2)
    .map((d) => d.label);
  const traits = contrib.length ? `tem ${contrib.join(" e ")}, que pesam muito no seu gosto` : "combina com o seu perfil";
  if (c.why) return c.why;
  if (c.seed) return `${c.seed}; ${traits}.`;
  return `${traits[0].toUpperCase()}${traits.slice(1)}.`;
}

// ── O pipeline ──────────────────────────────────────────────────────

export async function recommend(userId: string, req: RecommendRequest, progress: Progress = () => {}): Promise<RecommendResult> {
  const count = Math.min(30, Math.max(5, req.count ?? 20));
  const seed = Date.now() % 2147483647;
  const rng = mulberry32(seed);
  const stats: Record<string, number> = {};
  // Quanto tempo cada etapa levou (fica salvo junto com a lista, para medir e otimizar).
  const t0 = Date.now();
  let stage = "perfil";
  let stageAt = t0;
  const timeStage = (next: string) => {
    const now = Date.now();
    stats[`ms_${stage}`] = (stats[`ms_${stage}`] ?? 0) + (now - stageAt);
    stage = next;
    stageAt = now;
  };

  progress("Lendo seu perfil e o que o site já aprendeu…", 3);
  let settings = await getSettings(userId);
  const [model, library, dossierRow, known] = await Promise.all([ensureModel(userId), getLibrary(userId, settings), getLatestDossier(userId), knownTrackIds(userId)]);
  const dossier: Dossier | null = dossierRow?.content ?? null;
  const libRows = await getTrackRows([...known.library]);
  const knownKeys = new Set([...libRows.values()].map((t) => trackKey(t.artist_names[0] ?? "", t.name)));
  const knownIsrcs = new Set([...libRows.values()].map((t) => t.isrc).filter((x): x is string => !!x));
  const knownArtistsRank = new Map<string, number>();
  for (const l of library) {
    const a = libRows.get(l.trackId)?.artist_names[0];
    if (a) knownArtistsRank.set(a, (knownArtistsRank.get(a) ?? 0) + l.affinity);
  }
  const knownArtists = [...knownArtistsRank.entries()].sort((a, b) => b[1] - a[1]).map(([a]) => a);
  const excluded = new Set(settings.excludedArtists.map(normalizeArtist));
  const clusters: Cluster[] = model.clusters;

  // ── 1) Sementes ──
  let seeds: TrackRow[] = [];
  let targetVector: number[] | null = null;
  let targetWeight = 0.5;
  let targetClusterId: string | null = null;
  let modeText = "";
  let explorationScale = 1;
  let hypothesisSlots = 2;
  let focus: SetFocus | null = null;
  const excludeIds = new Set<string>();
  const pickSeeds = (items: LibraryItem[], k: number) => weightedSample(items, (l) => l.affinity, k, rng).map((l) => libRows.get(l.trackId)).filter((t): t is TrackRow => !!t);

  if (req.mode === "track" && req.trackId) {
    progress("Entendendo a música escolhida…", 6);
    const rows = await getTrackRows([req.trackId]);
    const t = rows.get(req.trackId);
    if (!t) throw new Error("Música não encontrada. Busque de novo.");
    seeds = [t];
    excludeIds.add(t.spotify_id);
    knownKeys.add(trackKey(t.artist_names[0] ?? "", t.name)); // nada de outra versão da mesma música
    await enrichNow([t.spotify_id], 8000);
    const card = (await getCards([t.spotify_id])).get(t.spotify_id)?.card;
    if (card && !card.ai && (await aiAvailable())) {
      const d = await safe(describeTracks([card], userId), new Map());
      const desc = d.get(t.spotify_id);
      if (desc) await patchFeatures(t.spotify_id, { ai_descriptors: desc }, ["ai", "ok"]);
    }
    targetVector = (await refreshVectors([t.spotify_id])).get(t.spotify_id) ?? null;
    // Os controles automáticos miram a música escolhida (época, energia, nicho…).
    const seedCard = (await getCards([t.spotify_id])).get(t.spotify_id)?.card;
    if (seedCard) settings = withTargetScalars(settings, { ...trackScalars(seedCard), ...(targetVector ? { discovery: discoveryOf(targetVector, clusters) } : {}) });
    targetWeight = 0.7;
    explorationScale = 0.7;
    modeText = `Músicas tipo: ${t.artist_names.join(", ")} – ${t.name}. Procure faixas com a mesma "alma" (clima, vocal, produção, época, cena), não só do mesmo gênero.`;
  } else if (req.mode === "playlist" && req.playlistId) {
    const pl = must(await db().from("user_playlists").select("name").eq("user_id", userId).eq("playlist_id", req.playlistId).maybeSingle(), "ler playlist") as { name: string } | null;
    const items = must(await db().from("user_tracks").select("track_id, affinity, sources").eq("user_id", userId).contains("sources", [`playlist:${req.playlistId}`]), "ler faixas da playlist") as {
      track_id: string;
      affinity: number;
      sources: string[];
    }[];
    if (!items.length) throw new Error("Essa playlist está vazia ou não foi importada.");
    const lib = items.map((i) => ({ trackId: i.track_id, affinity: Math.max(0.2, i.affinity), sources: i.sources }));
    seeds = pickSeeds(lib, 12);
    if (seeds.length < 6) {
      // As faixas da playlist podem não estar na "biblioteca" (ex.: playlist desligada nas fontes).
      const rows = await getTrackRows(lib.map((l) => l.trackId).slice(0, 200));
      seeds = weightedSample(lib.filter((l) => rows.has(l.trackId)), (l) => l.affinity, 12, rng).map((l) => rows.get(l.trackId)!);
    }
    const vecs = await getVectors(lib.map((l) => l.trackId));
    const all = [...vecs.values()];
    if (all.length) targetVector = all[0].map((_, i) => all.reduce((s, v) => s + v[i], 0) / all.length);
    // Os controles automáticos miram a "média" da playlist.
    const plScalars = await averageScalars(lib.slice(0, 300).map((l) => l.trackId));
    if (targetVector) plScalars.discovery = discoveryOf(targetVector, clusters);
    settings = withTargetScalars(settings, plScalars);
    targetWeight = 0.6;
    explorationScale = 0.8;
    lib.forEach((l) => excludeIds.add(l.trackId));
    progress("Descobrindo o padrão da playlist (o que a define)…", 8);
    const inPlaylist = new Set(lib.map((l) => l.trackId));
    const restIds = [...library].filter((l) => !inPlaylist.has(l.trackId)).sort((a, b) => b.affinity - a.affinity).map((l) => l.trackId);
    focus = await prepareFocus("playlist", pl?.name ?? "sem nome", lib.map((l) => l.trackId), restIds, 0.9);
    // Com o modelo da playlist, a "média" dela vira só um desempate (ela borrava padrões como "pra jogar").
    if (focus) targetWeight = 0.1;
    modeText = `Completar a playlist "${pl?.name ?? "sem nome"}" (${items.length} faixas). Exemplos: ${seeds
      .slice(0, 8)
      .map((s) => `${s.artist_names[0]} – ${s.name}`)
      .join("; ")}. As novas faixas devem caber naturalmente nela: siga o FIO CONDUTOR (o que define a playlist), que pode ser o uso, um momento cultural, a época ou o idioma — não só o gênero.`;
  } else if (req.mode === "random") {
    const d = clamp(Math.round(req.distance ?? 5), 1, 10);
    settings = setScalar(settings, "discovery", { value: d / 10, mode: "locked" });
    seeds = pickSeeds(library, 10);
    explorationScale = 1 + d / 4;
    modeText = `Aleatório controlado: distância ${d}/10 do gosto atual (1 = bem perto, 10 = bem longe da bolha, mas ainda com chance real de agradar).`;
  } else if (req.mode === "surprise") {
    settings = setScalar(settings, "discovery", { value: Math.max(0.55, effectiveScalars(settings).discovery), mode: "locked" });
    seeds = pickSeeds(library, 6);
    explorationScale = 1.8;
    hypothesisSlots = Math.ceil(count / 2);
    modeText = "Surpreenda-me: apostas que testam as hipóteses do dossiê e coisas fora da curva — mas cada uma precisa ter um motivo forte para dar certo.";
  } else {
    // Pelo meu estilo (opcionalmente focado num "eu" musical).
    const cluster = req.clusterId ? clusters.find((c) => c.id === req.clusterId) : null;
    let pool = library;
    if (cluster) {
      targetClusterId = cluster.id;
      const top = [...library].sort((a, b) => b.affinity - a.affinity).slice(0, 600);
      const vecs = await getVectors(top.map((l) => l.trackId));
      pool = top.filter((l) => vecs.has(l.trackId) && nearestCluster(vecs.get(l.trackId)!, clusters).id === cluster.id);
      if (pool.length < 5) pool = library;
      else {
        // Foco num lado: os controles automáticos miram o perfil DESSE lado (senão o gosto
        // geral — ex.: mais calmo — puxaria o lado agitado de volta para o resto).
        settings = withTargetScalars(settings, await averageScalars(pool.slice(0, 300).map((l) => l.trackId)));
        targetVector = cluster.centroid;
        targetWeight = 0.55;
        const inSide = new Set(pool.map((l) => l.trackId));
        focus = await prepareFocus("lado", cluster.name ?? cluster.label, pool.map((l) => l.trackId), top.filter((l) => !inSide.has(l.trackId)).map((l) => l.trackId), 0.6);
        if (focus) targetWeight = 0.25;
      }
    }
    seeds = pickSeeds(pool, 12);
    const name = cluster ? cluster.name ?? cluster.label : null;
    modeText = name ? `Pelo meu estilo, focando no meu lado "${name}" (${cluster!.label}).` : "Pelo meu estilo: o melhor do meu gosto atual, cobrindo meus diferentes lados musicais.";
  }
  stats.seeds = seeds.length;

  // O fio condutor do conjunto, nas palavras da IA (lê o nome, as faixas e o padrão medido).
  if (focus && (await aiAvailable())) {
    progress("A IA está lendo a playlist para entender o fio condutor…", 10);
    const lines = weightedSample(focus.memberCards, () => 1, 60, rng).map((c) => cardLine(c));
    focus.theme = await safe(analyzeSet({ userId, name: focus.name, kind: focus.kind, trackLines: lines, profileText: profileText(focus.profile) }), null);
  }
  if (focus) stats.focus_rules = focus.profile.rules.length;
  // O texto do modo, com o padrão do conjunto (atualizado quando o modelo do conjunto é refeito).
  const modeWithFocus = () => (focus ? `${modeText}\n${focusText(focus)}` : modeText);

  // ── 2) Candidatas ──
  timeStage("candidatas");
  progress(`Garimpando candidatas em várias fontes (${communitySource()}, Deezer, IA)…`, 12);
  const raw = new RawPool();
  const seedArtists = [...new Set(seeds.map((s) => s.artist_names[0]).filter(Boolean))].slice(0, 8);

  // (As fontes "lastfm_*" têm esse nome por história: vêm do Last.fm ou do ListenBrainz.)
  const similarTask = (async () => {
    const seedList = seeds.slice(0, 12);
    const perSeed = await safe(similarTracksFor(seedList.map((s) => ({ artists: s.artist_names, title: s.name })), req.mode === "track" ? 50 : 25), []);
    perSeed.forEach((list, i) => {
      const s = seedList[i];
      list.forEach((t) => raw.add(t.artist, t.title, t.match * 0.9, "lastfm_similar", { seed: `Parecida com “${s.name}”, de ${s.artist_names[0]}` }));
    });
    // "Tipo essa": segundo salto a partir das mais parecidas.
    if (req.mode === "track" && perSeed[0]?.length) {
      const hop = perSeed[0].slice(0, 5);
      const second = await safe(similarTracksFor(hop.map((h) => ({ artists: [h.artist], title: h.title, mbid: h.mbid })), 20), []);
      second.forEach((list, i) => list.forEach((t) => raw.add(t.artist, t.title, t.match * hop[i].match * 0.8, "lastfm_similar2", { seed: `Parecida com “${hop[i].title}”, que lembra a sua escolha` })));
    }
  })();

  const artistTask = (async () => {
    const simLists = await cachedSimilarArtists(seedArtists.map((a) => ({ name: a, title: seeds.find((s) => s.artist_names[0] === a)?.name })));
    const agg = new Map<string, { name: string; score: number; via: string; mbid?: string }>();
    simLists.forEach((list, i) =>
      list.forEach((a) => {
        if (excluded.has(normalizeArtist(a.name))) return;
        const cur = agg.get(normalizeArtist(a.name));
        const score = (cur?.score ?? 0) + a.match;
        agg.set(normalizeArtist(a.name), { name: a.name, score, via: cur?.via ?? seedArtists[i], mbid: cur?.mbid ?? a.mbid });
      }),
    );
    // Deezer: artistas relacionados (outro grafo, outra visão).
    const dz = await Promise.all(seedArtists.slice(0, 4).map(async (a) => {
      const id = await safe(searchArtistId(a), null);
      return id ? { via: a, names: await safe(relatedArtists(id, 10), []) } : null;
    }));
    for (const r of dz) {
      r?.names.forEach((n, i) => {
        const k = normalizeArtist(n);
        if (excluded.has(k)) return;
        const cur = agg.get(k);
        agg.set(k, { name: n, score: (cur?.score ?? 0) + 0.6 * (1 - i / 12), via: cur?.via ?? r.via });
      });
    }
    let ranked = [...agg.values()].sort((a, b) => b.score - a.score);
    // Distância maior: segundo salto no grafo de artistas.
    if (req.mode === "random" && (req.distance ?? 5) >= 5) {
      const hop = ranked.slice(3, 9);
      const second = await cachedSimilarArtists(hop.map((h) => ({ name: h.name, mbid: h.mbid })));
      second.forEach((list, i) => list.slice(5, 15).forEach((a) => {
        const k = normalizeArtist(a.name);
        if (!agg.has(k) && !excluded.has(k)) agg.set(k, { name: a.name, score: a.match * 0.5, via: hop[i].name, mbid: a.mbid });
      }));
      ranked = [...agg.values()].sort((a, b) => b.score - a.score);
    }
    const chosen = ranked.slice(0, 16);
    const tops = await Promise.all(chosen.map((a) => safe(artistTopTracks(a.name, 4), [])));
    const maxScore = Math.max(...chosen.map((c) => c.score), 1);
    tops.forEach((list, i) =>
      list.forEach((t, j) => raw.add(chosen[i].name, t.title, (chosen[i].score / maxScore) * 0.75 * (1 - j * 0.1), "artist_graph", { seed: `${chosen[i].name} é próximo de ${chosen[i].via}, que você ouve` })),
    );
  })();

  // Garimpo pelo padrão: as regras claras (ex.: "pra jogar", "anos 80") e as tags da IA viram buscas por tag.
  const minedTags = focus ? patternTags(focus.profile.rules, focus.theme?.lastfm_tags ?? []) : [];
  const patternTask = (async () => {
    if (!minedTags.length) return;
    const lists = await Promise.all(minedTags.map((t) => safe(tagTopTracks(t.tag, 40, 1 + Math.floor(rng() * 2)), [])));
    lists.forEach((list, i) =>
      list.forEach((t, j) => raw.add(t.artist, t.title, 0.55 * (1 - j / 80), "pattern_tag", { seed: `Segue o padrão “${minedTags[i].label}” da ${focus!.kind === "playlist" ? "playlist" : "lado"}` })),
    );
  })();

  const tagTask = (async () => {
    if (!(req.mode === "random" && (req.distance ?? 5) >= 7) && req.mode !== "surprise") return;
    // Tags vizinhas, mas não as centrais do seu gosto.
    const weights = model.posterior.mean.map((m, i) => ({ i, m })).filter((d) => FEATURE_SEGMENT[d.i] === "tags");
    const mid = weights.sort((a, b) => b.m - a.m).slice(6, 20);
    const picks = weightedSample(mid, () => 1, 3, rng);
    const lists = await Promise.all(picks.map((p) => safe(tagTopTracks(VOCAB[p.i - SEGMENT_OFFSET.tags]?.aliases[0] ?? FEATURE_LABELS[p.i], 30, 1 + Math.floor(rng() * 3)), [])));
    lists.forEach((list, i) => list.forEach((t) => raw.add(t.artist, t.title, 0.35, "lastfm_tag", { seed: `Do universo “${FEATURE_LABELS[picks[i].i]}”, vizinho do seu gosto` })));
  })();

  const aiTask = (async () => {
    if (!(await aiAvailable())) return;
    const sample = [...libRows.values()].slice(0, 120).map((t) => `${t.artist_names[0]} – ${t.name}`);
    const sugg = await safe(
      aiCandidates({
        userId,
        dossier,
        modeText: modeWithFocus(),
        preferencesText: preferencesText(settings),
        knownArtists,
        knownSample: sample,
        count: req.mode === "surprise" ? 40 : 25,
        focused: Boolean(focus || targetClusterId || req.mode === "track" || req.mode === "playlist"),
      }),
      [],
    );
    sugg.forEach((s) => raw.add(s.artist, s.title, 0.7, "ai", { why: s.why, hypothesisId: s.hypothesis_id, clusterId: s.cluster_id }));
  })();

  // Uma fonte falhar não derruba as outras.
  await Promise.all([similarTask, artistTask, patternTask, tagTask, aiTask].map((t) => safe(t, undefined)));
  stats.raw = raw.map.size;

  // Pré-filtro barato (antes de gastar buscas no Spotify).
  const perArtist = new Map<string, number>();
  const pre = [...raw.map.entries()]
    .filter(([key, r]) => !knownKeys.has(key) && !excluded.has(normalizeArtist(r.artist)))
    .map(([, r]) => ({ r, s: r.score + 0.12 * (r.sources.size - 1) + (r.sources.has("ai") ? 0.1 : 0) + rng() * 0.05 }))
    .sort((a, b) => b.s - a.s)
    .filter(({ r }) => {
      const k = normalizeArtist(r.artist);
      const n = perArtist.get(k) ?? 0;
      perArtist.set(k, n + 1);
      return n < 3;
    })
    .slice(0, req.mode === "surprise" ? 80 : 110)
    .map((x) => x.r);
  stats.preFiltered = pre.length;
  if (!pre.length) throw new Error("Não achei candidatas. Talvez a biblioteca ainda esteja sendo analisada — tente em alguns minutos.");

  // ── 3) Resolve no Spotify ──
  timeStage("spotify");
  progress(`Encontrando ${pre.length} candidatas no Spotify…`, 35);
  const resolved = await resolveTracks(userId, pre.map((r) => ({ artist: r.artist, title: r.title })));
  const rowsByRaw = pre.map((r) => ({ r, t: resolved.get(trackKey(r.artist, r.title)) })).filter((x): x is { r: Raw; t: TrackRow } => !!x.t);
  const allKnown = new Set([...known.library, ...known.known, ...known.recent, ...excludeIds]);
  const fresh = [...new Map(rowsByRaw.filter((x) => !allKnown.has(x.t.spotify_id)).map((x) => [x.t.spotify_id, x])).values()];
  stats.resolved = fresh.length;
  if (!fresh.length) throw new Error("Todas as candidatas já eram conhecidas. Tente outro modo ou aumente a descoberta.");

  // ── 4) Enriquecimento imediato ──
  timeStage("analise");
  progress("Analisando as candidatas (tags, áudio, época)…", 48);
  const ids = fresh.map((x) => x.t.spotify_id);
  await safe(enrichNow(ids, 15000), 0);
  await refreshVectors(ids);

  const buildCandidates = async (list: typeof fresh): Promise<Candidate[]> => {
    const cards = await getCards(list.map((x) => x.t.spotify_id));
    const vecs = await getVectors(list.map((x) => x.t.spotify_id));
    return list
      .filter((x) => cards.has(x.t.spotify_id) && vecs.has(x.t.spotify_id))
      .map(({ r, t }) => {
        const card = cards.get(t.spotify_id)!.card;
        return {
          trackId: t.spotify_id,
          name: t.name,
          artists: t.artist_names,
          isrc: t.isrc,
          albumImageUrl: t.album_image_url,
          card,
          vector: vecs.get(t.spotify_id)!,
          scalars: trackScalars(card),
          sources: [...r.sources],
          sourceScore: r.score,
          seed: r.seed ?? null,
          why: r.why ?? null,
          hypothesisId: r.hypothesisId ?? null,
          clusterId: r.clusterId ?? null,
        };
      });
  };
  let cands = await buildCandidates(fresh);

  // ── 5) Filtros duros ──
  const filterCtx = {
    knownTrackIds: allKnown,
    knownKeys,
    knownIsrcs,
    excludedArtists: settings.excludedArtists,
    excludedTags: settings.excludedTags,
    languages: settings.languages,
    aiFilter: settings.aiFilter,
  };
  const { kept, stats: fstats } = filterCandidates(cands, filterCtx);
  Object.entries(fstats).forEach(([k, v]) => (stats[`filtered_${k}`] = v));
  cands = kept;

  // ── 6) Ranking estágio 1 ──
  timeStage("modelo");
  progress("Pontuando com o seu modelo pessoal…", 58);
  const negIds = must(
    await db().from("events").select("track_id").eq("user_id", userId).in("type", ["thumb_down", "skip", "remove_export"]).gte("created_at", new Date(Date.now() - 90 * 86400000).toISOString()).limit(300),
    "ler negativos",
  ) as { track_id: string }[];
  const negVecs = [...(await getVectors([...new Set(negIds.map((n) => n.track_id))])).values()];
  const negativeCentroid = negVecs.length >= 3 ? negVecs[0].map((_, i) => negVecs.reduce((s, v) => s + v[i], 0) / negVecs.length) : null;
  const rankCtx = (): RankContext => ({
    posterior: model.posterior,
    settings,
    clusters,
    targetClusterId,
    targetVector,
    targetWeight,
    negativeCentroid,
    focus: focus ? { posterior: focus.profile.posterior, weight: focus.weight } : null,
    rng: mulberry32(seed),
    explorationScale,
  });
  // As candidatas reais (sem rótulo) ensinam ao modelo do conjunto o que NÃO basta (ex.: só o gênero).
  if (focus) refitFocus(focus, cands);
  let ranked = rankCandidates(cands, rankCtx());

  // A IA descreve as melhores que ainda não têm descrição (vocal, produção, contexto cultural…).
  if ((await aiAvailable())) {
    const top = ranked.slice(0, 60).filter((c) => !c.card.ai);
    if (top.length) {
      timeStage("ia_descreve");
      progress(`A IA está ouvindo de perto as ${top.length} melhores candidatas…`, 66);
      const desc = await safe(describeTracks(top.map((c) => c.card), userId), new Map());
      await patchFeaturesMany([...desc].map(([id, d]) => ({ id, patch: { ai_descriptors: d }, source: ["ai", "ok"] as [string, string] })));
      if (desc.size) {
        await db().from("enrichment_jobs").update({ status: "done" }).eq("kind", "ai").in("ref", [...desc.keys()]);
        await refreshVectors([...desc.keys()]);
        const keptIds = new Set(cands.map((c) => c.trackId));
        // Com a descrição da IA (idioma, "feita por IA"…), os filtros rodam de novo.
        const refreshed = filterCandidates(await buildCandidates(fresh.filter((x) => keptIds.has(x.t.spotify_id))), filterCtx);
        stats.filtered_after_ai = refreshed.stats.language + refreshed.stats.ai;
        if (focus) refitFocus(focus, refreshed.kept);
        ranked = rankCandidates(refreshed.kept, rankCtx());
      }
    }
  }
  const pool = mmrSelect(ranked, Math.min(45, ranked.length), { maxPerArtist: settings.maxPerArtist, lambda: 0.85 });
  stats.pool = pool.length;

  // ── 7) Ranking estágio 2 (Claude) ──
  const buckets = await getCalibration(userId);
  let picks: { c: Candidate; pct: number; reason: string; hypothesisId: string | null }[] = [];
  let note: string | null = null;
  const testing = dossier?.hypotheses.filter((h) => h.status === "testing") ?? [];
  if ((await aiAvailable()) && pool.length > count) {
    timeStage("ia_escolhe");
    progress("Escolhendo a dedo as finais e explicando cada uma…", 78);
    try {
      const res = await rerank({
        userId,
        dossier,
        modeText: modeWithFocus(),
        preferencesText: preferencesText(settings),
        calibrationText: calibrationText(buckets),
        candidateLines: pool.map((c, i) => `c${i} | ${shortCard(c)} | modelo ${Math.round((c.predicted ?? 0) * 100)}% | ${c.sources.join("+")}${c.seed ? ` (${c.seed})` : ""}${c.why ? ` [IA: ${c.why}]` : ""}${c.hypothesisId ? ` {testa ${c.hypothesisId}}` : ""}`),
        count,
        hypothesisSlots: testing.length ? Math.min(hypothesisSlots, testing.length * 3) : 0,
      });
      note = res.note;
      const seen = new Set<string>();
      for (const p of res.picks) {
        const idx = Number(p.ref.replace(/^c/, ""));
        const c = pool[idx];
        if (!c || seen.has(c.trackId)) continue;
        seen.add(c.trackId);
        const hyp = p.hypothesis_id && testing.some((h) => h.id === p.hypothesis_id) ? p.hypothesis_id : null;
        picks.push({ c, pct: clamp(p.predicted_like_pct / 100), reason: p.reason || modelReason(c, model.posterior.mean), hypothesisId: hyp });
      }
    } catch (e) {
      stats.rerank_failed = 1;
      note = `(Seleção final pela IA indisponível agora: ${(e as Error).message.slice(0, 120)})`;
    }
  }
  // Sem IA (ou se ela falhar): o modelo decide sozinho, com diversidade.
  if (picks.length < count) {
    const have = new Set(picks.map((p) => p.c.trackId));
    for (const c of pool) {
      if (picks.length >= count) break;
      if (have.has(c.trackId)) continue;
      picks.push({ c, pct: c.predicted ?? 0.5, reason: modelReason(c, model.posterior.mean), hypothesisId: null });
    }
  }
  // Limite por artista (garantia final).
  const perA = new Map<string, number>();
  picks = picks.filter((p) => {
    const k = normalizeArtist(p.c.artists[0] ?? "");
    const n = perA.get(k) ?? 0;
    perA.set(k, n + 1);
    return n < settings.maxPerArtist;
  }).slice(0, count);

  // ── 8) Calibração + salvar ──
  timeStage("salvar");
  progress("Salvando a lista…", 94);
  const pattern: PatternInfo | null = focus
    ? {
        kind: focus.kind,
        name: focus.name,
        size: focus.profile.size,
        theme: focus.theme?.theme ?? null,
        purpose: focus.theme?.purpose ?? null,
        rules: [
          ...focus.firstTagRules.map((r) => ruleLine({ ...r, label: `“${r.label}”` }, "resto")),
          ...focus.profile.tagRules.filter((r) => !focus!.firstTagRules.some((f) => f.key === r.key)).map((r) => ruleLine({ ...r, label: `“${r.label}”` }, focus!.profile.contrast)),
          ...focus.firstRules.map((r) => ruleLine(r, "resto")),
          ...focus.profile.rules.filter((r) => !focus!.firstRules.some((f) => f.i === r.i)).map((r) => ruleLine(r, focus!.profile.contrast)),
        ].slice(0, 5),
        traits: focus.profile.traits.map((t) => t.label),
        avoid: focus.profile.avoid.map((t) => t.label),
        tags: minedTags.map((t) => t.tag),
        confidence: focus.theme?.confidence ?? null,
      }
    : null;
  timeStage("gravar");
  stats.ms_total = Date.now() - t0;
  const batch = must(
    await db().from("recommendation_batches").insert({ user_id: userId, mode: req.origin ?? req.mode, params: { ...req, note, stats, pattern } }).select("id").single(),
    "salvar lote",
  ) as { id: string };
  const trackRows = await getTrackRows(picks.map((p) => p.c.trackId));
  const rows = picks.map((p, i) => {
    const blended = 0.6 * p.pct + 0.4 * (p.c.predicted ?? p.pct);
    const predicted = calibrate(blended, buckets);
    return {
      batch_id: batch.id,
      user_id: userId,
      track_id: p.c.trackId,
      position: i,
      predicted,
      model_score: p.c.modelScore == null ? null : toReal(p.c.modelScore),
      reason: p.reason,
      cluster_id: nearestCluster(p.c.vector, clusters).id,
      hypothesis_id: p.hypothesisId,
      scalars: p.c.scalars,
    };
  });
  const inserted = must(await db().from("recommendations").insert(rows).select("id, track_id"), "salvar recomendações") as { id: string; track_id: string }[];
  const idByTrack = new Map(inserted.map((r) => [r.track_id, r.id]));
  const clusterName = (id: string | null) => {
    const c = clusters.find((x) => x.id === id);
    return c ? c.name ?? c.label : null;
  };

  const items: RecItem[] = rows.map((r, i) => {
    const p = picks[i];
    const t = trackRows.get(r.track_id);
    const h = r.hypothesis_id ? testing.find((x) => x.id === r.hypothesis_id) : null;
    return {
      recommendationId: idByTrack.get(r.track_id)!,
      trackId: r.track_id,
      name: p.c.name,
      artists: p.c.artists,
      albumImageUrl: t?.album_image_url ?? p.c.albumImageUrl ?? null,
      durationMs: t?.duration_ms ?? null,
      releaseYear: p.c.card.releaseYear ?? null,
      predictedPct: Math.round(r.predicted * 100),
      reason: r.reason,
      hypothesis: h ? { id: h.id, statement: h.statement } : null,
      clusterName: clusterName(r.cluster_id),
      sources: p.c.sources,
      scalars: p.c.scalars,
    };
  });
  progress("Pronto!", 100);
  return { batchId: batch.id, items, note, stats, pattern };
}
