// Um "mundo" sintético de músicas para testar se o motor acha PADRÕES de playlist
// (para que serve, viralizou em tal ano, década, idioma, clima, cena…) e não só gênero.
//
// Cada faixa tem a "verdade" (o que ela é) e o que o site enxergaria dela, com os defeitos
// do mundo real: tags faltando, áudio faltando, ano de remaster, e uma IA que às vezes erra
// ou não sabe. Os números absolutos NÃO provam precisão no mundo real; servem para comparar
// versões do motor e para garantir que cada tipo de padrão é detectável.

import { CULTURAL_CONTEXTS, type Language, type Mood, type Production, type TrackCard, type UseContext, type VocalGender } from "@/lib/types";
import { mulberry32, type Rng } from "@/lib/util/random";

type Range = [number, number];
type Genre = {
  id: string;
  tags: string[];
  energy: Range;
  valence: Range;
  dance: Range;
  acoustic: Range;
  instrumental: number; // chance de ser instrumental
  rap: number; // chance de ter rap
  years: Range;
  langs: [Language, number][];
  production: Production[];
  moods: Mood[];
  listeners: Range;
  bpm: Range;
  uses: Partial<Record<UseContext, number>>;
  scene: string;
};

const G: Genre[] = [
  { id: "indiefolk", tags: ["indie folk", "folk", "acoustic", "singer songwriter"], energy: [0.15, 0.45], valence: [0.2, 0.55], dance: [0.3, 0.5], acoustic: [0.6, 0.95], instrumental: 0.03, rap: 0, years: [2005, 2024], langs: [["en", 0.9], ["pt", 0.1]], production: ["acoustic", "lofi"], moods: ["melancholic", "chill", "nostalgic", "romantic"], listeners: [3e3, 8e5], bpm: [75, 115], uses: { relax: 0.4, focus: 0.15, romance: 0.2, sleep: 0.1, driving: 0.1 }, scene: "indie folk" },
  { id: "mpb", tags: ["mpb", "bossa nova", "samba"], energy: [0.25, 0.6], valence: [0.4, 0.8], dance: [0.4, 0.7], acoustic: [0.5, 0.9], instrumental: 0.02, rap: 0, years: [1965, 2024], langs: [["pt", 1]], production: ["acoustic", "live", "polished"], moods: ["romantic", "nostalgic", "chill", "uplifting"], listeners: [5e3, 2e6], bpm: [80, 130], uses: { relax: 0.3, romance: 0.3, party: 0.05 }, scene: "nova mpb" },
  { id: "sertanejo", tags: ["sertanejo"], energy: [0.5, 0.8], valence: [0.4, 0.8], dance: [0.5, 0.75], acoustic: [0.2, 0.6], instrumental: 0, rap: 0, years: [1995, 2025], langs: [["pt", 1]], production: ["polished", "live"], moods: ["romantic", "uplifting", "melancholic"], listeners: [5e4, 5e6], bpm: [85, 140], uses: { party: 0.35, driving: 0.2, romance: 0.25 }, scene: "sertanejo universitario" },
  { id: "funk", tags: ["funk carioca", "brega funk"], energy: [0.7, 0.95], valence: [0.5, 0.9], dance: [0.8, 0.97], acoustic: [0, 0.2], instrumental: 0, rap: 0.5, years: [2008, 2025], langs: [["pt", 1]], production: ["electronic"], moods: ["euphoric", "aggressive"], listeners: [2e4, 4e6], bpm: [125, 150], uses: { party: 0.6, workout: 0.4 }, scene: "funk mandelao" },
  { id: "pop", tags: ["pop", "synthpop"], energy: [0.5, 0.85], valence: [0.4, 0.9], dance: [0.55, 0.85], acoustic: [0.05, 0.4], instrumental: 0, rap: 0.05, years: [1980, 2025], langs: [["en", 0.8], ["es", 0.1], ["pt", 0.1]], production: ["polished", "electronic"], moods: ["uplifting", "euphoric", "romantic", "melancholic"], listeners: [5e4, 8e6], bpm: [95, 130], uses: { party: 0.3, workout: 0.15, driving: 0.25 }, scene: "dance pop" },
  { id: "kpop", tags: ["k pop", "pop"], energy: [0.6, 0.9], valence: [0.5, 0.9], dance: [0.65, 0.9], acoustic: [0.02, 0.2], instrumental: 0, rap: 0.4, years: [2010, 2025], langs: [["ko", 0.95], ["en", 0.05]], production: ["polished", "electronic"], moods: ["euphoric", "uplifting"], listeners: [1e5, 6e6], bpm: [100, 135], uses: { party: 0.3, workout: 0.3 }, scene: "k-pop" },
  { id: "rock", tags: ["rock", "alternative rock", "indie rock"], energy: [0.55, 0.9], valence: [0.3, 0.7], dance: [0.35, 0.6], acoustic: [0.02, 0.3], instrumental: 0.03, rap: 0, years: [1970, 2024], langs: [["en", 0.75], ["pt", 0.15], ["es", 0.1]], production: ["live", "polished"], moods: ["nostalgic", "aggressive", "uplifting", "melancholic"], listeners: [1e4, 5e6], bpm: [100, 160], uses: { driving: 0.35, workout: 0.15, gaming: 0.1 }, scene: "alternative rock" },
  { id: "metal", tags: ["metal"], energy: [0.85, 1], valence: [0.1, 0.4], dance: [0.2, 0.45], acoustic: [0, 0.05], instrumental: 0.1, rap: 0.02, years: [1980, 2024], langs: [["en", 0.95], ["other", 0.05]], production: ["live", "polished"], moods: ["aggressive", "dark"], listeners: [5e3, 3e6], bpm: [110, 200], uses: { workout: 0.5, gaming: 0.35, driving: 0.15 }, scene: "metalcore" },
  { id: "phonk", tags: ["phonk", "trap"], energy: [0.75, 0.97], valence: [0.1, 0.45], dance: [0.6, 0.85], acoustic: [0, 0.08], instrumental: 0.35, rap: 0.5, years: [2018, 2025], langs: [["en", 0.6], ["instrumental", 0.3], ["pt", 0.1]], production: ["electronic", "lofi"], moods: ["aggressive", "dark"], listeners: [5e3, 3e6], bpm: [120, 160], uses: { gaming: 0.55, workout: 0.5, driving: 0.4 }, scene: "drift phonk" },
  { id: "edm", tags: ["edm", "electronic", "house", "drum and bass"], energy: [0.75, 0.98], valence: [0.4, 0.85], dance: [0.6, 0.9], acoustic: [0, 0.08], instrumental: 0.4, rap: 0.02, years: [2005, 2025], langs: [["en", 0.6], ["instrumental", 0.4]], production: ["electronic", "polished"], moods: ["euphoric", "uplifting", "aggressive"], listeners: [1e4, 5e6], bpm: [120, 175], uses: { party: 0.5, workout: 0.4, gaming: 0.4, driving: 0.2 }, scene: "progressive house" },
  { id: "lofi", tags: ["lo fi", "chill", "instrumental"], energy: [0.1, 0.35], valence: [0.3, 0.6], dance: [0.5, 0.7], acoustic: [0.3, 0.7], instrumental: 0.9, rap: 0, years: [2015, 2025], langs: [["instrumental", 0.9], ["en", 0.1]], production: ["lofi"], moods: ["chill", "nostalgic", "melancholic"], listeners: [1e3, 5e5], bpm: [70, 95], uses: { focus: 0.7, relax: 0.5, sleep: 0.3 }, scene: "lofi hip hop" },
  { id: "jazz", tags: ["jazz", "instrumental", "piano"], energy: [0.15, 0.5], valence: [0.3, 0.7], dance: [0.35, 0.6], acoustic: [0.6, 0.95], instrumental: 0.6, rap: 0, years: [1955, 2024], langs: [["instrumental", 0.6], ["en", 0.3], ["pt", 0.1]], production: ["live", "acoustic"], moods: ["chill", "romantic", "nostalgic"], listeners: [2e3, 1e6], bpm: [70, 160], uses: { focus: 0.45, relax: 0.4, romance: 0.2 }, scene: "cool jazz" },
  { id: "classical", tags: ["classical", "piano", "instrumental"], energy: [0.05, 0.4], valence: [0.2, 0.6], dance: [0.1, 0.35], acoustic: [0.85, 1], instrumental: 0.97, rap: 0, years: [1960, 2024], langs: [["instrumental", 1]], production: ["orchestral", "acoustic"], moods: ["melancholic", "chill", "uplifting"], listeners: [2e3, 2e6], bpm: [60, 120], uses: { focus: 0.6, sleep: 0.35, relax: 0.4 }, scene: "modern classical" },
  { id: "rap", tags: ["hip hop", "rap nacional", "trap"], energy: [0.55, 0.85], valence: [0.3, 0.7], dance: [0.65, 0.9], acoustic: [0.02, 0.25], instrumental: 0, rap: 0.95, years: [1990, 2025], langs: [["pt", 0.5], ["en", 0.5]], production: ["electronic", "polished"], moods: ["aggressive", "dark", "uplifting"], listeners: [1e4, 5e6], bpm: [80, 150], uses: { workout: 0.35, driving: 0.3, party: 0.2, gaming: 0.15 }, scene: "trap" },
  { id: "reggaeton", tags: ["reggaeton", "latin"], energy: [0.65, 0.9], valence: [0.5, 0.9], dance: [0.75, 0.95], acoustic: [0.05, 0.25], instrumental: 0, rap: 0.4, years: [2004, 2025], langs: [["es", 0.95], ["en", 0.05]], production: ["electronic", "polished"], moods: ["euphoric", "romantic"], listeners: [5e4, 8e6], bpm: [88, 100], uses: { party: 0.65, workout: 0.2 }, scene: "reggaeton" },
  { id: "anime", tags: ["anime", "j pop", "rock"], energy: [0.6, 0.95], valence: [0.4, 0.85], dance: [0.45, 0.7], acoustic: [0.02, 0.25], instrumental: 0.05, rap: 0.02, years: [1995, 2025], langs: [["ja", 0.95], ["en", 0.05]], production: ["polished", "live"], moods: ["uplifting", "euphoric", "nostalgic"], listeners: [1e4, 3e6], bpm: [120, 180], uses: { gaming: 0.25, workout: 0.2 }, scene: "anisong" },
  { id: "synthwave", tags: ["synthpop", "electronic", "night"], energy: [0.5, 0.85], valence: [0.3, 0.7], dance: [0.5, 0.75], acoustic: [0, 0.1], instrumental: 0.5, rap: 0, years: [2010, 2024], langs: [["instrumental", 0.5], ["en", 0.5]], production: ["electronic"], moods: ["nostalgic", "dark", "euphoric"], listeners: [3e3, 1e6], bpm: [85, 120], uses: { driving: 0.6, gaming: 0.45, focus: 0.15 }, scene: "synthwave" },
];

