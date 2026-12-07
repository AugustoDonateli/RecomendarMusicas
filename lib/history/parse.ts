// Histórico completo do Spotify (o arquivo "Histórico de streaming estendido" que o Spotify manda por e-mail).
// Cada linha é uma reprodução; aqui viram um resumo por música: quantas vezes ouviu, quantas pulou, quando.
// Roda no navegador (o arquivo pode ter dezenas de MB) e no servidor (o peso de cada música).

export type HistoryItem = {
  /** id da faixa no Spotify (o final de spotify:track:...) */
  id: string;
  name: string;
  artist: string;
  album: string | null;
  /** reproduções de 30 s ou mais */
  streams: number;
  /** começou e saiu antes de 30 s */
  skips: number;
  /** tempo total ouvido (ms) */
  ms: number;
  /** primeira e última vez (ISO) */
  first: string;
  last: string;
};

export type HistorySummary = { items: HistoryItem[]; plays: number; hours: number; from: string | null; to: string | null; ignored: number };

const MIN_STREAM_MS = 30_000;

type Raw = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

/** Junta as linhas de um ou mais arquivos do histórico estendido. Linhas de podcast/vídeo/sem id são ignoradas. */
export function aggregateHistory(entries: unknown[]): HistorySummary {
  const map = new Map<string, HistoryItem>();
  let plays = 0;
  let ms = 0;
  let ignored = 0;
  let from: string | null = null;
  let to: string | null = null;
  for (const e of entries) {
    if (!e || typeof e !== "object") continue;
    const r = e as Raw;
    const uri = str(r.spotify_track_uri);
    const name = str(r.master_metadata_track_name);
    const artist = str(r.master_metadata_album_artist_name);
    const ts = str(r.ts);
    const played = typeof r.ms_played === "number" ? r.ms_played : Number(r.ms_played) || 0;
    const id = uri?.startsWith("spotify:track:") ? uri.slice(14) : null;
    if (!id || !/^[A-Za-z0-9]{22}$/.test(id) || !name || !artist || !ts) {
      ignored++;
      continue;
    }
    plays++;
    ms += played;
    if (!from || ts < from) from = ts;
    if (!to || ts > to) to = ts;
    const it = map.get(id) ?? { id, name, artist, album: str(r.master_metadata_album_album_name), streams: 0, skips: 0, ms: 0, first: ts, last: ts };
    if (played >= MIN_STREAM_MS) it.streams++;
    else it.skips++;
    it.ms += played;
    if (ts < it.first) it.first = ts;
    if (ts > it.last) it.last = ts;
    map.set(id, it);
  }
  return { items: [...map.values()], plays, hours: ms / 3_600_000, from, to, ignored };
}

/**
 * Peso de uma música do histórico (0..0.9), no mesmo espírito das outras fontes:
 * ouvir várias vezes pesa mais, ouvir há muito tempo pesa menos, pular muito pesa menos.
 * Toda música ouvida ganha pelo menos 0,06: o bastante pra nunca ser recomendada de novo,
 * pouco pra ensinar o modelo (que só aprende com as de 0,12 pra cima).
 */
export function historyWeight(it: Pick<HistoryItem, "streams" | "skips" | "last">, now = Date.now()): number {
  if (it.streams <= 0) return 0;
  const ageDays = Math.max(0, (now - new Date(it.last).getTime()) / 86_400_000);
  const recency = Math.exp(-ageDays / 1095); // ~3 anos
  const skipRate = it.skips / (it.streams + it.skips);
  const w = (1 - Math.exp(-it.streams / 8)) * (0.5 + 0.5 * recency) * (1 - 0.4 * skipRate);
  return Math.min(0.9, Math.max(0.06, w));
}

/** Pulou várias vezes e nunca ouviu de verdade: sinal de que não gosta. */
export const isHistoryReject = (it: Pick<HistoryItem, "streams" | "skips">) => it.streams === 0 && it.skips >= 2;

/** Nome do arquivo é do histórico de músicas? (o zip também traz vídeos e podcasts) */
export const isHistoryFile = (name: string) => /Streaming_History_Audio.*\.json$/i.test(name) || /endsong.*\.json$/i.test(name);
