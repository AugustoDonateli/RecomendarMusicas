// A IA lê uma playlist (nome, faixas com descrições e o perfil estatístico) e diz qual é o
// FIO CONDUTOR dela: pode ser o uso ("pra jogar"), um momento cultural ("virais de 2020",
// "trilhas de novela"), a época, o idioma, o clima, o tipo de voz, o tema das letras…
// O resultado guia as candidatas, o reranking e as tags garimpadas na comunidade (Last.fm ou ListenBrainz).

import { z } from "zod";
import { structured } from "@/lib/ai/client";

const Schema = z.object({
  theme: z.string().describe("o fio condutor em até ~90 caracteres, em português, específico (não só o gênero, se houver algo mais forte)"),
  purpose: z.string().nullable().describe("para que/quando é ouvida, se der para inferir (ex.: 'pra jogar', 'pra treinar', 'pra dormir'); senão null"),
  rules: z.array(z.string()).describe("2 a 5 regras concretas que uma faixa nova precisa seguir para caber"),
  flexible: z.array(z.string()).describe("o que varia livremente (ex.: gênero, idioma, época)"),
  avoid: z.array(z.string()).describe("o que quebraria a playlist"),
  lastfm_tags: z.array(z.string()).describe("2 a 5 tags de comunidade musical (estilo Last.fm/MusicBrainz), em inglês e minúsculas, que garimpam faixas desse padrão (ex.: 'video game music', 'phonk', 'bossa nova', 'study')"),
  confidence: z.number().describe("0 a 1"),
});
export type SetTheme = z.infer<typeof Schema>;

const SYSTEM = `Você é um curador musical que descobre o FIO CONDUTOR de uma playlist: o que faz essas faixas estarem juntas.

O padrão pode ser de qualquer tipo, e muitas vezes NÃO é o gênero:
- uso: pra jogar, treinar, estudar, dirigir, dormir, festa, faxina, a dois;
- momento cultural: virais do TikTok de um ano, trilhas de uma série/novela/jogo, aberturas de anime, músicas de Copa, hits de um verão;
- época ou geração (ex.: "o que tocava em 2012"), idioma, país ou cena;
- clima e energia, tipo de voz (ex.: vocal feminino sussurrado), produção (lo-fi, acústico);
- tema das letras (ex.: músicas sobre estrada, sobre saudade), artista/produtor/selo em comum.

Use o nome da playlist (é a pista mais forte da intenção), as faixas e o perfil estatístico (o que aparece muito mais nela do que no resto). Seja específico e honesto: se o padrão for só gênero e clima, diga isso; se houver dois padrões juntos (ex.: funk + pra treinar), diga os dois. Nunca invente fatos sobre faixas.`;

export async function analyzeSet(input: { userId: string; name: string; kind: "playlist" | "lado"; trackLines: string[]; profileText: string }): Promise<SetTheme> {
  const user = [
    `## ${input.kind === "playlist" ? "Playlist" : "Um dos lados musicais da pessoa"}: "${input.name}" (${input.trackLines.length} faixas na amostra)`,
    `## Perfil estatístico\n${input.profileText || "(sem traços fortes)"}`,
    `## Faixas (artista — faixa | ano | tags | descrição)\n${input.trackLines.join("\n")}`,
  ].join("\n\n");
  return structured({ purpose: "set_theme", userId: input.userId, system: SYSTEM, user, schema: Schema, effort: "low", maxTokens: 4000 });
}

export function themeText(t: SetTheme): string {
  return [
    `Fio condutor (IA): ${t.theme}${t.purpose ? ` — uso: ${t.purpose}` : ""}.`,
    t.rules.length ? `Regras para caber: ${t.rules.join("; ")}.` : "",
    t.flexible.length ? `Pode variar: ${t.flexible.join(", ")}.` : "",
    t.avoid.length ? `Quebraria a playlist: ${t.avoid.join(", ")}.` : "",
  ]
    .filter(Boolean)
    .join("\n");
}
