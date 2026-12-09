import type { NextRequest } from "next/server";
import { requireUser, route } from "@/lib/api";
import { getCards } from "@/lib/db/catalog";
import { computeDna, type Share } from "@/lib/pipeline/dna";
import { getLibrary } from "@/lib/pipeline/learning";

export type Insight = { id: string; kicker: string; value: string; sub: string };

/**
 * Descobertas ao vivo: enquanto a análise roda, o que já dá pra dizer sobre o seu gosto.
 * Cada fato aparece quando os dados dele chegam (gênero e década logo; clima e idioma quando a IA
 * descreve as músicas), então a sala de espera vai ganhando cartas novas sozinha.
 */
export const GET = route(async (req: NextRequest) => {
  const uid = requireUser(req);
  const library = (await getLibrary(uid)).sort((a, b) => b.affinity - a.affinity).slice(0, 800);
  const cards = await getCards(library.map((l) => l.trackId));
  const items = library.filter((l) => cards.has(l.trackId)).map((l) => ({ card: cards.get(l.trackId)!.card, weight: l.affinity }));
  const d = computeDna(items);
  const facts: Insight[] = [];
  const top = (l: Share[], n = 3) => l.slice(0, n).map((s) => s.label);
  const ok = (l: Share[]) => l.length > 0 && l[0].pct > 0;
  const pc = (v: number) => Math.round(v);

  if (ok(d.topTags)) facts.push({ id: "genre", kicker: "Seu som nº 1", value: d.topTags[0].label, sub: top(d.topTags).length > 1 ? `depois vêm ${top(d.topTags).slice(1).join(" e ")}` : `${pc(d.topTags[0].pct)}% do que você ouve` });
  if (ok(d.decades)) {
    const best = [...d.decades].sort((a, b) => b.pct - a.pct)[0];
    const year = parseInt(best.label, 10);
    facts.push({ id: "decade", kicker: "Sua década", value: `anos ${year >= 2000 ? year : year % 100}`, sub: `${pc(best.pct)}% da sua biblioteca` });
  }
  if (ok(d.topArtists)) facts.push({ id: "artist", kicker: "Quem mais aparece", value: d.topArtists[0].label, sub: d.topArtists[1] ? `seguido de ${d.topArtists[1].label}` : "o artista mais presente" });
  if (d.niche.avg !== null) {
    const pct = Math.round(d.niche.avg * 100);
    facts.push({ id: "niche", kicker: "Nicho ou popular?", value: pct >= 60 ? "Garimpeiro nato" : pct >= 40 ? "Meio a meio" : "Ouvido de rádio", sub: `${pct}% nicho, ${100 - pct}% popular` });
  }
  if (d.audio.energy !== null) {
    const e = Math.round(d.audio.energy * 100);
    facts.push({ id: "energy", kicker: "Energia média", value: e >= 66 ? "Lá em cima" : e >= 40 ? "Equilibrada" : "Calminha", sub: `${e}/100${d.bpmMedian ? ` · ${Math.round(d.bpmMedian)} BPM no meio` : ""}` });
  }
  if (ok(d.moods)) facts.push({ id: "mood", kicker: "Clima que domina", value: d.moods[0].label, sub: d.moods[1] ? `e um tanto de ${d.moods[1].label}` : `${pc(d.moods[0].pct)}% das músicas` });
  if (ok(d.languages)) facts.push({ id: "lang", kicker: "Idioma", value: d.languages[0].label, sub: d.languages[1] ? `${pc(d.languages[0].pct)}% · depois ${d.languages[1].label}` : `${pc(d.languages[0].pct)}% das músicas` });
  if (ok(d.vocals)) facts.push({ id: "vocal", kicker: "Vocal", value: d.vocals[0].label, sub: `${pc(d.vocals[0].pct)}% das músicas` });
  if (ok(d.cultures)) {
    const c = d.cultures[0];
    const years = c.years.length ? ` (${Math.min(...c.years)}${c.years.length > 1 ? `–${Math.max(...c.years)}` : ""})` : "";
    facts.push({ id: "culture", kicker: "Momento cultural", value: c.label, sub: `${pc(c.pct)}% das músicas${years}` });
  }
  return { total: d.tracks, analyzed: d.enriched, facts };
});