const USE_TAGS: Partial<Record<UseContext, string>> = { gaming: "gaming", workout: "workout", focus: "study", sleep: "sleep", driving: "driving", party: "party", relax: "relax", romance: "romantic" };

export type Truth = {
  genre: string;
  year: number;
  lang: Language;
  vocal: VocalGender;
  soft: boolean;
  energy: number;
  moods: Mood[];
  uses: Set<UseContext>;
  viralYear: number | null;
  anime: boolean;
  gameOst: boolean;
  soundtrack: boolean;
  listeners: number;
  /** Temas que NÃO existem na lista fixa do site (só aparecem nas marcas livres). */
  themes: Set<string>;
};
export type WorldTrack = { id: string; truth: Truth; card: TrackCard };

const between = (rng: Rng, [a, b]: Range) => a + rng() * (b - a);
const pickW = <T>(rng: Rng, xs: [T, number][]): T => {
  const tot = xs.reduce((s, x) => s + x[1], 0);
  let r = rng() * tot;
  for (const [x, w] of xs) if ((r -= w) <= 0) return x;
  return xs[xs.length - 1][0];
};
const pick = <T>(rng: Rng, xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)];
const clamp = (x: number) => Math.max(0, Math.min(1, x));

// Temas fora da lista fixa: chance por gênero (o resto dos gêneros usa "other").
const THEMES: Record<string, Record<string, number>> = {
  saudade: { mpb: 0.3, sertanejo: 0.3, indiefolk: 0.25, rock: 0.1, pop: 0.08, rap: 0.08, jazz: 0.08, other: 0.03 },
  churrasco: { sertanejo: 0.35, funk: 0.25, rap: 0.1, rock: 0.06, pop: 0.06, reggaeton: 0.08, mpb: 0.06, other: 0.01 },
  faxina: { pop: 0.18, funk: 0.12, mpb: 0.1, sertanejo: 0.12, reggaeton: 0.12, kpop: 0.1, edm: 0.06, other: 0.02 },
};
const THEME_TAG: Record<string, string[]> = {
  saudade: ["letra sobre saudade", "letra sobre saudade", "letra sobre saudade", "saudade"],
  churrasco: ["música de churrasco", "música de churrasco", "churrasco com os amigos"],
  faxina: ["pra faxina", "pra faxina", "playlist de faxina"],
};
// Marcas livres "comuns" que a IA escreveria para qualquer faixa (ruído realista).
const GENERIC_TAGS = ["voz e violão", "batidão", "refrão chiclete", "anos 2000", "pra cantar junto", "som de rádio", "letra romântica", "clima de fim de tarde", "hit de verão", "pista de dança", "som de garagem", "nostalgia", "letra de superação", "guitarra marcante", "baixo pesado", "piano no fundo"];

