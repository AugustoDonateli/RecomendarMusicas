// A IA descreve cada música num vocabulário fechado (vocal, produção, humor, idioma,
// contexto cultural como "viralizou no TikTok em 2020"...). Vira números no vetor.

import { z } from "zod";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { aiAvailable } from "@/lib/ai/budget";
import { AiError, anthropic, logUsage, model, structured } from "@/lib/ai/client";
import {
  CULTURAL_CONTEXTS,
  LANGUAGES,
  MOODS,
  PRODUCTIONS,
  USE_CONTEXTS,
  VOCAL_GENDERS,
  VOCAL_STYLES,
  type AiDescriptors,
  type TrackCard,
} from "@/lib/types";
import { clamp } from "@/lib/util/text";
import { cleanFreeTag, freeTagKey } from "@/lib/features/freeTags";
import { db } from "@/lib/db/supabase";

const DescriptorItem = z.object({
  ref: z.string(),
  vocal_gender: z.enum(VOCAL_GENDERS),
  vocal_styles: z.array(z.enum(VOCAL_STYLES)),
  production: z.array(z.enum(PRODUCTIONS)),
  moods: z.array(z.enum(MOODS)),
  language: z.enum(LANGUAGES),
  cultural_contexts: z.array(
    z.object({
      type: z.enum(CULTURAL_CONTEXTS),
      year: z.number().nullable().describe("ano em que o contexto aconteceu (ex.: ano em que viralizou), ou null"),
      confidence: z.number().describe("0 a 1"),
    }),
  ),
  scene: z.string().describe("cena/subgênero específico em 1-4 palavras, em inglês (ex.: 'bedroom pop', 'funk mandelão')"),
  use_contexts: z.array(z.enum(USE_CONTEXTS)).describe("0 a 3 usos em que a faixa costuma ser ouvida"),
  notable: z.string().nullable().describe("fato marcante e verificável em até ~12 palavras (ex.: 'rádio do GTA San Andreas', 'abertura de Naruto'), ou null"),
  free_tags: z
    .array(z.string())
    .describe("3 a 6 marcas livres, em português, minúsculas, 1 a 4 palavras cada, sobre o que os outros campos NÃO cobrem (ex.: 'letra sobre saudade', 'música de churrasco', 'pra faxina', 'sofrência')"),
  energy: z.number().describe("0 a 1"),
  valence: z.number().describe("0 (triste) a 1 (alegre)"),
  danceability: z.number().describe("0 a 1"),
  acousticness: z.number().describe("0 a 1"),
  likely_ai_generated: z.number().describe("0 a 1: chance de ser faixa gerada por IA / artista fantasma de fazenda de conteúdo"),
  confidence: z.number().describe("0 a 1: quão bem você conhece esta faixa"),
});
const DescriptorBatch = z.object({ tracks: z.array(DescriptorItem) });

export const DESCRIPTOR_SYSTEM = `Você é um musicólogo e pesquisador de cultura pop com conhecimento enciclopédico de música do mundo todo (inclusive brasileira, latina, asiática, underground e virais de internet).

Para cada faixa recebida, descreva-a usando EXATAMENTE o vocabulário do schema:
- vocal_gender: gênero da voz principal ("none" se instrumental, "unknown" se não souber).
- vocal_styles: soft = suave/sussurrado/íntimo; powerful = potente/belting; autotune = autotune evidente; rap = rap/flow falado; falsetto.
- production: lofi, polished (mainstream polida), acoustic, electronic, orchestral, live (cru/ao vivo/banda).
- moods: 1 a 3 humores predominantes.
- language: idioma principal da letra ("instrumental" se não tiver letra).
- cultural_contexts: SÓ inclua quando tiver boa evidência. tiktok_viral = viralizou no TikTok/Reels (year = ano em que VIRALIZOU, que pode ser bem depois do lançamento); soundtrack = ficou conhecida por filme/série/novela; meme; anime; gaming = É música DE jogo (trilha, rádio de GTA, FIFA, Guitar Hero…); classic_hit = clássico consagrado; underground_scene = parte de uma cena underground; sports = associada a esporte/torcida/Copa; seasonal = ligada a uma data (Natal, Carnaval, festa junina…).
- scene: o subgênero/cena mais específico possível.
- use_contexts: para que as pessoas costumam ouvir a faixa (não confunda com cultural_contexts): gaming = boa pra ouvir JOGANDO (ex.: phonk, trap, EDM, rock pesado); workout = treino/academia; focus = estudar/trabalhar; driving = estrada/dirigir; party = festa; relax = relaxar; sleep = dormir; romance = a dois. Deixe vazio se nada for típico.
- notable: um fato marcante que ajude a achar faixas do mesmo "universo" (jogo, série, novela, evento, trend). Só fatos que você sabe; na dúvida, null.
- free_tags: 3 a 6 MARCAS LIVRES, sem lista fixa, para o que os campos acima não dizem: tema da letra ("letra sobre saudade", "letra sobre estrada"), ocasião ("música de churrasco", "pra faxina", "hino de formatura"), sensação ou estética ("sofrência", "clima de fim de tarde", "voz e violão"), público ou momento ("trend de dancinha", "trilha de novela das 9"). Não repita o gênero, o humor, o idioma nem os usos já marcados. Se uma das "marcas já em uso" servir, use exatamente a mesma grafia; crie uma nova só quando nenhuma servir.
- energy/valence/danceability/acousticness: estimativas de 0 a 1.
- likely_ai_generated: alto apenas se houver indícios de artista fantasma/IA (nomes genéricos, catálogo massivo em playlists de "chill", sem presença real).
- confidence: alta se você conhece a faixa; baixa se está inferindo pelas tags e pelo artista.

Se não conhecer a faixa, infira pelo artista, tags e ano, e reduza confidence. Responda para TODAS as faixas, usando o mesmo "ref" recebido.`;

