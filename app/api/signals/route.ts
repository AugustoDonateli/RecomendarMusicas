import type { NextRequest } from "next/server";
import { requireUser, route } from "@/lib/api";
import { checkSpotifySignals } from "@/lib/spotify/signals";

/** Confere o que você fez no Spotify com as recomendações (ouviu, curtiu, tirou da playlist). */
export const POST = route(async (req: NextRequest) => {
  const uid = requireUser(req);
  return checkSpotifySignals(uid, { force: req.nextUrl.searchParams.get("force") === "1" });
});