function makeTrack(rng: Rng, i: number, g: Genre): WorldTrack {
  // Acaso separado para os temas/marcas: não muda o resto do mundo (os outros padrões ficam iguais).
  const r2 = mulberry32(i * 7919 + 13);
  const instrumental = rng() < g.instrumental;
  const lang: Language = instrumental ? "instrumental" : pickW(rng, g.langs.filter(([l]) => l !== "instrumental").length ? g.langs.filter(([l]) => l !== "instrumental") : [["en", 1]]);
  const vocal: VocalGender = instrumental ? "none" : pickW(rng, [["female", 0.4], ["male", 0.5], ["mixed", 0.1]]);
  const energy = between(rng, g.energy);
  const soft = !instrumental && energy < 0.5 && rng() < 0.6;
  const year = Math.round(between(rng, g.years));
  const moods = [...new Set([pick(rng, g.moods), ...(rng() < 0.5 ? [pick(rng, g.moods)] : [])])];
  const uses = new Set<UseContext>();
  for (const [u, p] of Object.entries(g.uses) as [UseContext, number][]) {
    // Energia puxa os usos "agitados" e afasta os calmos (e vice-versa).
    const adj = ["workout", "gaming", "party"].includes(u) ? p * (0.5 + energy) : ["focus", "sleep", "relax"].includes(u) ? p * (1.5 - energy) : p;
    if (rng() < adj) uses.add(u);
  }
  // Viral: inclusive música antiga que "revive" (ex.: um clássico de 1977 viralizando em 2020).
  // Os anos de pico do TikTok (2020–2021) concentram mais virais.
  const viralBase = ["pop", "funk", "kpop", "rap", "reggaeton", "phonk", "sertanejo"].includes(g.id) ? 0.2 : 0.04;
  const viralPick = pickW(rng, [[2018, 0.5], [2019, 1], [2020, 2], [2021, 2], [2022, 1.4], [2023, 1.2], [2024, 1], [2025, 0.8]] as [number, number][]);
  const viralYear = rng() < viralBase * (year >= 2010 ? 1 : 0.35) && viralPick >= year ? viralPick : null;
  const listeners = Math.round(Math.exp(Math.log(g.listeners[0]) + rng() * (Math.log(g.listeners[1]) - Math.log(g.listeners[0]))) * (viralYear ? 4 : 1));
  const truth: Truth = {
    genre: g.id,
    year,
    lang,
    vocal,
    soft,
    energy,
    moods,
    uses,
    viralYear,
    anime: g.id === "anime",
    gameOst: (uses.has("gaming") && rng() < 0.25) || false,
    soundtrack: rng() < 0.06,
    listeners,
    themes: new Set(
      Object.entries(THEMES)
        .filter(([, by]) => !instrumental && r2() < (by[g.id] ?? by.other))
        .map(([t]) => t),
    ),
  };

  // ── O que o site enxerga (com defeitos) ──
  const tags = rng() < 0.12 ? [] : g.tags.filter(() => rng() < 0.75).map((name, j) => ({ name, count: 100 - j * 15 }));
  if (viralYear && rng() < 0.35) tags.push({ name: "tiktok", count: 40 });
  if (truth.anime && rng() < 0.5) tags.push({ name: "anime", count: 60 });
  if (truth.gameOst && rng() < 0.5) tags.push({ name: "video game music", count: 60 });
  for (const u of uses) if (USE_TAGS[u] && rng() < 0.25) tags.push({ name: USE_TAGS[u]!, count: 30 });
  if (truth.soundtrack && rng() < 0.4) tags.push({ name: "soundtrack", count: 40 });
  if (truth.themes.has("churrasco") && r2() < 0.15) tags.push({ name: "churrasco", count: 30 });

  const hasAudio = rng() < 0.8;
  const n = () => (rng() - 0.5) * 0.16;
  const card: TrackCard = {
    id: `w${i}`,
    name: `w${i}`,
    artists: [`${g.id} artist ${i % 40}`],
    releaseYear: rng() < 0.12 ? null : rng() < 0.1 ? Math.min(2025, year + 10 + Math.floor(rng() * 15)) : year,
    tags,
    artistTags: rng() < 0.85 ? [{ name: g.tags[0], count: 100 }] : null,
    listeners: rng() < 0.9 ? listeners : null,
    bpm: rng() < 0.7 ? Math.round(between(rng, g.bpm)) : null,
    audio: hasAudio
      ? {
          energy: clamp(energy + n()),
          valence: clamp(between(rng, g.valence) + n()),
          danceability: clamp(between(rng, g.dance) + n()),
          acousticness: clamp(between(rng, g.acoustic) + n()),
          instrumentalness: instrumental ? 0.7 + rng() * 0.3 : rng() * 0.08,
          speechiness: rng() < g.rap ? 0.25 + rng() * 0.3 : 0.03 + rng() * 0.05,
        }
      : null,
    ai: null,
  };

  // A IA: acerta quase sempre o óbvio (idioma, vocal), erra mais o sutil (usos, viral, ano).
  if (rng() < 0.9) {
    const know = rng() < 0.7; // conhece a faixa de verdade, ou está inferindo
    const keep = (p: number) => rng() < (know ? p : p * 0.7);
    const contexts: { type: (typeof CULTURAL_CONTEXTS)[number]; year: number | null; confidence: number }[] = [];
    if (viralYear && keep(0.8)) contexts.push({ type: "tiktok_viral", year: rng() < 0.75 ? viralYear : viralYear + (rng() < 0.5 ? -1 : 1), confidence: 0.5 + rng() * 0.4 });
    else if (!viralYear && rng() < 0.03) contexts.push({ type: "tiktok_viral", year: 2018 + Math.floor(rng() * 8), confidence: 0.4 });
    if (truth.anime && keep(0.9)) contexts.push({ type: "anime", year: null, confidence: 0.8 });
    if (truth.gameOst && keep(0.8)) contexts.push({ type: "gaming", year: null, confidence: 0.7 });
    if (truth.soundtrack && keep(0.7)) contexts.push({ type: "soundtrack", year: null, confidence: 0.7 });
    const aiUses = [...uses].filter(() => keep(0.75));
    for (const u of Object.keys(g.uses) as UseContext[]) if (!uses.has(u) && rng() < 0.08) aiUses.push(u);
    card.ai = {
      vocal_gender: rng() < 0.92 ? vocal : pick(rng, ["female", "male", "unknown"] as const),
      vocal_styles: [...(soft && keep(0.8) ? (["soft"] as const) : []), ...(rng() < g.rap && !instrumental ? (["rap"] as const) : [])],
      production: [...new Set([pick(rng, g.production), ...(rng() < 0.4 ? [pick(rng, g.production)] : [])])],
      moods: [...new Set([...moods.filter(() => keep(0.8)), ...(rng() < 0.15 ? [pick(rng, g.moods)] : [])])].slice(0, 3),
      language: rng() < 0.95 ? lang : "other",
      cultural_contexts: contexts,
      scene: rng() < 0.8 ? g.scene : g.tags[0],
      use_contexts: [...new Set(aiUses)],
      notable: null,
      energy: clamp(energy + n() * 1.5),
      valence: clamp(between(rng, g.valence) + n()),
      danceability: clamp(between(rng, g.dance) + n()),
      acousticness: clamp(between(rng, g.acoustic) + n()),
      likely_ai_generated: 0,
      confidence: know ? 0.7 + rng() * 0.25 : 0.35 + rng() * 0.25,
    };
    // Marcas livres: os temas verdadeiros (às vezes esquecidos, às vezes com outra grafia),
    // umas marcas comuns e, raramente, um tema errado.
    const free = new Set<string>();
    for (const t of truth.themes) if (r2() < (know ? 0.8 : 0.55)) free.add(pick(r2, THEME_TAG[t]));
    for (const t of Object.keys(THEME_TAG)) if (!truth.themes.has(t) && r2() < 0.03) free.add(THEME_TAG[t][0]);
    const nGeneric = 2 + Math.floor(r2() * 3);
    for (let k = 0; k < nGeneric; k++) free.add(pick(r2, GENERIC_TAGS));
    card.ai.free_tags = [...free].slice(0, 6);
  }
  return { id: card.id, truth, card };
}