export function describeLine(ref: string, c: TrackCard): string {
  const tags = [...(c.tags ?? []), ...(c.artistTags ?? [])]
    .slice(0, 8)
    .map((t) => t.name)
    .join(", ");
  const listeners = c.listeners ? `${Math.round(c.listeners / 1000)}k ouvintes` : "";
  return `${ref} | ${c.artists.join(", ")} — ${c.name} | ${c.releaseYear ?? "?"} | tags: ${tags || "-"} ${listeners ? `| ${listeners}` : ""}`;
}

function toDescriptors(d: z.infer<typeof DescriptorItem>): AiDescriptors {
  return {
    vocal_gender: d.vocal_gender,
    vocal_styles: d.vocal_styles,
    production: d.production,
    moods: d.moods.slice(0, 3),
    language: d.language,
    cultural_contexts: d.cultural_contexts.map((c) => ({ type: c.type, year: c.year ? Math.round(c.year) : null, confidence: clamp(c.confidence) })),
    scene: d.scene.slice(0, 60),
    use_contexts: [...new Set(d.use_contexts ?? [])].slice(0, 3),
    notable: d.notable?.trim().slice(0, 120) || null,
    free_tags: cleanFreeTags(d.free_tags ?? []),
    energy: clamp(d.energy),
    valence: clamp(d.valence),
    danceability: clamp(d.danceability),
    acousticness: clamp(d.acousticness),
    likely_ai_generated: clamp(d.likely_ai_generated),
    confidence: clamp(d.confidence),
  };
}

/** Até 6 marcas, sem repetir a mesma ideia ("saudade" e "letra sobre saudade" contam como uma). */
export function cleanFreeTags(tags: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of tags) {
    const label = cleanFreeTag(t);
    const key = freeTagKey(label);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(label);
  }
  return out.slice(0, 6);
}

// As marcas que a IA já usou: entram no pedido para ela repetir a mesma grafia. Assim o
// vocabulário livre converge sozinho ("pra faxina" não vira 5 jeitos diferentes de dizer).
let pool: { at: number; tags: string[] } | null = null;
// Com poucas marcas ainda (banco novo), a lista se renova a cada minuto; depois, a cada 15.
const poolTtl = (n: number) => (n < 40 ? 60_000 : 15 * 60_000);

/** Junta marcas recém-escritas à lista (para o próximo pedido já reaproveitar a grafia). */
function rememberFreeTags(tags: string[]) {
  if (!pool) return;
  const keys = new Set(pool.tags.map(freeTagKey));
  for (const t of tags) {
    const key = freeTagKey(t);
    if (key && !keys.has(key) && pool.tags.length < 160) {
      keys.add(key);
      pool.tags.push(t);
    }
  }
}

export async function knownFreeTags(limit = 120): Promise<string[]> {
  if (pool && Date.now() - pool.at < poolTtl(pool.tags.length)) return pool.tags;
  try {
    const { data, error } = await db()
      .from("track_features")
      .select("ai_descriptors")
      .not("ai_descriptors", "is", null)
      .order("updated_at", { ascending: false })
      .limit(1500);
    if (error) throw error;
    const count = new Map<string, { label: string; n: number }>();
    for (const row of (data ?? []) as { ai_descriptors: { free_tags?: string[] } | null }[]) {
      for (const t of row.ai_descriptors?.free_tags ?? []) {
        const key = freeTagKey(t);
        if (!key) continue;
        const cur = count.get(key) ?? { label: cleanFreeTag(t), n: 0 };
        cur.n++;
        count.set(key, cur);
      }
    }
    const tags = [...count.values()].sort((a, b) => b.n - a.n).slice(0, limit).map((c) => c.label);
    pool = { at: Date.now(), tags };
    return tags;
  } catch {
    return pool?.tags ?? [];
  }
}

