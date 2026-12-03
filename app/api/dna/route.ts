import type { NextRequest } from "next/server";
import { requireUser, route } from "@/lib/api";
import { getCards } from "@/lib/db/catalog";
import { FEATURE_LABELS, FEATURE_SEGMENT } from "@/lib/features/trackVector";
import { topWeights } from "@/lib/model/bayesLogistic";
import { effectiveScalars, SCALAR_INFO } from "@/lib/model/settings";
import { computeDna } from "@/lib/pipeline/dna";
import { getLatestDossier, hypothesisResults, refreshDossier } from "@/lib/pipeline/dossier";
import { getLibrary, getSettings, loadModel } from "@/lib/pipeline/learning";

export const maxDuration = 300;

export const GET = route(async (req: NextRequest) => {
  const uid = requireUser(req);
  const library = (await getLibrary(uid)).sort((a, b) => b.affinity - a.affinity).slice(0, 800);
  const cards = await getCards(library.map((l) => l.trackId));
  const items = library.filter((l) => cards.has(l.trackId)).map((l) => ({ card: cards.get(l.trackId)!.card, weight: l.affinity }));
  const [model, dossier, settings, tests] = await Promise.all([loadModel(uid), getLatestDossier(uid), getSettings(uid), hypothesisResults(uid)]);
  const weights = model ? topWeights(model.posterior, FEATURE_LABELS, 10, (i) => FEATURE_SEGMENT[i] === "bias") : null;
  const effective = effectiveScalars(settings);
  return {
    dna: computeDna(items),
    clusters: (model?.clusters ?? []).map((c) => ({
      id: c.id,
      name: c.name ?? c.label,
      label: c.label,
      size: c.size,
      share: c.weight,
      examples: c.memberIds.slice(0, 6).map((id) => {
        const t = cards.get(id)?.track;
        return t ? { id, name: t.name, artist: t.artist_names[0], image: t.album_image_url } : null;
      }).filter(Boolean),
    })),
    weights: weights && {
      positive: weights.positive.map((w) => ({ label: w.label, weight: w.weight })),
      negative: weights.negative.map((w) => ({ label: w.label, weight: w.weight })),
    },
    learned: Object.fromEntries(Object.entries(SCALAR_INFO).map(([k, info]) => [k, { ...info, value: effective[k as keyof typeof effective], mode: settings.scalars[k as keyof typeof effective].mode }])),
    dossier: dossier && { ...dossier.content, createdAt: dossier.createdAt },
    tests,
    modelUpdates: model?.nUpdates ?? 0,
  };
});

/** Pede um dossiê novo à IA agora. */
export const POST = route(async (req: NextRequest) => {
  const uid = requireUser(req);
  const d = await refreshDossier(uid);
  if (!d) return Response.json({ error: "Sem chave da Anthropic configurada ou biblioteca ainda pequena." }, { status: 400 });
  return { dossier: { ...d.content, createdAt: d.createdAt } };
});