export function makeWorld(seed: number, perGenre = 200): WorldTrack[] {
  const rng = mulberry32(seed);
  const out: WorldTrack[] = [];
  let i = 0;
  for (const g of G) for (let k = 0; k < perGenre; k++) out.push(makeTrack(rng, i++, g));
  return out;
}

/** Os tipos de padrão testados: o que define a playlist (a "regra" verdadeira). */
export type Pattern = { id: string; label: string; rule: (t: Truth) => boolean };
export const PATTERNS: Pattern[] = [
  { id: "jogar", label: "Músicas pra jogar", rule: (t) => t.uses.has("gaming") },
  { id: "viral2020", label: "Viralizaram no TikTok em 2020", rule: (t) => t.viralYear === 2020 },
  { id: "anos80", label: "Anos 80 (qualquer gênero)", rule: (t) => t.year >= 1980 && t.year <= 1989 },
  { id: "espanhol", label: "Em espanhol", rule: (t) => t.lang === "es" },
  { id: "estudar", label: "Pra estudar", rule: (t) => t.uses.has("focus") },
  { id: "treino", label: "Pra treinar", rule: (t) => t.uses.has("workout") },
  { id: "anime", label: "Aberturas de anime", rule: (t) => t.anime },
  { id: "femSuave", label: "Vocal feminino suave", rule: (t) => t.vocal === "female" && t.soft },
  { id: "nicho", label: "Bem nichadas (<15 mil ouvintes)", rule: (t) => t.listeners < 15000 },
  { id: "tristes", label: "Tristes", rule: (t) => t.moods.includes("melancholic") },
  { id: "funkTreino", label: "Funk pra academia (gênero + uso)", rule: (t) => t.genre === "funk" && t.uses.has("workout") },
  { id: "dirigir", label: "Pra dirigir", rule: (t) => t.uses.has("driving") },
  { id: "festa", label: "Pra festa", rule: (t) => t.uses.has("party") },
  { id: "dormir", label: "Pra dormir", rule: (t) => t.uses.has("sleep") },
  // Fora da lista fixa: só dá pra achar pelas marcas livres.
  { id: "saudade", label: "Letras sobre saudade (fora da lista)", rule: (t) => t.themes.has("saudade") },
  { id: "churrasco", label: "Música de churrasco (fora da lista)", rule: (t) => t.themes.has("churrasco") },
  { id: "faxina", label: "Pra faxina (fora da lista)", rule: (t) => t.themes.has("faxina") },
];

