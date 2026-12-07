// "Seu DNA musical": estatísticas do gosto, calculadas a partir da biblioteca
// enriquecida (ponderada pela afinidade). Alimenta a página /dna e o dossiê da IA.

import { bpmFromSound, SOUND_DIM, SOUND_LABELS } from "@/lib/features/soundLabels";
import { audioValue, nicheScore, tempoValue } from "@/lib/features/trackVector";
import { matchTag, VOCAB } from "@/lib/features/vocabulary";
import type { TrackCard } from "@/lib/types";

export type Share = { label: string; pct: number };

export type Dna = {
  tracks: number;
  enriched: number;
  topTags: Share[];
  scenes: Share[];
  decades: Share[];
  niche: { avg: number | null; buckets: Share[] };
  audio: { energy: number | null; valence: number | null; danceability: number | null; acousticness: number | null };
  bpmMedian: number | null;
  languages: Share[];
  vocals: Share[];
  moods: Share[];
  cultures: (Share & { years: number[] })[];
  uses: Share[];
  topArtists: Share[];
  /** O que o "ouvido" mediu nas prévias (média ponderada, 0–100), e em quantas faixas. */
  sound: { measured: number; traits: Share[]; bpm: number | null } | null;
};

const LANG_PT: Record<string, string> = { pt: "português", en: "inglês", es: "espanhol", ko: "coreano", ja: "japonês", fr: "francês", other: "outros", instrumental: "instrumental" };
const VOCAL_PT: Record<string, string> = { female: "feminino", male: "masculino", mixed: "misto", none: "sem vocal" };
const MOOD_PT: Record<string, string> = {
  melancholic: "melancólico",
  euphoric: "eufórico",
  chill: "tranquilo",
  aggressive: "agressivo",
  romantic: "romântico",
  nostalgic: "nostálgico",
  dark: "sombrio",
  uplifting: "pra cima",
};
const CULTURE_PT: Record<string, string> = {
  tiktok_viral: "viral no TikTok",
  soundtrack: "trilha de filme/série",
  meme: "meme",
  anime: "anime",
  gaming: "música de games",
  classic_hit: "clássico",
  underground_scene: "cena underground",
  sports: "esporte/torcida",
  seasonal: "data comemorativa",
};
const USE_PT: Record<string, string> = {
  gaming: "pra jogar",
  workout: "pra treinar",
  focus: "pra estudar/focar",
  driving: "pra dirigir",
  party: "pra festa",
  relax: "pra relaxar",
  sleep: "pra dormir",
  romance: "a dois",
};

function shares(counts: Map<string, number>, total: number, k = 10): Share[] {
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, k)
    .map(([label, w]) => ({ label, pct: total ? Math.round((1000 * w) / total) / 10 : 0 }));
}

function add(m: Map<string, number>, k: string, w: number) {
  m.set(k, (m.get(k) ?? 0) + w);
}

