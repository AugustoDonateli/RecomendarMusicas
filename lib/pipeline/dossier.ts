// Atualiza o dossiê do gosto (a IA como "cientista do seu gosto").

import { writeDossier, type Dossier } from "@/lib/ai/dossier";
import { aiAvailable } from "@/lib/ai/budget";
import { db, must } from "@/lib/db/supabase";
import { getCards, getVectors } from "@/lib/db/catalog";
import { FEATURE_LABELS, SEGMENT_OFFSET, isHiddenFeature } from "@/lib/features/trackVector";
import { freeTagWeights } from "@/lib/features/freeTags";
import { weightsByImpact } from "@/lib/model/bayesLogistic";
import { computeDna, dnaToText } from "@/lib/pipeline/dna";
import { ensureModel, getEvents, getLibrary, loadModel, saveClusterNames } from "@/lib/pipeline/learning";
import { SIGNAL_LABELS, isSignalType } from "@/lib/pipeline/signals";

export type StoredDossier = { content: Dossier; createdAt: string; eventsCount: number };

export async function getLatestDossier(userId: string): Promise<StoredDossier | null> {
  const row = must(await db().from("dossiers").select("content, created_at, events_count").eq("user_id", userId).order("created_at", { ascending: false }).limit(1).maybeSingle(), "ler dossiê") as {
    content: Dossier;
    created_at: string;
    events_count: number;
  } | null;
  return row ? { content: row.content, createdAt: row.created_at, eventsCount: row.events_count } : null;
}

async function eventCount(userId: string): Promise<number> {
  const { count } = await db().from("events").select("id", { count: "exact", head: true }).eq("user_id", userId).neq("value", 0);
  return count ?? 0;
}

/** Resultado dos testes de hipótese: quantas recomendações testaram cada uma e como foram. */
export async function hypothesisResults(userId: string): Promise<{ id: string; tested: number; positive: number; negative: number }[]> {
  const rows = must(
    await db().from("recommendations").select("hypothesis_id, outcome").eq("user_id", userId).not("hypothesis_id", "is", null).gte("created_at", new Date(Date.now() - 120 * 86400000).toISOString()),
    "ler testes",
  ) as { hypothesis_id: string; outcome: number }[];
  const m = new Map<string, { id: string; tested: number; positive: number; negative: number }>();
  for (const r of rows) {
    const e = m.get(r.hypothesis_id) ?? { id: r.hypothesis_id, tested: 0, positive: 0, negative: 0 };
    e.tested++;
    if (r.outcome >= 0.3) e.positive++;
    if (r.outcome <= -0.3) e.negative++;
    m.set(r.hypothesis_id, e);
  }
  return [...m.values()];
}

export async function refreshDossier(userId: string): Promise<StoredDossier | null> {
  if (!(await aiAvailable())) return null;
  const library = (await getLibrary(userId)).sort((a, b) => b.affinity - a.affinity).slice(0, 800);
  const cards = await getCards(library.map((l) => l.trackId));
  const items = library.filter((l) => cards.has(l.trackId)).map((l) => ({ card: cards.get(l.trackId)!.card, weight: l.affinity }));
  if (items.length < 5) return null;
  const dna = computeDna(items);
  const model = await ensureModel(userId);

  const clustersText = model.clusters
    .map((c) => {
      const examples = c.memberIds
        .slice(0, 8)
        .map((id) => cards.get(id)?.card)
        .filter(Boolean)
        .map((card) => `${card!.artists[0]} – ${card!.name}`);
      return `- id=${c.id} (${c.size} faixas, peso ${c.weight.toFixed(1)}; traços: ${c.label}). Exemplos: ${examples.join("; ")}`;
    })
    .join("\n");

  const vecs = await getVectors(library.map((l) => l.trackId));
  const weighted = library.filter((l) => vecs.has(l.trackId)).map((l) => ({ x: vecs.get(l.trackId)!, w: l.affinity }));
  const w = weightsByImpact(model.posterior, FEATURE_LABELS, weighted, 12, isHiddenFeature);
  const tw = freeTagWeights(items, model.posterior.mean, SEGMENT_OFFSET.free, 10);
  const fmt = (ds: { label: string; weight: number }[]) => ds.map((d) => `${d.label} (${d.weight.toFixed(2)})`).join(", ");
  const weightsText = [
    `Puxa pra cima: ${fmt(w.positive)}`,
    `Puxa pra baixo: ${fmt(w.negative)}`,
    tw.positive.length ? `Marcas livres que puxam pra cima: ${fmt(tw.positive)}` : "",
    tw.negative.length ? `Marcas livres que puxam pra baixo: ${fmt(tw.negative)}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const events = (await getEvents(userId, 120)).filter((e) => e.track_id && e.value !== 0).slice(-250);
  const evCards = await getCards([...new Set(events.map((e) => e.track_id!))]);
  const describe = (id: string) => {
    const c = evCards.get(id)?.card;
    if (!c) return id;
    const ai = c.ai ? ` [${[c.ai.vocal_gender, c.ai.production, ...(c.ai.moods ?? []), c.ai.scene, ...(c.ai.free_tags ?? [])].filter(Boolean).join(", ")}]` : "";
    return `${c.artists[0]} – ${c.name}${c.releaseYear ? ` (${c.releaseYear})` : ""}${ai}`;
  };
  const pos = events.filter((e) => e.value > 0).slice(-60);
  const neg = events.filter((e) => e.value < 0).slice(-60);
  const label = (t: string) => (isSignalType(t) ? SIGNAL_LABELS[t] : t);
  const feedbackText = [
    pos.length ? `Positivos:\n${pos.map((e) => `+ ${describe(e.track_id!)} — ${label(e.type)}`).join("\n")}` : "",
    neg.length ? `Negativos:\n${neg.map((e) => `- ${describe(e.track_id!)} — ${label(e.type)}`).join("\n")}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  const results = await hypothesisResults(userId);
  const hypothesisResultsText = results.map((r) => `${r.id}: testada em ${r.tested} faixas — ${r.positive} aprovadas, ${r.negative} rejeitadas`).join("\n");

  const previous = await getLatestDossier(userId);
  const content = await writeDossier({ userId, dnaText: dnaToText(dna), clustersText, weightsText, feedbackText, hypothesisResultsText, previous: previous?.content ?? null });
  const eventsCount = await eventCount(userId);
  must(await db().from("dossiers").insert({ user_id: userId, content, events_count: eventsCount }), "salvar dossiê");
  await saveClusterNames(userId, new Map(content.clusters.map((c) => [c.id, c.name])));
  return { content, createdAt: new Date().toISOString(), eventsCount };
}

/** A cada ~25 sinais novos, o dossiê é reescrito (no fundo, sem o usuário esperar). */
export async function maybeRefreshDossier(userId: string, every = 25): Promise<boolean> {
  if (!(await aiAvailable())) return false;
  // Sem modelo ainda (análise rodando): o dossiê nasce junto com o primeiro modelo. Montar aqui
  // anteciparia o modelo com metade da análise feita (e pularia a primeira lista automática).
  if (!(await loadModel(userId))) return false;
  const last = await getLatestDossier(userId);
  const count = await eventCount(userId);
  if (last && count - last.eventsCount < every) return false;
  if (last && Date.now() - new Date(last.createdAt).getTime() < 10 * 60 * 1000) return false;
  await refreshDossier(userId);
  return true;
}
