// A IA sugere candidatas a partir dos padrões e hipóteses — é aqui que entram
// coisas que nenhum grafo de similaridade acharia (ex.: "outras músicas que
// viralizaram no TikTok em 2020 com esse mesmo clima").

import { z } from "zod";
import { structured } from "@/lib/ai/client";
import type { Dossier } from "@/lib/ai/dossier";

const Schema = z.object({
  suggestions: z.array(
    z.object({
      artist: z.string(),
      title: z.string(),
      why: z.string(),
      hypothesis_id: z.string().nullable(),
      cluster_id: z.string().nullable(),
    }),
  ),
});
export type AiSuggestion = z.infer<typeof Schema>["suggestions"][number];

const SYSTEM = `Você é um curador musical com conhecimento enciclopédico e faro para descobertas. Sugira faixas REAIS (artista e título exatos, como aparecem no Spotify) que a pessoa provavelmente nunca ouviu e vai amar.

Regras:
- Baseie-se no dossiê (padrões, hipóteses, o que evitar), no modo pedido e nas preferências.
- Varie artistas: no máximo 1 faixa por artista. No máximo 30% de artistas que a pessoa já conhece.
- Nunca sugira faixas da lista "já conhece".
- Inclua algumas faixas que testem as hipóteses marcadas como "testing" (preencha hypothesis_id).
- Respeite a preferência de nicho/popular: se ela prefere nicho, priorize artistas pequenos (mas reais e existentes no Spotify).
- Nada de música gerada por IA ou artistas fantasmas de playlists genéricas.
- "why": uma frase curta em português explicando a conexão.`;

export async function aiCandidates(input: {
  userId: string;
  dossier: Dossier | null;
  modeText: string;
  preferencesText: string;
  knownArtists: string[];
  knownSample: string[];
  count: number;
}): Promise<AiSuggestion[]> {
  const user = [
    `## Modo\n${input.modeText}`,
    `## Preferências\n${input.preferencesText}`,
    `## Dossiê\n${input.dossier ? JSON.stringify({ summary: input.dossier.summary, patterns: input.dossier.patterns, hypotheses: input.dossier.hypotheses, avoid: input.dossier.avoid, clusters: input.dossier.clusters }) : "(ainda não existe — use o modo e as preferências)"}`,
    `## Artistas que já conhece (amostra)\n${input.knownArtists.slice(0, 80).join(", ")}`,
    `## Já conhece (não sugira)\n${input.knownSample.slice(0, 120).join("\n")}`,
    `Sugira ${input.count} faixas.`,
  ].join("\n\n");
  const res = await structured({ purpose: "ai_candidates", userId: input.userId, system: SYSTEM, user, schema: Schema, effort: "medium", maxTokens: 12000 });
  return res.suggestions;
}
