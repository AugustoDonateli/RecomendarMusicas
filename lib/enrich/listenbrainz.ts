// ListenBrainz (da MetaBrainz, a mesma do MusicBrainz): o substituto gratuito e sem chave do
// Last.fm, que desde dezembro de 2026 cobra o Pro pela API. Dá:
//   · tags da comunidade (da música, do álbum e do artista);
//   · popularidade (quantas pessoas ouviram);
//   · músicas e artistas parecidos (calculados a partir das escutas de quem usa o ListenBrainz);
//   · músicas por tag.
// Tudo é ligado pelo MBID (o ID do MusicBrainz). Nome de artista + música vira MBID pelo
// "acr-lookup", em lote.

import { env } from "@/lib/env";
import { createLimiter, fetchJson, isTransientStatus, TransientError } from "@/lib/util/limiter";
import type { TagCount } from "@/lib/types";

const API = "https://api.listenbrainz.org/1";
const LABS = "https://labs.api.listenbrainz.org";
const apiLimit = createLimiter(2.5, 3); // a API aceita 30 requisições a cada 10 s
const labsLimit = createLimiter(3, 3);

/**
 * O ListenBrainz tem bem menos gente que o Last.fm. Multiplicar os ouvintes por este número deixa
 * a escala "nicho ↔ popular" do resto do código (feita com números do Last.fm) valendo.
 * Medido em faixas e artistas conhecidos (Radiohead, a-ha, Rick Astley): o Last.fm tem de 15 a 25
 * vezes mais ouvintes.
 */
export const LISTENER_SCALE = 18;

// Os algoritmos que o próprio site do ListenBrainz usa para "parecidos".
const ALG_RECORDINGS = "session_based_days_9000_session_300_contribution_5_threshold_15_limit_50_skip_30";
const ALG_ARTISTS = "session_based_days_7500_session_300_contribution_5_threshold_10_limit_100_filter_True_skip_30";

const headers = () => ({ "User-Agent": env.musicbrainzUserAgent(), Accept: "application/json" });

function check<T>(res: { ok: boolean; status: number; data: T | null }): T | null {
  if (isTransientStatus(res.status)) throw new TransientError("ListenBrainz", res.status);
  return res.ok ? res.data : null;
}

async function get<T>(url: string, limit = apiLimit): Promise<T | null> {
  return check(await limit(() => fetchJson<T>(url, { headers: headers() })));
}

async function post<T>(url: string, body: unknown, limit = apiLimit): Promise<T | null> {
  return check(await limit(() => fetchJson<T>(url, { method: "POST", headers: { ...headers(), "Content-Type": "application/json" }, body: JSON.stringify(body) })));
}

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

const uniq = <T>(arr: T[]) => [...new Set(arr)];

// ── Nome → MBID ─────────────────────────────────────────────────────

// "(feat. Fulano)", "[with Fulano]": participação não faz parte do nome da música.
const FEAT = /\s*[([](?:feat\.?|ft\.?|featuring|with|part\.?|participa[cç][aã]o(?: especial)?(?: de)?)\s[^)\]]*[)\]]/gi;
// "(Remastered 2011)", "(Ao Vivo)", "(Radio Edit)": é versão, não nome.
const VERSION = /\s*[([][^)\]]*\b(?:remaster(?:ed|izado)?|live|ao vivo|edit|version|vers[aã]o|mono|stereo|deluxe|acoustic|ac[uú]stico|bonus|demo|instrumental|sped up|slowed)\b[^)\]]*[)\]]/gi;

/** O nome "limpo" da música: sem participação, sem "- Remastered 2009", sem "(Ao Vivo)". */
export function cleanTitle(title: string): string {
  let t = title.replace(FEAT, "").replace(VERSION, "");
  // No Spotify, o que vem depois de " - " é a versão ("- Remastered 2009", "- Ao Vivo", "- From 'Filme'").
  const dash = t.indexOf(" - ");
  if (dash > 0) t = t.slice(0, dash);
  t = t.replace(/\s+/g, " ").trim();
  return t || title.trim();
}

type AcrQuery = { artist_credit_name: string; recording_name: string };

/** As formas de perguntar pela faixa (a busca é exata): o MusicBrainz credita participações de vários jeitos. */
export function lookupVariants(artists: string[], title: string): AcrQuery[] {
  const first = artists[0]?.trim();
  if (!first || !title.trim()) return [];
  const titles = uniq([cleanTitle(title), title.trim()]);
  const credits = [first];
  if (artists.length > 1) {
    const rest = artists.slice(1).join(" & ");
    credits.push(`${first} & ${rest}`, `${first} feat. ${rest}`);
  }
  const out: AcrQuery[] = [];
  for (const t of titles) for (const c of credits) out.push({ artist_credit_name: c, recording_name: t });
  return out.slice(0, 6);
}

export type LbMatch = { mbid: string; artistMbids: string[]; artist: string; title: string };

