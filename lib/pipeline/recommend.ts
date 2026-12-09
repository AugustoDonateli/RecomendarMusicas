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
import { getArtistRows, getCards, getFeatureRows, getTrackRows, getVectors, patchFeatures, patchFeaturesMany, refreshVectors, type TrackRow } from "@/lib/db/catalog";
import { combinerReady, loadCombiner, type CombinerState } from "@/lib/reco/combiner";
import { teamDraft } from "@/lib/reco/interleave";
import { traitsFor, type Trait } from "@/lib/model/steer";
import { nowListening } from "@/lib/spotify/now";
import { relatedArtists, searchArtistId } from "@/lib/enrich/deezer";
import { artistTopTracks, communitySource, similarArtistsFor, similarTracksFor, tagTopTracks, type SimilarArtist } from "@/lib/enrich/community";
import { enrichNow } from "@/lib/enrich/queue";
import { FEATURE_LABELS, FEATURE_SEGMENT, SEGMENT_OFFSET, cosine, trackScalars } from "@/lib/features/trackVector";
import { freeTagsOf, type FreeTag } from "@/lib/features/freeTags";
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
import { byCombiner, discoveryOf, rankCandidates, type RankContext } from "@/lib/reco/rank";
import type { Candidate } from "@/lib/reco/types";
import { calibrate, type CalibrationBucket } from "@/lib/reco/calibration";
import { snapshotListeners } from "@/lib/pipeline/risers";
import { syncPlaylists } from "@/lib/spotify/playlists";
import { resolveTracks } from "@/lib/spotify/search";
import { SCALAR_KEYS, type Scalars, type TrackCard } from "@/lib/types";
import { mulberry32, type Rng } from "@/lib/util/random";
import { clamp, normalizeArtist, trackKey } from "@/lib/util/text";
import type { Dossier } from "@/lib/ai/dossier";

export type RecommendMode = "style" | "track" | "playlist" | "random" | "surprise" | "journey" | "now";

export type RecommendRequest = {
  mode: RecommendMode;
  clusterId?: string | null;
  trackId?: string | null;
  playlistId?: string | null;
  distance?: number | null; // 1..10 (modo aleatório)
  /** Viagem: de qual lado sai e para qual vai ("fora" ou vazio = para fora da bolha). */
  fromClusterId?: string | null;
  toClusterId?: string | null;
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
  /** Os motivos clicáveis ("mais disso / menos disso"). */
  traits: Trait[];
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

/** Qual experimento esta lista fez (quem escolheu cada faixa fica em `recommendations.arm`). */
export type ExperimentInfo = { name: "ia_vs_modelo" | "combinador_vs_manual"; arms: [string, string] } | null;
export type RecommendResult = { batchId: string; items: RecItem[]; note: string | null; stats: Record<string, number>; pattern: PatternInfo | null; experiment: ExperimentInfo; journey: { from: string; to: string | null } | null };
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
  const contrib = traitsFor(c.card, c.vector, mean, 2).map((t) => t.label);
  const traits = contrib.length ? `tem ${contrib.join(" e ")}, que pesam muito no seu gosto` : "combina com o seu perfil";
  if (c.why) return c.why;
  if (c.seed) return `${c.seed}; ${traits}.`;
  return `${traits[0].toUpperCase()}${traits.slice(1)}.`;
}

/**
 * Qual experimento esta lista faz. A IA só é chamada quando ela é um dos lados (o outro experimento
 * sai mais barato). Enquanto o combinador não tem resultados suficientes, ele seria igual ao manual.
 */
export function chooseExperiment(o: { ai: boolean; combiner: boolean; mode: RecommendMode; rng: Rng }): ExperimentInfo {
  if (o.mode === "surprise" || o.mode === "journey") return null; // surpresa = hipóteses (IA); viagem = ordem própria
  const options: NonNullable<ExperimentInfo>[] = [];
  if (o.ai) options.push({ name: "ia_vs_modelo", arms: ["ia", "modelo"] });
  if (o.combiner) options.push({ name: "combinador_vs_manual", arms: ["combinador", "manual"] });
  if (!options.length) return null;
  return options[Math.floor(o.rng() * options.length)];
}

