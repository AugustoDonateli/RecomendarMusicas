// Tipos compartilhados pelo motor de recomendação.

export type TagCount = { name: string; count: number };

export type AudioFeatures = {
  energy?: number;
  valence?: number;
  danceability?: number;
  acousticness?: number;
  instrumentalness?: number;
  speechiness?: number;
  tempo?: number;
};

export const VOCAL_GENDERS = ["female", "male", "mixed", "none", "unknown"] as const;
export const VOCAL_STYLES = ["soft", "powerful", "autotune", "rap", "falsetto"] as const;
export const PRODUCTIONS = ["lofi", "polished", "acoustic", "electronic", "orchestral", "live"] as const;
export const MOODS = ["melancholic", "euphoric", "chill", "aggressive", "romantic", "nostalgic", "dark", "uplifting"] as const;
export const LANGUAGES = ["pt", "en", "es", "ko", "ja", "fr", "other", "instrumental"] as const;
/** Para que a música "serve" (o uso, não o gênero): o que une uma playlist "pra jogar", "pra treinar"… */
export const USE_CONTEXTS = ["gaming", "workout", "focus", "driving", "party", "relax", "sleep", "romance"] as const;
export const CULTURAL_CONTEXTS = ["tiktok_viral", "soundtrack", "meme", "anime", "gaming", "classic_hit", "underground_scene", "sports", "seasonal"] as const;

export type VocalGender = (typeof VOCAL_GENDERS)[number];
export type VocalStyle = (typeof VOCAL_STYLES)[number];
export type Production = (typeof PRODUCTIONS)[number];
export type Mood = (typeof MOODS)[number];
export type Language = (typeof LANGUAGES)[number];
export type CulturalContext = (typeof CULTURAL_CONTEXTS)[number];
export type UseContext = (typeof USE_CONTEXTS)[number];

/** O que a IA descreve sobre uma faixa (vocabulário fechado, para virar números). */
export type AiDescriptors = {
  vocal_gender: VocalGender;
  vocal_styles: VocalStyle[];
  production: Production[];
  moods: Mood[];
  language: Language;
  cultural_contexts: { type: CulturalContext; year: number | null; confidence: number }[];
  scene: string;
  /** Usos típicos (jogar, treinar, estudar…). Opcional: descrições antigas não têm. */
  use_contexts?: UseContext[];
  /** Fato marcante e verificável, em texto livre (ex.: "rádio do GTA San Andreas"). */
  notable?: string | null;
  /**
   * Marcas livres, sem lista fixa (ex.: "letra sobre saudade", "música de churrasco", "pra faxina"):
   * pegam padrões que nenhum campo acima previu. Opcional: descrições antigas não têm.
   */
  free_tags?: string[];
  energy: number;
  valence: number;
  danceability: number;
  acousticness: number;
  likely_ai_generated: number;
  confidence: number;
};

/** Tudo que sabemos de uma faixa, vindo de várias fontes. */
export type TrackCard = {
  id: string;
  name: string;
  artists: string[];
  releaseYear?: number | null;
  tags?: TagCount[] | null;
  artistTags?: TagCount[] | null;
  listeners?: number | null;
  deezerRank?: number | null;
  bpm?: number | null;
  audio?: AudioFeatures | null;
  ai?: AiDescriptors | null;
  /** Impressão digital do som (lib/features/sound.ts), medida na prévia. */
  sound?: number[] | null;
};

/** Controles "escalares" do perfil, todos normalizados em [0, 1]. */
export const SCALAR_KEYS = ["niche", "energy", "era", "discovery", "instrumental"] as const;
export type ScalarKey = (typeof SCALAR_KEYS)[number];
export type Scalars = Partial<Record<ScalarKey, number>>;