export type PatternCase = { pattern: Pattern; visible: WorldTrack[]; hidden: WorldTrack[]; hard: WorldTrack[]; random: WorldTrack[] };

/**
 * Monta um caso: a playlist (faixas que seguem a regra), as escondidas (também seguem) e
 * distratoras: "difíceis" (mesmos gêneros da playlist, mas NÃO seguem a regra) e aleatórias.
 */
export function makeCase(world: WorldTrack[], pattern: Pattern, seed: number, size = 30, hiddenN = 10): PatternCase | null {
  const rng = mulberry32(seed);
  const match = world.filter((t) => pattern.rule(t.truth));
  if (match.length < size) return null;
  const chosen = [...match].sort(() => rng() - 0.5).slice(0, size);
  const visible = chosen.slice(0, size - hiddenN);
  const hidden = chosen.slice(size - hiddenN);
  const genres = new Map<string, number>();
  for (const t of chosen) genres.set(t.truth.genre, (genres.get(t.truth.genre) ?? 0) + 1);
  const nonMatch = world.filter((t) => !pattern.rule(t.truth));
  const hard: WorldTrack[] = [];
  for (const [g, n] of genres) {
    const pool = nonMatch.filter((t) => t.truth.genre === g).sort(() => rng() - 0.5);
    hard.push(...pool.slice(0, Math.max(1, Math.round((n / size) * 30))));
  }
  const used = new Set(hard.map((t) => t.id));
  const random = nonMatch.filter((t) => !used.has(t.id)).sort(() => rng() - 0.5).slice(0, 30);
  return { pattern, visible, hidden, hard: hard.slice(0, 30), random };
}

/** Biblioteca de um ouvinte "folk + MPB" (o gosto geral NÃO é o padrão da playlist). */
export function makeLibrary(world: WorldTrack[], seed: number, n = 200): WorldTrack[] {
  const rng = mulberry32(seed);
  const mix: [string, number][] = [["indiefolk", 0.4], ["mpb", 0.25], ["pop", 0.15], ["rap", 0.1], ["jazz", 0.1]];
  const out: WorldTrack[] = [];
  for (const [g, share] of mix) out.push(...world.filter((t) => t.truth.genre === g).sort(() => rng() - 0.5).slice(0, Math.round(n * share)));
  return out;
}