const userPrompt = (cards: TrackCard[], known: string[] = []) =>
  [
    known.length ? `Marcas já em uso (reutilize a mesma grafia quando servir): ${known.join(", ")}` : "",
    `Descreva estas ${cards.length} faixas:\n\n${cards.map((c, i) => describeLine(`t${i + 1}`, c)).join("\n")}`,
  ]
    .filter(Boolean)
    .join("\n\n");

/** Faixas por chamada na descrição na hora: a resposta sai em pedaços pequenos e em paralelo. */
const SYNC_GROUP = 8;

/**
 * Descreve na hora (usado para candidatas e para o primeiro "uau"). O tempo de uma chamada cresce com
 * o tamanho da resposta, então em vez de 25 faixas numa chamada (~40 s) vão grupos iguais de até 8
 * em paralelo (~10–20 s). Mesmo prompt, mesmo conteúdo; o prompt fixo fica em cache.
 */
export async function describeTracks(cards: TrackCard[], userId: string | null): Promise<Map<string, AiDescriptors>> {
  const out = new Map<string, AiDescriptors>();
  if (!cards.length) return out;
  const n = Math.ceil(cards.length / SYNC_GROUP);
  const size = Math.ceil(cards.length / Math.max(1, n));
  const groups: TrackCard[][] = [];
  for (let i = 0; i < cards.length; i += size) groups.push(cards.slice(i, i + size));
  const known = await knownFreeTags();
  // No máximo 4 chamadas ao mesmo tempo (não estoura o limite de tokens por minuto da conta).
  // Um grupo que falhe não derruba os outros.
  let next = 0;
  let firstError: unknown = null;
  const worker = async () => {
    for (let g = next++; g < groups.length; g = next++) {
      const group = groups[g];
      try {
        const res = await structured({
          purpose: "descriptors",
          userId,
          system: DESCRIPTOR_SYSTEM,
          user: userPrompt(group, known),
          schema: DescriptorBatch,
          effort: "low",
          maxTokens: Math.min(12000, 1000 + 700 * group.length),
        });
        for (const d of res.tracks) {
          const idx = parseInt(d.ref.replace(/\D/g, ""), 10) - 1;
          const card = group[idx];
          if (!card) continue;
          const desc = toDescriptors(d);
          out.set(card.id, desc);
          rememberFreeTags(desc.free_tags ?? []);
        }
      } catch (e) {
        firstError ??= e;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, groups.length) }, worker));
  if (!out.size && firstError) throw firstError;
  return out;
}

/** Envia um lote para a Batch API (50% mais barato, demora até algumas horas). */
export async function submitDescriptorBatch(cards: TrackCard[]): Promise<{ batchId: string; trackIds: string[] }> {
  if (!(await aiAvailable())) throw new AiError("Teto mensal de gasto com IA atingido.");
  const groups: TrackCard[][] = [];
  for (let i = 0; i < cards.length; i += 25) groups.push(cards.slice(i, i + 25));
  const known = await knownFreeTags();
  const batch = await anthropic().messages.batches.create({
    requests: groups.map((group, gi) => ({
      custom_id: `g${gi}`,
      params: {
        model: model(),
        max_tokens: 12000,
        system: [{ type: "text", text: DESCRIPTOR_SYSTEM, cache_control: { type: "ephemeral" } }],
        messages: [{ role: "user", content: userPrompt(group, known) }],
        output_config: { effort: "low", format: zodOutputFormat(DescriptorBatch) },
      },
    })),
  });
  return { batchId: batch.id, trackIds: cards.map((c) => c.id) };
}

/** Lê o lote se já terminou. `trackIds` na mesma ordem enviada. */
export async function collectDescriptorBatch(batchId: string, trackIds: string[]): Promise<Map<string, AiDescriptors> | null> {
  const b = await anthropic().messages.batches.retrieve(batchId);
  if (b.processing_status !== "ended") return null;
  const out = new Map<string, AiDescriptors>();
  for await (const r of await anthropic().messages.batches.results(batchId)) {
    if (r.result.type !== "succeeded") continue;
    const gi = parseInt(r.custom_id.slice(1), 10);
    const msg = r.result.message;
    await logUsage("descriptors_batch", null, msg.model, msg.usage, true);
    const text = msg.content.find((c) => c.type === "text");
    if (!text || text.type !== "text") continue;
    let parsed: z.infer<typeof DescriptorBatch>;
    try {
      parsed = DescriptorBatch.parse(JSON.parse(text.text));
    } catch {
      continue;
    }
    for (const d of parsed.tracks) {
      const idx = parseInt(d.ref.replace(/\D/g, ""), 10) - 1;
      const id = trackIds[gi * 25 + idx];
      if (!id) continue;
      const desc = toDescriptors(d);
      out.set(id, desc);
      rememberFreeTags(desc.free_tags ?? []);
    }
  }
  return out;
}
