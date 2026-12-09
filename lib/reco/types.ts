import type { Scalars, TrackCard } from "@/lib/types";

/** Uma candidata que já foi resolvida no Spotify e tem vetor. */
export type Candidate = {
  trackId: string;
  name: string;
  artists: string[];
  isrc?: string | null;
  albumImageUrl?: string | null;
  card: TrackCard;
  vector: number[];
  scalars: Scalars;
  sources: string[]; // lastfm_similar, lastfm_artist, deezer_related, ai, ...
  sourceScore: number; // 0..1 (ex.: "match" do Last.fm)
  clusterId?: string | null;
  hypothesisId?: string | null;
  seed?: string | null; // de onde veio (ex.: "Parecida com “X”, de Y")
  why?: string | null; // justificativa da IA, quando a candidata veio dela
  // preenchidos no ranking
  modelScore?: number;
  predicted?: number;
  uncertainty?: number;
  finalScore?: number;
  /** Fatores do ranking em escala log (ver rank.ts) e a nota do combinador (soma ponderada deles). */
  factors?: import("@/lib/reco/rank").Factors;
  combinedScore?: number;
};