/** Acha o MBID de cada faixa (artistas + nome). `null` = o MusicBrainz não conhece essa faixa. */
export async function matchRecordings(items: { artists: string[]; title: string }[]): Promise<(LbMatch | null)[]> {
  const out: (LbMatch | null)[] = items.map(() => null);
  const best = items.map(() => Infinity);
  const queries: { item: number; rank: number; q: AcrQuery }[] = [];
  items.forEach((it, item) => lookupVariants(it.artists, it.title).forEach((q, rank) => queries.push({ item, rank, q })));
  type Row = { index: number; recording_mbid?: string; artist_mbids?: string[]; artist_credit_name?: string; recording_name?: string };
  for (const part of chunk(queries, 200)) {
    const rows = await post<Row[]>(`${LABS}/acr-lookup/json`, part.map((p) => p.q), labsLimit);
    for (const r of Array.isArray(rows) ? rows : []) {
      const p = part[r.index];
      if (!p || !r.recording_mbid || p.rank >= best[p.item]) continue;
      best[p.item] = p.rank;
      out[p.item] = { mbid: r.recording_mbid, artistMbids: r.artist_mbids ?? [], artist: r.artist_credit_name ?? p.q.artist_credit_name, title: r.recording_name ?? p.q.recording_name };
    }
  }
  return out;
}

// ── Tags e metadados ────────────────────────────────────────────────

type LbTag = { tag?: string; count?: number; artist_mbid?: string };

/**
 * Junta tags de várias origens (música, álbum, artista) numa lista no formato do Last.fm:
 * contagem relativa de 1 a 100, da mais votada para a menos votada.
 */
export function mergeTags(groups: { tags: LbTag[] | undefined | null; weight: number }[], max = 30): TagCount[] {
  const acc = new Map<string, { name: string; score: number }>();
  for (const g of groups)
    for (const t of g.tags ?? []) {
      const name = t.tag?.replace(/\s+/g, " ").trim().toLowerCase();
      // "ph_4_stars", "remark/catchy": anotações pessoais de alguém, não dizem nada da música.
      if (!name || name.length > 40 || name.includes("_") || name.startsWith("remark/")) continue;
      const cur = acc.get(name) ?? { name, score: 0 };
      cur.score += Math.max(1, t.count ?? 1) * g.weight;
      acc.set(name, cur);
    }
  const list = [...acc.values()].sort((a, b) => b.score - a.score).slice(0, max);
  const top = list[0]?.score || 1;
  return list.map((t) => ({ name: t.name, count: Math.max(1, Math.round((t.score / top) * 100)) }));
}

export type LbRecording = { mbid: string; title: string; artist: string; artistMbids: string[]; tags: TagCount[]; artistTags: TagCount[] };

/** Nome, artistas e tags de várias faixas pelo MBID. */
export async function recordingMeta(mbids: string[], withTags = true): Promise<Map<string, LbRecording>> {
  type R = Record<
    string,
    {
      recording?: { name?: string };
      artist?: { name?: string; artists?: { artist_mbid: string }[] };
      tag?: { recording?: LbTag[]; release_group?: LbTag[]; artist?: LbTag[] };
    }
  >;
  const out = new Map<string, LbRecording>();
  const inc = withTags ? "tag artist" : "artist";
  for (const part of chunk(uniq(mbids), 40)) {
    const r = await get<R>(`${API}/metadata/recording/?recording_mbids=${part.join(",")}&inc=${encodeURIComponent(inc)}`);
    for (const [mbid, v] of Object.entries(r ?? {})) {
      if (!v?.recording?.name) continue;
      const artistMbids = v.artist?.artists?.map((a) => a.artist_mbid) ?? [];
      const mainArtist = artistMbids[0];
      out.set(mbid, {
        mbid,
        title: v.recording.name,
        artist: v.artist?.name ?? "",
        artistMbids,
        tags: mergeTags([
          { tags: v.tag?.recording, weight: 1 },
          { tags: v.tag?.release_group, weight: 0.7 },
        ]),
        artistTags: mergeTags([{ tags: (v.tag?.artist ?? []).filter((t) => !t.artist_mbid || t.artist_mbid === mainArtist), weight: 1 }]),
      });
    }
  }
  return out;
}

/** Tags dos artistas pelo MBID. */
export async function artistMeta(mbids: string[]): Promise<Map<string, { name: string; tags: TagCount[] }>> {
  type R = { artist_mbid?: string; name?: string; tag?: { artist?: LbTag[] } }[];
  const out = new Map<string, { name: string; tags: TagCount[] }>();
  for (const part of chunk(uniq(mbids), 40)) {
    const r = await get<R>(`${API}/metadata/artist/?artist_mbids=${part.join(",")}&inc=tag`);
    for (const a of Array.isArray(r) ? r : []) {
      if (a.artist_mbid) out.set(a.artist_mbid, { name: a.name ?? "", tags: mergeTags([{ tags: a.tag?.artist, weight: 1 }]) });
    }
  }
  return out;
}

