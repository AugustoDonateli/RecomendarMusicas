import { after, type NextRequest } from "next/server";
import { z } from "zod";
import { HttpError, readJson, requireUser, route } from "@/lib/api";
import { effectiveScalars, SCALAR_INFO, setScalar } from "@/lib/model/settings";
import { getSettings, rebuildModel, saveSettings } from "@/lib/pipeline/learning";
import { SCALAR_KEYS, type ScalarKey } from "@/lib/types";

const Patch = z.object({
  // partialRecord: no Zod 4, z.record com enum exige TODAS as chaves (a tela manda uma de cada vez).
  scalars: z.partialRecord(z.enum(SCALAR_KEYS), z.object({ value: z.number().min(0).max(1).optional(), mode: z.enum(["auto", "manual", "locked"]).optional() })).optional(),
  excludedArtists: z.array(z.string().max(100)).max(200).optional(),
  excludedTags: z.array(z.string().max(60)).max(100).optional(),
  languages: z.array(z.string().max(20)).max(10).optional(),
  aiFilter: z.boolean().optional(),
  maxPerArtist: z.number().int().min(1).max(5).optional(),
  sources: z
    .object({
      top_short: z.boolean(),
      top_medium: z.boolean(),
      top_long: z.boolean(),
      saved: z.boolean(),
      recent: z.boolean(),
      playlists: z.boolean(),
      history: z.boolean(),
      excludedPlaylists: z.array(z.string()),
    })
    .partial()
    .optional(),
});

export const GET = route(async (req: NextRequest) => {
  const uid = requireUser(req);
  const settings = await getSettings(uid);
  return { settings, effective: effectiveScalars(settings), info: SCALAR_INFO };
});

export const PUT = route(async (req: NextRequest) => {
  const uid = requireUser(req);
  const parsed = Patch.safeParse(await readJson(req));
  if (!parsed.success) throw new HttpError(400, "Configuração inválida.");
  const p = parsed.data;
  let s = await getSettings(uid);
  for (const [k, v] of Object.entries(p.scalars ?? {})) s = setScalar(s, k as ScalarKey, v);
  if (p.excludedArtists) s.excludedArtists = [...new Set(p.excludedArtists.map((a) => a.trim()).filter(Boolean))];
  if (p.excludedTags) s.excludedTags = [...new Set(p.excludedTags.map((a) => a.trim()).filter(Boolean))];
  if (p.languages) s.languages = p.languages;
  if (p.aiFilter != null) s.aiFilter = p.aiFilter;
  if (p.maxPerArtist) s.maxPerArtist = p.maxPerArtist;
  if (p.sources) s.sources = { ...s.sources, ...p.sources };
  await saveSettings(uid, s);
  // Mudou quais fontes contam? O modelo é refeito no fundo.
  if (p.sources) after(() => rebuildModel(uid).catch((e) => console.error("modelo", e)));
  return { settings: s, effective: effectiveScalars(s), info: SCALAR_INFO };
});