export function computeDna(items: { card: TrackCard; weight: number }[]): Dna {
  const total = items.reduce((s, i) => s + i.weight, 0) || 1;
  const tags = new Map<string, number>();
  const scenes = new Map<string, number>();
  const decades = new Map<string, number>();
  const nicheB = new Map<string, number>();
  const langs = new Map<string, number>();
  const vocals = new Map<string, number>();
  const moods = new Map<string, number>();
  const cultures = new Map<string, number>();
  const cultureYears = new Map<string, Map<number, number>>();
  const uses = new Map<string, number>();
  const artists = new Map<string, number>();
  const audioSum = { energy: [0, 0], valence: [0, 0], danceability: [0, 0], acousticness: [0, 0] } as Record<string, [number, number]>;
  const bpms: number[] = [];
  let nicheSum = 0;
  let nicheW = 0;
  let aiTotal = 0;
  let enriched = 0;
  const soundSum = new Array(SOUND_LABELS.length).fill(0);
  let soundW = 0;
  let measured = 0;
  const soundBpms: number[] = [];

  for (const { card, weight: w } of items) {
    if (card.sound?.length === SOUND_DIM) {
      measured++;
      soundW += w;
      SOUND_LABELS.forEach((_, i) => (soundSum[i] += card.sound![i] * w));
      if (card.sound[6] > 0.25) soundBpms.push(bpmFromSound(card.sound)); // só com batida
    }
    if (card.tags?.length || card.ai) enriched++;
    const seen = new Set<number>();
    for (const t of [...(card.tags ?? []).slice(0, 6), ...(card.artistTags ?? []).slice(0, 4)]) {
      for (const idx of matchTag(t.name)) {
        if (seen.has(idx)) continue;
        seen.add(idx);
        add(tags, VOCAB[idx].label, w);
      }
    }
    if (card.releaseYear) add(decades, `${Math.floor(card.releaseYear / 10) * 10}s`, w);
    const n = nicheScore(card);
    if (n != null) {
      nicheSum += n * w;
      nicheW += w;
      add(nicheB, n > 0.66 ? "nichado" : n > 0.33 ? "meio-termo" : "popular", w);
    }
    for (const k of Object.keys(audioSum)) {
      const v = audioValue(card, k as "energy");
      if (v != null) {
        audioSum[k][0] += v * w;
        audioSum[k][1] += w;
      }
    }
    const t = tempoValue(card);
    if (t) bpms.push(t);
    add(artists, card.artists[0] ?? "?", w);
    const ai = card.ai;
    if (ai) {
      aiTotal += w;
      if (ai.scene) add(scenes, ai.scene.toLowerCase(), w);
      add(langs, LANG_PT[ai.language] ?? ai.language, w);
      if (ai.vocal_gender !== "unknown") add(vocals, VOCAL_PT[ai.vocal_gender] ?? ai.vocal_gender, w);
      for (const m of ai.moods) add(moods, MOOD_PT[m] ?? m, w / Math.max(1, ai.moods.length));
      for (const u of ai.use_contexts ?? []) add(uses, USE_PT[u] ?? u, w);
      for (const c of ai.cultural_contexts) {
        if (c.confidence < 0.5) continue;
        const label = CULTURE_PT[c.type] ?? c.type;
        add(cultures, label, w);
        if (c.year) {
          const ym = cultureYears.get(label) ?? new Map<number, number>();
          ym.set(c.year, (ym.get(c.year) ?? 0) + w);
          cultureYears.set(label, ym);
        }
      }
    }
  }

  bpms.sort((a, b) => a - b);
  const avg = (k: string) => (audioSum[k][1] ? Math.round((100 * audioSum[k][0]) / audioSum[k][1]) / 100 : null);
  const aiDen = aiTotal || 1;
  return {
    tracks: items.length,
    enriched,
    sound: measured
      ? {
          measured,
          // Os traços que mais se destacam (longe do "meio"), pra mostrar como o seu som soa.
          traits: SOUND_LABELS.map((label, i) => ({ label, pct: Math.round((100 * soundSum[i]) / soundW) }))
            .sort((a, b) => Math.abs(b.pct - 50) - Math.abs(a.pct - 50))
            .slice(0, 6),
          bpm: soundBpms.length ? Math.round(soundBpms.sort((a, b) => a - b)[Math.floor(soundBpms.length / 2)]) : null,
        }
      : null,
    topTags: shares(tags, total, 15),
    scenes: shares(scenes, aiDen, 10),
    decades: shares(decades, total, 8).sort((a, b) => a.label.localeCompare(b.label)),
    niche: { avg: nicheW ? Math.round((100 * nicheSum) / nicheW) / 100 : null, buckets: shares(nicheB, nicheW || 1, 3) },
    audio: { energy: avg("energy"), valence: avg("valence"), danceability: avg("danceability"), acousticness: avg("acousticness") },
    bpmMedian: bpms.length ? Math.round(bpms[Math.floor(bpms.length / 2)]) : null,
    languages: shares(langs, aiDen, 6),
    vocals: shares(vocals, aiDen, 4),
    moods: shares(moods, aiDen, 8),
    cultures: shares(cultures, aiDen, 7).map((s) => ({
      ...s,
      years: [...(cultureYears.get(s.label)?.entries() ?? [])]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([y]) => y),
    })),
    uses: shares(uses, aiDen, 8),
    topArtists: shares(artists, total, 12),
  };
}

/** Versão compacta em texto (para mandar à IA). */
export function dnaToText(d: Dna): string {
  const fmt = (l: Share[]) => l.map((s) => `${s.label} ${s.pct}%`).join(", ");
  return [
    `Faixas analisadas: ${d.tracks} (enriquecidas: ${d.enriched})`,
    `Tags/gêneros: ${fmt(d.topTags)}`,
    `Cenas: ${fmt(d.scenes)}`,
    `Décadas: ${fmt(d.decades)}`,
    `Nicho médio (0=popular, 1=nichado): ${d.niche.avg ?? "?"} — ${fmt(d.niche.buckets)}`,
    `Áudio médio: energia ${d.audio.energy ?? "?"}, positividade ${d.audio.valence ?? "?"}, dançabilidade ${d.audio.danceability ?? "?"}, acústico ${d.audio.acousticness ?? "?"}; BPM mediano ${d.bpmMedian ?? "?"}`,
    `Idiomas: ${fmt(d.languages)}`,
    `Vocal: ${fmt(d.vocals)}`,
    `Humores: ${fmt(d.moods)}`,
    `Usos (para que você ouve): ${fmt(d.uses ?? [])}`,
    `Contextos culturais: ${d.cultures.map((c) => `${c.label} ${c.pct}%${c.years.length ? ` (${c.years.join("/")})` : ""}`).join(", ")}`,
    `Artistas centrais: ${fmt(d.topArtists)}`,
  ].join("\n");
}