// ── Popularidade ────────────────────────────────────────────────────

export type LbPopularity = { listeners: number | null; plays: number | null };

const scaled = (n: unknown) => (typeof n === "number" && Number.isFinite(n) && n > 0 ? Math.round(n * LISTENER_SCALE) : null);

/** Ouvintes e escutas de cada faixa, já na escala do Last.fm (veja LISTENER_SCALE). */
export async function recordingPopularity(mbids: string[]): Promise<Map<string, LbPopularity>> {
  type R = { recording_mbid?: string; total_listen_count?: number | null; total_user_count?: number | null }[];
  const out = new Map<string, LbPopularity>();
  for (const part of chunk(uniq(mbids), 100)) {
    const r = await post<R>(`${API}/popularity/recording`, { recording_mbids: part });
    for (const x of Array.isArray(r) ? r : []) if (x.recording_mbid) out.set(x.recording_mbid, { listeners: scaled(x.total_user_count), plays: scaled(x.total_listen_count) });
  }
  return out;
}

/** Ouvintes de cada artista, já na escala do Last.fm. */
export async function artistPopularity(mbids: string[]): Promise<Map<string, LbPopularity>> {
  type R = { artist_mbid?: string; total_listen_count?: number | null; total_user_count?: number | null }[];
  const out = new Map<string, LbPopularity>();
  for (const part of chunk(uniq(mbids), 100)) {
    const r = await post<R>(`${API}/popularity/artist`, { artist_mbids: part });
    for (const x of Array.isArray(r) ? r : []) if (x.artist_mbid) out.set(x.artist_mbid, { listeners: scaled(x.total_user_count), plays: scaled(x.total_listen_count) });
  }
  return out;
}

// ── Parecidas ───────────────────────────────────────────────────────

export type LbSimilarTrack = { artist: string; title: string; match: number; mbid: string };

/** Faixas que quem ouve esta também ouve na mesma sessão. `match` de 0 a 1. */
export async function similarRecordings(mbid: string, max = 30): Promise<LbSimilarTrack[]> {
  type R = { recording_mbid?: string; recording_name?: string; artist_credit_name?: string; score?: number; reference_mbid?: string }[];
  const r = await post<R>(`${LABS}/similar-recordings/json`, [{ recording_mbids: [mbid], algorithm: ALG_RECORDINGS }], labsLimit);
  const rows = (Array.isArray(r) ? r : []).filter((x) => x.reference_mbid === mbid && x.recording_mbid && x.recording_name && x.artist_credit_name);
  const top = Math.max(...rows.map((x) => x.score ?? 0), 1);
  return rows.slice(0, max).map((x) => ({ artist: x.artist_credit_name!, title: x.recording_name!, match: Math.max(0.05, (x.score ?? 0) / top), mbid: x.recording_mbid! }));
}

/** Artistas que quem ouve este também ouve. `match` de 0 a 1. */
export async function similarArtists(mbid: string, max = 25): Promise<{ name: string; match: number; mbid: string }[]> {
  type R = { artist_mbid?: string; name?: string; score?: number; reference_mbid?: string }[];
  const r = await post<R>(`${LABS}/similar-artists/json`, [{ artist_mbids: [mbid], algorithm: ALG_ARTISTS }], labsLimit);
  const rows = (Array.isArray(r) ? r : []).filter((x) => x.reference_mbid === mbid && x.artist_mbid && x.name);
  const top = Math.max(...rows.map((x) => x.score ?? 0), 1);
  return rows.slice(0, max).map((x) => ({ name: x.name!, match: Math.max(0.05, (x.score ?? 0) / top), mbid: x.artist_mbid! }));
}

// ── Músicas por tag ─────────────────────────────────────────────────

/**
 * Faixas com uma tag (sorteadas pelo ListenBrainz a cada chamada). A "página" escolhe a faixa de
 * popularidade: 1 = mais conhecidas, 2 e 3 = cada vez mais lado B.
 */
export async function tagRecordings(tag: string, max = 30, page = 1): Promise<{ artist: string; title: string }[]> {
  const [begin, end] = page <= 1 ? [30, 100] : page === 2 ? [10, 70] : [0, 50];
  const qs = new URLSearchParams({ tag: tag.toLowerCase(), operator: "or", pop_begin: String(begin), pop_end: String(end), count: String(Math.min(100, max)) });
  type R = { recording_mbid?: string }[];
  const r = await get<R>(`${API}/lb-radio/tags?${qs}`);
  const mbids = (Array.isArray(r) ? r : []).map((x) => x.recording_mbid).filter((x): x is string => !!x);
  if (!mbids.length) return [];
  const meta = await recordingMeta(mbids, false);
  return mbids.map((m) => meta.get(m)).filter((m): m is LbRecording => !!m && !!m.artist).map((m) => ({ artist: m.artist, title: m.title }));
}
