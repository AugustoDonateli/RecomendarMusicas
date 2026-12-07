import type { Share } from "@/components/Charts";

export type Dossier = {
  summary: string;
  clusters: { id: string; name: string; description: string }[];
  patterns: { title: string; evidence: string; coverage_pct: number; confidence: number }[];
  hypotheses: { id: string; statement: string; evidence: string; confidence: number; status: "testing" | "confirmed" | "rejected"; probe: string }[];
  avoid: string[];
  createdAt: string;
};

export type DnaData = {
  dna: {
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
    uses?: Share[];
    topArtists: Share[];
    sound?: { measured: number; traits: Share[]; bpm: number | null } | null;
  };
  clusters: { id: string; name: string; label: string; size: number; examples: { id: string; name: string; artist: string; image: string | null }[] }[];
  weights: { positive: { label: string; weight: number }[]; negative: { label: string; weight: number }[] } | null;
  learned: Record<string, { label: string; left: string; right: string; value: number; mode: string }>;
  dossier: Dossier | null;
  tests: { id: string; tested: number; positive: number; negative: number }[];
  modelUpdates: number;
};
