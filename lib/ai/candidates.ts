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
- Sugira exatamente a quantidade pedida (nem mais, nem menos).
- "why": uma frase curta em português (até ~12 palavras) explicando a conexão.`;

type Input = {
  userId: string;
  dossier: Dossier | null;
  modeText: string;
  preferencesText: string;
  knownArtists: string[];
  knownSample: string[];
  count: number;
  /** Pedido com foco (uma música, uma playlist, um lado do gosto): não divide por lados. */
  focused?: boolean;
};

/**
 * O tempo de uma chamada cresce com o tamanho da resposta: em vez de uma lista longa, duas metades
 * em paralelo, cada uma cuidando de uma parte do gosto (ou, num pedido com foco, das escolhas mais
 * certeiras e de um passo além). A mesma quantidade de sugestões, na metade do tempo.
 */
function plan(input: Input): { count: number; focus: string | null }[] {
  if (input.count < 12) return [{ count: input.count, focus: null }];
  const half = Math.ceil(input.count / 2);
  const rest = input.count - half;
  const clusters = input.dossier?.clusters ?? [];
  if (!input.focused && clusters.length >= 2) {
    const names = (odd: number) =>
      clusters
        .filter((_, i) => i % 2 === odd)
        .map((c) => `${c.name} (${c.id})`)
        .join(", ");
    return [
      { count: half, focus: `Esta é a parte 1 de 2 das sugestões. Concentre-se nestes lados do gosto: ${names(0)}. A outra parte cuida de: ${names(1)}.` },
      { count: rest, focus: `Esta é a parte 2 de 2 das sugestões. Concentre-se nestes lados do gosto: ${names(1)}. A outra parte cuida de: ${names(0)}.` },
    ];
  }
  return [
    { count: half, focus: "Esta é a parte 1 de 2 das sugestões: traga as escolhas mais certeiras para o pedido." },
    { count: rest, focus: "Esta é a parte 2 de 2 das sugestões. A outra parte já traz as mais certeiras; aqui, vá um passo além: artistas menos óbvios, com a mesma essência do pedido." },
  ];
}

async function ask(input: Input, count: number, focus: string | null): Promise<AiSuggestion[]> {
  const user = [
    `## Modo\n${input.modeText}`,
    focus ? `## Foco desta parte\n${focus}` : "",
    `## Preferências\n${input.preferencesText}`,
    `## Dossiê\n${input.dossier ? JSON.stringify({ summary: input.dossier.summary, patterns: input.dossier.patterns, hypotheses: input.dossier.hypotheses, avoid: input.dossier.avoid, clusters: input.dossier.clusters }) : "(ainda não existe — use o modo e as preferências)"}`,
    `## Artistas que já conhece (amostra)\n${input.knownArtists.slice(0, 80).join(", ")}`,
    `## Já conhece (não sugira)\n${input.knownSample.slice(0, 120).join("\n")}`,
    `Sugira exatamente ${count} faixas.`,
  ]
    .filter(Boolean)
    .join("\n\n");
  const res = await structured({ purpose: "ai_candidates", userId: input.userId, system: SYSTEM, user, schema: Schema, effort: "medium", maxTokens: 8000 });
  return res.suggestions.slice(0, count);
}

export async function aiCandidates(input: Input): Promise<AiSuggestion[]> {
  const settled = await Promise.allSettled(plan(input).map((p) => ask(input, p.count, p.focus)));
  const ok = settled.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
  if (!ok.length) throw (settled[0] as PromiseRejectedResult).reason;
  // Juntando as partes: no máximo uma faixa por artista, como na regra.
  const seen = new Set<string>();
  return ok.flat().filter((s) => {
    const k = s.artist.trim().toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
