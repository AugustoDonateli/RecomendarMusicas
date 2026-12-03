// O dossiê do seu gosto: a IA lê as estatísticas e os sinais e escreve padrões e
// HIPÓTESES testáveis ("gosta de vocal sussurrado, rejeita autotune"), que o
// sistema testa nas recomendações seguintes.

import { z } from "zod";
import { structured } from "@/lib/ai/client";

export const DossierSchema = z.object({
  summary: z.string().describe("2-3 frases em português, falando com o usuário (você), certeiras e específicas"),
  clusters: z.array(z.object({ id: z.string(), name: z.string().describe("nome curto e criativo em português"), description: z.string() })),
  patterns: z.array(
    z.object({
      title: z.string().describe("padrão em português, específico (ex.: '62% viralizou no TikTok entre 2019 e 2021')"),
      evidence: z.string(),
      coverage_pct: z.number(),
      confidence: z.number().describe("0 a 1"),
    }),
  ),
  hypotheses: z.array(
    z.object({
      id: z.string().describe("id curto estável, ex.: 'h-vocal-sussurrado'"),
      statement: z.string(),
      evidence: z.string(),
      confidence: z.number().describe("0 a 1"),
      status: z.enum(["testing", "confirmed", "rejected"]),
      probe: z.string().describe("como testar: que tipo de faixa recomendar (artistas/cenas/características)"),
    }),
  ),
  avoid: z.array(z.string()).describe("coisas que o usuário claramente rejeita"),
});
export type Dossier = z.infer<typeof DossierSchema>;

const SYSTEM = `Você é o "cientista do gosto" de um sistema de recomendação musical extremamente preciso.
Sua tarefa: a partir das estatísticas da biblioteca do usuário, dos clusters (os vários "eus" musicais), dos pesos aprendidos pelo modelo e dos sinais de comportamento (o que ele ouviu até o fim, pulou, salvou, ouviu depois no Spotify), escrever um dossiê.

Regras:
- Seja ESPECÍFICO e baseado em evidência. Nada de clichês ("você tem um gosto eclético"). Cite números, cenas, épocas, características de vocal/produção e contextos culturais (ex.: virais do TikTok de um ano específico, trilhas de séries).
- Padrões: 4 a 8, cada um com cobertura (%) e confiança.
- Hipóteses: 3 a 6, testáveis e não óbvias. Mantenha os ids de hipóteses anteriores quando forem as mesmas e atualize status/confiança usando os resultados dos testes (taxa de aprovação das faixas que testaram cada hipótese). Confirme com evidência forte; rejeite quando os testes falharem.
- "avoid": o que o usuário rejeita (com base em pulos/negativos), se houver evidência.
- Dê nomes criativos e precisos aos clusters, usando os mesmos ids recebidos.
- Escreva tudo em português do Brasil, falando diretamente com o usuário.`;

export async function writeDossier(input: {
  userId: string;
  dnaText: string;
  clustersText: string;
  weightsText: string;
  feedbackText: string;
  hypothesisResultsText: string;
  previous?: Dossier | null;
}): Promise<Dossier> {
  const user = [
    "## DNA (estatísticas da biblioteca)",
    input.dnaText,
    "## Clusters",
    input.clustersText,
    "## O que o modelo aprendeu (pesos)",
    input.weightsText,
    "## Sinais recentes",
    input.feedbackText || "(ainda sem sinais)",
    "## Resultados dos testes de hipóteses",
    input.hypothesisResultsText || "(nenhum teste ainda)",
    "## Dossiê anterior",
    input.previous ? JSON.stringify({ hypotheses: input.previous.hypotheses, avoid: input.previous.avoid }) : "(primeiro dossiê)",
  ].join("\n\n");
  return structured({ purpose: "dossier", userId: input.userId, system: SYSTEM, user, schema: DossierSchema, effort: "high", maxTokens: 16000 });
}
