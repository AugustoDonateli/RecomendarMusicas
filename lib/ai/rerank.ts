// Ranking estágio 2: a IA olha as ~60 melhores do modelo, com o dossiê e as
// preferências, e escolhe as finais com "% de chance de você curtir" e o porquê.

import { z } from "zod";
import { structured } from "@/lib/ai/client";
import type { Dossier } from "@/lib/ai/dossier";

const Schema = z.object({
  picks: z.array(
    z.object({
      ref: z.string(),
      predicted_like_pct: z.number().describe("0 a 100"),
      reason: z.string().describe("até ~140 caracteres, português, falando com a pessoa, específico"),
      hypothesis_id: z.string().nullable(),
    }),
  ),
  note: z.string().describe("uma frase sobre a lista como um todo"),
});
export type RerankResult = z.infer<typeof Schema>;

const SYSTEM = `Você é a etapa final de um recomendador musical obcecado por precisão. Recebe candidatas já pré-selecionadas por um modelo estatístico (com a nota do modelo) e escolhe as melhores para esta pessoa.

Regras:
- Escolha exatamente a quantidade pedida, ordenadas da melhor para a pior.
- Use o dossiê (padrões, hipóteses, o que evitar), as preferências e o modo. Desconfie de candidatas que só parecem boas pelas tags.
- Reserve as vagas pedidas para TESTAR hipóteses em "testing" (preencha hypothesis_id), escolhendo candidatas que realmente testem a hipótese.
- Diversidade: evite faixas quase iguais em sequência; no máximo 2 do mesmo artista.
- predicted_like_pct: sua estimativa honesta e calibrada (use a calibração informada para não ser otimista demais).
- reason: específica e verdadeira, ligando a faixa ao gosto da pessoa (ex.: "Mesmo vocal sussurrado e lo-fi das suas favoritas; viralizou no TikTok em 2021"). Nunca invente fatos sobre a faixa.`;

export async function rerank(input: {
  userId: string;
  dossier: Dossier | null;
  modeText: string;
  preferencesText: string;
  calibrationText: string;
  candidateLines: string[];
  count: number;
  hypothesisSlots: number;
}): Promise<RerankResult> {
  const user = [
    `## Modo\n${input.modeText}`,
    `## Preferências\n${input.preferencesText}`,
    `## Calibração\n${input.calibrationText}`,
    `## Dossiê\n${input.dossier ? JSON.stringify({ summary: input.dossier.summary, patterns: input.dossier.patterns, hypotheses: input.dossier.hypotheses, avoid: input.dossier.avoid }) : "(ainda não existe)"}`,
    `## Candidatas (ref | faixa | ano | tags | ouvintes | descrição | nota do modelo | origem)\n${input.candidateLines.join("\n")}`,
    `Escolha ${input.count} faixas, reservando ${input.hypothesisSlots} vagas para testar hipóteses.`,
  ].join("\n\n");
  return structured({ purpose: "rerank", userId: input.userId, system: SYSTEM, user, schema: Schema, effort: "medium", maxTokens: 12000 });
}
