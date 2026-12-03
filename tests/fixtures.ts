// Catálogo sintético para testar o motor sem internet.
import type { AiDescriptors, TrackCard } from "@/lib/types";
import { mulberry32 } from "@/lib/util/random";

const STYLES = [
  { tags: ["indie pop", "bedroom pop", "sad"], moods: ["melancholic"], energy: 0.35, year: 2020, lang: "en" },
  { tags: ["funk carioca", "baile funk", "party"], moods: ["euphoric"], energy: 0.85, year: 2022, lang: "pt" },
  { tags: ["heavy metal", "hard rock"], moods: ["aggressive"], energy: 0.95, year: 1990, lang: "en" },
  { tags: ["mpb", "bossa nova", "acoustic"], moods: ["chill"], energy: 0.3, year: 1970, lang: "pt" },
  { tags: ["k-pop", "dance pop"], moods: ["uplifting"], energy: 0.8, year: 2019, lang: "ko" },
  { tags: ["ambient", "instrumental"], moods: ["chill"], energy: 0.15, year: 2015, lang: "instrumental" },
] as const;

export function makeCatalog(perStyle = 60, seed = 1): (TrackCard & { style: number })[] {
  const rng = mulberry32(seed);
  const out: (TrackCard & { style: number })[] = [];
  STYLES.forEach((st, si) => {
    for (let i = 0; i < perStyle; i++) {
      const niche = rng() < 0.5;
      const ai: AiDescriptors = {
        vocal_gender: st.lang === "instrumental" ? "none" : rng() < 0.5 ? "female" : "male",
        vocal_styles: [],
        production: [],
        moods: [...st.moods],
        language: st.lang,
        cultural_contexts: si === 0 && rng() < 0.6 ? [{ type: "tiktok_viral", year: 2020, confidence: 0.8 }] : [],
        scene: st.tags[0],
        energy: Math.min(1, Math.max(0, st.energy + (rng() - 0.5) * 0.2)),
        valence: rng(),
        danceability: rng(),
        acousticness: rng(),
        likely_ai_generated: 0,
        confidence: 0.8,
      };
      out.push({
        id: `s${si}-t${i}`,
        name: `Track ${si}-${i}`,
        artists: [`Artist ${si}-${i % 15}`],
        releaseYear: st.year + Math.round((rng() - 0.5) * 6),
        tags: st.tags.map((t, j) => ({ name: t, count: 100 - j * 20 })),
        listeners: niche ? 2_000 + rng() * 20_000 : 2_000_000 + rng() * 5_000_000,
        ai,
        style: si,
      });
    }
  });
  return out;
}
