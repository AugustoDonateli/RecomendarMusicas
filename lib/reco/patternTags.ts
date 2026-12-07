// Do padrão para a busca: transforma as "regras claras" de uma playlist (ex.: "pra jogar",
// "viralizou em 2020", "anos 80", "em espanhol") em tags do Last.fm que garimpam faixas novas
// com esse mesmo padrão — mesmo sem IA.

import { FEATURE_SEGMENT, SEGMENT_OFFSET } from "@/lib/features/trackVector";
import { VOCAB } from "@/lib/features/vocabulary";
import type { Rule } from "@/lib/model/profile";
import { CULTURAL_CONTEXTS, LANGUAGES, MOODS, PRODUCTIONS, USE_CONTEXTS, VOCAL_STYLES } from "@/lib/types";

const USE_TAG: Record<(typeof USE_CONTEXTS)[number], string> = {
  gaming: "gaming",
  workout: "workout",
  focus: "study",
  driving: "driving",
  party: "party",
  relax: "chill",
  sleep: "sleep",
  romance: "romantic",
};
const CULTURE_TAG: Record<(typeof CULTURAL_CONTEXTS)[number], string | null> = {
  tiktok_viral: "tiktok",
  soundtrack: "soundtrack",
  meme: "meme",
  anime: "anime",
  gaming: "video game music",
  classic_hit: "classic",
  underground_scene: "underground",
  sports: "sports",
  seasonal: null, // Natal, Carnaval, festa junina… a IA nomeia melhor
};
const LANGUAGE_TAG: Record<(typeof LANGUAGES)[number], string | null> = {
  pt: "brazilian",
  en: null,
  es: "spanish",
  ko: "k-pop",
  ja: "japanese",
  fr: "french",
  other: null,
  instrumental: "instrumental",
};
const MOOD_TAG: Record<(typeof MOODS)[number], string> = {
  melancholic: "sad",
  euphoric: "euphoric",
  chill: "chill",
  aggressive: "aggressive",
  romantic: "romantic",
  nostalgic: "nostalgic",
  dark: "dark",
  uplifting: "uplifting",
};
const PRODUCTION_TAG: Record<(typeof PRODUCTIONS)[number], string | null> = {
  lofi: "lo-fi",
  polished: null,
  acoustic: "acoustic",
  electronic: "electronic",
  orchestral: "orchestral",
  live: "live",
};
const VOCAL_TAG = ["female vocalists", "male vocalists", null, "instrumental"]; // feminino, masculino, misto, sem vocal
const VOCAL_STYLE_TAG: Record<(typeof VOCAL_STYLES)[number], string | null> = { soft: null, powerful: null, autotune: null, rap: "rap", falsetto: null };
const ERA_TAG = ["60s", "70s", "80s", "90s", "00s", null, null, null, null]; // as épocas recentes são genéricas demais

/** A tag do Last.fm de uma dimensão do vetor (ou null, se não houver uma boa). */
export function tagForFeature(i: number): string | null {
  const seg = FEATURE_SEGMENT[i];
  const k = i - (SEGMENT_OFFSET[seg] ?? 0);
  switch (seg) {
    case "tags":
      return VOCAB[k]?.aliases[0] ?? null;
    case "use":
      return USE_TAG[USE_CONTEXTS[k]] ?? null;
    case "culture":
      return CULTURE_TAG[CULTURAL_CONTEXTS[k]] ?? null;
    case "viral_year":
      return "tiktok";
    case "language":
      return LANGUAGE_TAG[LANGUAGES[k]] ?? null;
    case "mood":
      return MOOD_TAG[MOODS[k]] ?? null;
    case "production":
      return PRODUCTION_TAG[PRODUCTIONS[k]] ?? null;
    case "vocal":
      return VOCAL_TAG[k] ?? null;
    case "vocal_style":
      return VOCAL_STYLE_TAG[VOCAL_STYLES[k]] ?? null;
    case "era":
      return ERA_TAG[k] ?? null;
    default:
      return null;
  }
}

/**
 * Tags para garimpar: primeiro as das regras medidas (o que o conjunto tem muito mais que as
 * vizinhas), depois as sugeridas pela IA. Sem repetição, no máximo `max`.
 */
export function patternTags(rules: Rule[], aiTags: string[] = [], max = 5): { tag: string; label: string }[] {
  const out: { tag: string; label: string }[] = [];
  const seen = new Set<string>();
  const push = (tag: string | null | undefined, label: string) => {
    const t = tag?.trim().toLowerCase();
    if (!t || seen.has(t) || out.length >= max) return;
    seen.add(t);
    out.push({ tag: t, label });
  };
  for (const r of rules) push(tagForFeature(r.i), r.label);
  for (const t of aiTags) push(t, t);
  return out;
}
