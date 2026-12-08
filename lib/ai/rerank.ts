// Ranking estágio 2: a IA olha as ~45 melhores do modelo, com o dossiê e as
// preferências, e escolhe as finais com "% de chance de você curtir" e o porquê.
//
// Em duas etapas, para sair rápido sem perder nada: primeiro a escolha (só as refs, o % e a
// hipótese testada: resposta curta, poucos segundos) e depois o porquê de cada escolhida, em
// grupos pequenos e em paralelo. Antes era uma resposta longa só (~30 s).

import { z } from "zod";
import { structured } from "@/lib/ai/client";
import type { Dossier } from "@/lib/ai/dossier";

const SelectSchema = z.object({
  picks: z.array(
    z.object({
      ref: z.string(),
      predicted_like_pct: z.number().describe("0 a 100"),
      hypothesis_id: z.string().nullable(),
    }),
  ),
  note: z.string().describe("uma frase sobre a lista como um todo"),
});

const ReasonSchema = z.object({
  reasons: z.array(
    z.object({
      ref: z.string(),
      reason: z.string().describe("até ~140 caracteres, português, falando com a pessoa, específico"),
    }),
  ),
});

export type RerankResult = {
  picks: { ref: string; predicted_like_pct: number; reason: string; hypothesis_id: string | null }[];
  note: string;
};

const SYSTEM = `Você é a etapa final de um recomendador musical obcecado por precisão. Recebe candidatas já pré-selecionadas por um modelo estatístico (com a nota do modelo) e escolhe as melhores para esta pessoa.

Regras:
- Escolha exatamente a quantidade pedida, ordenadas da melhor para a pior.
- Use o dossiê (padrões, hipóteses, o que evitar), as preferências e o modo. Desconfie de candidatas que só parecem boas pelas tags.
- Reserve as vagas pedidas para TESTAR hipóteses em "testing" (preencha hypothesis_id), escolhendo candidatas que realmente testem a hipótese.
- Diversidade: evite faixas quase iguais em sequência; no máximo 2 do mesmo artista.
- predicted_like_pct: sua estimativa honesta e calibrada (use a calibração informada para não ser otimista demais).`;

const REASON_SYSTEM = `Você escreve o porquê de recomendações musicais já escolhidas para uma pessoa, a partir do gosto dela (dossiê, preferências e modo) e dos dados de cada faixa.

Regras:
- Uma "reason" por faixa recebida, com a mesma ref.
- Específica e verdadeira, ligando a faixa ao gosto da pessoa (ex.: "Mesmo vocal sussurrado e lo-fi das suas favoritas; viralizou no TikTok em 2021"). Nunca invente fatos sobre a faixa.
- Se a faixa testa uma hipótese, a reason pode dizer o que ela tem de novo em relação ao que a pessoa já curte.
- Português, falando com a pessoa, até ~140 caracteres.`;

const REASON_GROUP = 5;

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
  const taste = [
    `## Modo\n${input.modeText}`,
    `## Preferências\n${input.preferencesText}`,
    `## Dossiê\n${input.dossier ? JSON.stringify({ summary: input.dossier.summary, patterns: input.dossier.patterns, hypotheses: input.dossier.hypotheses, avoid: input.dossier.avoid }) : "(ainda não existe)"}`,
  ];
  const header = "ref | faixa | ano | tags | ouvintes | descrição | nota do modelo | origem";
  const user = [
    ...taste,
    `## Calibração\n${input.calibrationText}`,
    `## Candidatas (${header})\n${input.candidateLines.join("\n")}`,
    `Escolha ${input.count} faixas, reservando ${input.hypothesisSlots} vagas para testar hipóteses.`,
  ].join("\n\n");
  const sel = await structured({ purpose: "rerank", userId: input.userId, system: SYSTEM, user, schema: SelectSchema, effort: "medium", maxTokens: 4000 });

  const lineByRef = new Map(input.candidateLines.map((l) => [l.split("|")[0].trim(), l]));
  const seen = new Set<string>();
  const picks = sel.picks.filter((p) => lineByRef.has(p.ref.trim()) && !seen.has(p.ref.trim()) && seen.add(p.ref.trim())).slice(0, input.count);

  // O porquê de cada escolhida, em paralelo. Se um grupo falhar, o site usa a explicação do modelo.
  const reasons = new Map<string, string>();
  const groups: (typeof picks)[] = [];
  for (let i = 0; i < picks.length; i += REASON_GROUP) groups.push(picks.slice(i, i + REASON_GROUP));
  await Promise.all(
    groups.map(async (g) => {
      try {
        const res = await structured({
          purpose: "rerank_reasons",
          userId: input.userId,
          system: REASON_SYSTEM,
          user: [...taste, `## Faixas escolhidas (${header})\n${g.map((p) => lineByRef.get(p.ref.trim())).join("\n")}`, `Escreva a reason de cada uma das ${g.length} faixas.`].join("\n\n"),
          schema: ReasonSchema,
          effort: "medium",
          maxTokens: 2000,
        });
        for (const r of res.reasons) if (r.reason.trim()) reasons.set(r.ref.trim(), r.reason.trim());
      } catch (e) {
        console.error("porquês da IA", e);
      }
    }),
  );

  return { picks: picks.map((p) => ({ ...p, ref: p.ref.trim(), reason: reasons.get(p.ref.trim()) ?? "" })), note: sel.note };
}