const vecMean = (vs: number[][]) => (vs.length ? vs[0].map((_, i) => vs.reduce((s, v) => s + v[i], 0) / vs.length) : null);

/**
 * A viagem: as faixas são distribuídas ao longo do caminho de A até B (cada etapa pega a melhor
 * faixa que fica perto daquele ponto do caminho) e a lista sai na ordem do caminho.
 */
const unit = (v: number[]) => {
  const n = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
  return v.map((x) => x / n);
};

export function journeyOrder(ranked: Candidate[], fromRaw: number[], toRaw: number[], count: number, maxPerArtist: number, poolSize = Math.max(count * 3, 45)): { c: Candidate; t: number }[] {
  // Tudo na esfera unitária (os centros dos lados já são normalizados).
  const from = unit(fromRaw);
  const to = unit(toRaw);
  const d = to.map((x, i) => x - from[i]);
  const dd = d.reduce((s, x) => s + x * x, 0) || 1;
  // Só as boas candidatas entram: a viagem escolhe a ORDEM, não rebaixa o filtro do seu gosto. Sem isso,
  // uma etapa do caminho onde só há coisas que você rejeita (ex.: metal entre o folk e o eletrônico)
  // pegaria a "menos pior" de lá.
  const pool = [...ranked].sort((a, b) => (b.finalScore ?? 0) - (a.finalScore ?? 0)).slice(0, poolSize);
  const items = pool.map((c) => {
    const u = unit(c.vector);
    const t = clamp(u.reduce((s, x, i) => s + (x - from[i]) * d[i], 0) / dd);
    const point = from.map((x, i) => x + t * d[i]);
    return { c, t, s: (c.finalScore ?? 0) * (0.35 + 0.65 * clamp(cosine(c.vector, point))) };
  });
  const perArtist = new Map<string, number>();
  const used = new Set<string>();
  const take = (it: (typeof items)[number]) => {
    const a = normalizeArtist(it.c.artists[0] ?? "");
    if ((perArtist.get(a) ?? 0) >= maxPerArtist || used.has(it.c.trackId)) return false;
    perArtist.set(a, (perArtist.get(a) ?? 0) + 1);
    used.add(it.c.trackId);
    return true;
  };
  const out: { c: Candidate; t: number }[] = [];
  for (let b = 0; b < count; b++) {
    const lo = b / count;
    const hi = (b + 1) / count;
    const best = items.filter((it) => it.t >= lo && (it.t < hi || (b === count - 1 && it.t <= 1))).sort((x, y) => y.s - x.s);
    for (const it of best) if (take(it)) {
      out.push(it);
      break;
    }
  }
  // Etapas sem faixa: completa com as melhores que sobraram (e reordena pelo caminho).
  for (const it of items.slice().sort((x, y) => y.s - x.s)) {
    if (out.length >= count) break;
    if (take(it)) out.push(it);
  }
  return out.sort((x, y) => x.t - y.t);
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
  const libRows = await getTrackRows([...known.library, ...known.known, ...known.recent]);
  // Tudo que não deve voltar (biblioteca, "já conheço", recomendadas nos últimos 30 dias) sai já no
  // pré-filtro: senão essas faixas ocupam as vagas por artista e só caem depois da busca no Spotify.
  const knownKeys = new Set([...libRows.values()].map((t) => trackKey(t.artist_names[0] ?? "", t.name)));
  const knownIsrcs = new Set([...known.library].map((id) => libRows.get(id)?.isrc).filter((x): x is string => !!x));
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
  let journey: { from: Cluster; to: Cluster | null } | null = null;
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
    const playlistId = req.playlistId;
    const readItems = async () =>
      must(await db().from("user_tracks").select("track_id, affinity, sources").eq("user_id", userId).contains("sources", [`playlist:${playlistId}`]), "ler faixas da playlist") as {
        track_id: string;
        affinity: number;
        sources: string[];
      }[];
    let items = await readItems();
    if (!items.length) {
      // Criada ou editada há pouco no Spotify: confere agora em vez de dizer que está vazia.
      progress("Buscando a playlist no Spotify…", 5);
      await syncPlaylists(userId).catch((e) => console.error("conferir playlists", e));
      items = await readItems();
    }
    if (!items.length) throw new Error("Essa playlist está vazia no Spotify (ou não é sua nem colaborativa).");
    const pl = must(await db().from("user_playlists").select("name").eq("user_id", userId).eq("playlist_id", playlistId).maybeSingle(), "ler playlist") as { name: string } | null;
    const lib = items.map((i) => ({ trackId: i.track_id, affinity: Math.max(0.2, i.affinity), sources: i.sources }));
    // Faixas que ainda não passaram pela análise (playlist nova): uma rodada rápida antes de medir o padrão.
    const feats = await getFeatureRows(lib.slice(0, 300).map((l) => l.trackId));
    const raw = lib
      .map((l) => l.trackId)
      .filter((id) => {
        const f = feats.get(id);
        return !f || (!f.lastfm_tags?.length && !f.audio);
      })
      .slice(0, 80);
    if (raw.length >= Math.min(5, lib.length)) {
      progress("Analisando as faixas novas da playlist…", 6);
      await enrichNow(raw, 12000);
      await refreshVectors(raw);
    }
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
  } else if (req.mode === "journey") {
    // Viagem: de um lado seu até outro (ou para fora da bolha), uma música puxando a outra.
    const from = clusters.find((c) => c.id === req.fromClusterId) ?? [...clusters].sort((a, b) => b.weight - a.weight)[0];
    if (!from) throw new Error("Seu modelo ainda não tem lados. Tente de novo quando a análise terminar.");
    const to = req.toClusterId && req.toClusterId !== "fora" ? (clusters.find((c) => c.id === req.toClusterId && c.id !== from.id) ?? null) : null;
    journey = { from, to };
    const top = [...library].sort((a, b) => b.affinity - a.affinity).slice(0, 600);
    const vecs = await getVectors(top.map((l) => l.trackId));
    const side = (c: Cluster) => top.filter((l) => vecs.has(l.trackId) && nearestCluster(vecs.get(l.trackId)!, clusters).id === c.id);
    seeds = [...pickSeeds(side(from).length >= 3 ? side(from) : library, to ? 7 : 9), ...(to ? pickSeeds(side(to).length >= 3 ? side(to) : library, 7) : [])];
    if (!to) settings = setScalar(settings, "discovery", { value: Math.max(0.6, effectiveScalars(settings).discovery), mode: "locked" });
    explorationScale = to ? 1.1 : 1.6;
    hypothesisSlots = 0;
    const fromName = from.name ?? from.label;
    modeText = to
      ? `Viagem do meu lado "${fromName}" até o lado "${to.name ?? to.label}": faixas que fazem a transição aos poucos, do primeiro clima para o segundo, uma puxando a outra. Inclua faixas-ponte, que tenham um pé em cada lado.`
      : `Viagem do meu lado "${fromName}" para fora da bolha: começa familiar e vai se afastando aos poucos para estilos vizinhos que eu ainda não ouço, sempre com um motivo forte para agradar.`;
  } else if (req.mode === "now") {
    // A vibe de agora: o que está tocando e o que tocou nas últimas horas.
    progress("Vendo o que você está ouvindo agora…", 6);
    const recent = await nowListening(userId);
    if (!recent.length) throw new Error("Não achei nada tocando agora nem nas últimas 3 horas no seu Spotify. Dá play em alguma coisa e tenta de novo.");
    const ids = recent.map((t) => t.spotify_id);
    ids.forEach((id) => excludeIds.add(id));
    recent.forEach((t) => knownKeys.add(trackKey(t.artist_names[0] ?? "", t.name)));
    await enrichNow(ids, 8000);
    const vecs = await refreshVectors(ids);
    // As mais recentes pesam mais (a de agora vale o dobro da de 3 horas atrás).
    const weighted = ids.flatMap((id, i) => (vecs.has(id) ? [vecs.get(id)!.map((x) => x * (1 - i / (ids.length * 2)))] : []));
    targetVector = vecMean(weighted);
    const nowScalars = await averageScalars(ids);
    if (targetVector) nowScalars.discovery = discoveryOf(targetVector, clusters);
    settings = withTargetScalars(settings, nowScalars);
    seeds = recent.slice(0, 10);
    // Mesmo peso do "tipo essa música": o pedido é o mesmo (continue nesse clima).
    targetWeight = 0.7;
    explorationScale = 0.8;
    modeText = `Continuar a vibe de agora: o que eu ouvi nas últimas horas (${recent
      .slice(0, 6)
      .map((t) => `${t.artist_names[0]} – ${t.name}`)
      .join("; ")}). Mesma energia, clima e cena, sem repetir essas.`;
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
    if ((req.mode === "random" && (req.distance ?? 5) >= 5) || (journey && !journey.to)) {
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
    if (!(req.mode === "random" && (req.distance ?? 5) >= 7) && req.mode !== "surprise" && !(journey && !journey.to)) return;
    // Tags vizinhas, mas não as centrais do seu gosto.
    const weights = model.posterior.mean.map((m, i) => ({ i, m })).filter((d) => FEATURE_SEGMENT[d.i] === "tags");
    const mid = weights.sort((a, b) => b.m - a.m).slice(6, 20);
    const picks = weightedSample(mid, () => 1, 3, rng);
    const lists = await Promise.all(picks.map((p) => safe(tagTopTracks(VOCAB[p.i - SEGMENT_OFFSET.tags]?.aliases[0] ?? FEATURE_LABELS[p.i], 30, 1 + Math.floor(rng() * 3)), [])));
    lists.forEach((list, i) => list.forEach((t) => raw.add(t.artist, t.title, 0.35, "lastfm_tag", { seed: `Do universo “${FEATURE_LABELS[picks[i].i]}”, vizinho do seu gosto` })));
  })();

  const aiTask = (async () => {
    if (!(await aiAvailable())) return;
    const sample = [...known.library].flatMap((id) => libRows.get(id) ?? []).slice(0, 120).map((t) => `${t.artist_names[0]} – ${t.name}`);
    const sugg = await safe(
      aiCandidates({
        userId,
        dossier,
        modeText: modeWithFocus(),
        preferencesText: preferencesText(settings),
        knownArtists,
        knownSample: sample,
        count: req.mode === "surprise" ? 40 : 25,
        focused: Boolean(focus || targetClusterId || req.mode === "track" || req.mode === "playlist" || req.mode === "now" || journey),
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
  // O combinador (pesos aprendidos com os resultados de todo mundo): só entra quando já sabe algo.
  const combiner: CombinerState | null = await safe(loadCombiner(), null);
  const combinerOn = combinerReady(combiner);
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
    combiner: combinerOn ? combiner.weights : null,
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
  const modelRank = new Map(pool.map((c, i) => [c.trackId, i]));
  ranked.forEach((c, i) => modelRank.has(c.trackId) || modelRank.set(c.trackId, pool.length + i));

  type Pick = { c: Candidate; pct: number; reason: string; hypothesisId: string | null; arm: string; aiRank: number | null; step?: string };
  const testing = dossier?.hypotheses.filter((h) => h.status === "testing") ?? [];
  const testingIds = new Set(testing.map((h) => h.id));
  const modelPick = (c: Candidate, arm: string): Pick => ({
    c,
    pct: c.predicted ?? 0.5,
    reason: modelReason(c, model.posterior.mean),
    hypothesisId: c.hypothesisId && testingIds.has(c.hypothesisId) ? c.hypothesisId : null,
    arm,
    aiRank: null,
  });
  const buckets = await getCalibration(userId);
  let picks: Pick[] = [];
  let note: string | null = null;
  const aiOn = await aiAvailable();
  const experiment = journey ? null : chooseExperiment({ ai: aiOn && pool.length > count, combiner: combinerOn, mode: req.mode, rng });
  stats.experiment = experiment ? (experiment.name === "ia_vs_modelo" ? 1 : 2) : 0;

  if (journey) {
    // ── 7) Viagem: a ordem do caminho é o produto (sem a IA reordenar). ──
    timeStage("viagem");
    progress("Traçando o caminho, uma música puxando a outra…", 80);
    const fromName = journey.from.name ?? journey.from.label;
    let toVec = journey.to?.centroid ?? null;
    if (!toVec) {
      // Para fora da bolha: o destino é a região das melhores candidatas mais distantes do seu gosto.
      const far = ranked.slice(0, 80).sort((a, b) => (b.scalars.discovery ?? 0) - (a.scalars.discovery ?? 0)).slice(0, 10);
      toVec = vecMean(far.map((c) => unit(c.vector)));
    }
    const toName = journey.to ? (journey.to.name ?? journey.to.label) : "fora da bolha";
    const path = toVec ? journeyOrder(ranked, journey.from.centroid, toVec, count, settings.maxPerArtist) : ranked.slice(0, count).map((c, i) => ({ c, t: i / count }));
    picks = path.map(({ c, t }, i) => {
      const step =
        i === 0 ? `Ponto de partida, bem no seu lado ${fromName}` : t < 0.34 ? `Ainda no seu lado ${fromName}` : t < 0.67 ? `No meio do caminho entre ${fromName} e ${toName}` : journey!.to ? `Chegando no seu lado ${toName}` : "Já do lado de fora da bolha";
      const p = modelPick(c, "viagem");
      return { ...p, reason: `${step}. ${p.reason}`, step };
    });
  } else {
    // ── 7) Ranking estágio 2: as políticas que competem nesta lista ──
    let aiList: Pick[] = [];
    const needAi = aiOn && pool.length > count && (experiment?.name === "ia_vs_modelo" || (!experiment && aiOn));
    if (needAi) {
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
          const c = pool[Number(p.ref.replace(/^c/, ""))];
          if (!c || seen.has(c.trackId)) continue;
          seen.add(c.trackId);
          const hyp = p.hypothesis_id && testingIds.has(p.hypothesis_id) ? p.hypothesis_id : null;
          aiList.push({ c, pct: clamp(0.6 * clamp(p.predicted_like_pct / 100) + 0.4 * (c.predicted ?? 0.5)), reason: p.reason || modelReason(c, model.posterior.mean), hypothesisId: hyp, arm: "ia", aiRank: aiList.length });
        }
      } catch (e) {
        stats.rerank_failed = 1;
        note = `(Seleção final pela IA indisponível agora: ${(e as Error).message.slice(0, 120)})`;
        aiList = [];
      }
    }
    const aiRankOf = new Map(aiList.map((p) => [p.c.trackId, p.aiRank]));
    const manualList = pool.map((c) => modelPick(c, experiment?.name === "ia_vs_modelo" ? "modelo" : "manual"));
    const combinerList = () => {
      const order = byCombiner(ranked);
      const top = Math.max(...order.map((c) => c.combinedScore ?? 0));
      return mmrSelect(order, Math.min(45, order.length), { maxPerArtist: settings.maxPerArtist, lambda: 0.85, score: (c) => Math.exp((c.combinedScore ?? 0) - top) }).map((c) => modelPick(c, "combinador"));
    };

    let a: Pick[] = [];
    let b: Pick[] = [];
    if (experiment?.name === "ia_vs_modelo" && aiList.length) [a, b] = [aiList, manualList];
    else if (experiment?.name === "combinador_vs_manual") [a, b] = [combinerList(), manualList];
    if (a.length && b.length) {
      // Intercala as duas listas como numa escolha de times; sobra margem para o limite por artista.
      picks = teamDraft(a, b, count + 8, (p) => p.c.trackId, rng).map((d) => d.item);
    } else {
      picks = aiList.length ? aiList : manualList;
    }
    // A IA pode ter escolhido a mesma faixa que o modelo: vale o motivo dela, mas o crédito é de quem escolheu primeiro.
    picks = picks.map((p) => ({ ...p, aiRank: aiRankOf.get(p.c.trackId) ?? null }));
    // Sem IA (ou se ela falhar e faltar faixa): o modelo completa, com diversidade.
    if (picks.length < count) {
      const have = new Set(picks.map((p) => p.c.trackId));
      for (const p of manualList) {
        if (picks.length >= count + 8) break;
        if (!have.has(p.c.trackId)) picks.push(p);
      }
    }
  }
  // Limite por artista (garantia final).
  const perA = new Map<string, number>();
  picks = picks
    .filter((p) => {
      const k = normalizeArtist(p.c.artists[0] ?? "");
      const n = perA.get(k) ?? 0;
      perA.set(k, n + 1);
      return n < settings.maxPerArtist;
    })
    .slice(0, count);
  // Só conta como experimento se os dois lados entraram de fato na lista.
  const usedExperiment: ExperimentInfo = experiment && picks.some((p) => p.arm === experiment.arms[0]) && picks.some((p) => p.arm === experiment.arms[1]) ? experiment : null;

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
  const journeyInfo = journey ? { from: journey.from.name ?? journey.from.label, to: journey.to ? (journey.to.name ?? journey.to.label) : null } : null;
  const batch = must(
    await db().from("recommendation_batches").insert({ user_id: userId, mode: req.origin ?? req.mode, params: { ...req, note, stats, pattern, experiment: usedExperiment, journey: journeyInfo } }).select("id").single(),
    "salvar lote",
  ) as { id: string };
  const trackRows = await getTrackRows(picks.map((p) => p.c.trackId));
  const round = (x: number) => Math.round(x * 1e4) / 1e4;
  const rows = picks.map((p, i) => {
    const predicted = calibrate(p.pct, buckets);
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
      arm: usedExperiment || journey || p.arm === "ia" ? p.arm : null,
      model_rank: modelRank.get(p.c.trackId) ?? null,
      ai_rank: p.aiRank,
      factors: p.c.factors ? Object.fromEntries(Object.entries(p.c.factors).map(([k, v]) => [k, round(v)])) : null,
      traits: traitsFor(p.c.card, p.c.vector, model.posterior.mean, 3).map(({ key, label }) => ({ key, label })),
    };
  });
  const inserted = must(await db().from("recommendations").insert(rows).select("id, track_id"), "salvar recomendações") as { id: string; track_id: string }[];
  const idByTrack = new Map(inserted.map((r) => [r.track_id, r.id]));
  // "Antes de bombar": guarda quantos ouvintes cada faixa tinha no dia em que foi recomendada.
  await snapshotListeners(picks.map((p) => ({ trackId: p.c.trackId, listeners: p.c.card.listeners ?? null, playcount: null }))).catch(() => {});
  const clusterName = (id: string | null) => {
    const c = clusters.find((x) => x.id === id);
    return c ? (c.name ?? c.label) : null;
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
      traits: r.traits,
    };
  });
  progress("Pronto!", 100);
  return { batchId: batch.id, items, note, stats, pattern, experiment: usedExperiment, journey: journeyInfo };
}
