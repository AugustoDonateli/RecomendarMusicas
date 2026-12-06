// Teste AO VIVO das fontes abertas que não precisam de chave (Deezer, MusicBrainz, ReccoBeats).
// Fica desligado no `npm test` normal (depende da internet). Para rodar:
//   LIVE=1 npx vitest run tests/live.test.ts
// Serve para descobrir rápido se alguma API mudou o formato das respostas.

import { describe, expect, it } from "vitest";

// "Bohemian Rhapsody" (Queen), remaster de 2011: ISRC e ID público do Spotify.
const ISRC = "GBUM71029604";
const SPOTIFY_ID = "4u7EnebtmKWzUH433cf5Qv";

describe.skipIf(!process.env.LIVE)("fontes abertas, ao vivo", () => {
  it("Deezer: faixa pelo ISRC (BPM, rank, data, artista)", async () => {
    const { trackByIsrc } = await import("@/lib/enrich/deezer");
    const t = await trackByIsrc(ISRC);
    expect(t).not.toBeNull();
    expect(t!.artistId).toBeGreaterThan(0);
    expect(t!.rank).toBeGreaterThan(0);
    expect(t!.releaseDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  }, 20000);

  it("Deezer: busca de artista, relacionados e top", async () => {
    const { searchArtistId, relatedArtists, artistTop } = await import("@/lib/enrich/deezer");
    const id = await searchArtistId("Radiohead");
    expect(id).toBeGreaterThan(0);
    const related = await relatedArtists(id!, 5);
    expect(related.length).toBeGreaterThan(0);
    const top = await artistTop(id!, 3);
    expect(top.length).toBeGreaterThan(0);
    expect(top[0].title.length).toBeGreaterThan(0);
  }, 20000);

  it("MusicBrainz: ano do primeiro lançamento pelo ISRC (remaster de 2011 → 1975)", async () => {
    const { firstReleaseYear } = await import("@/lib/enrich/musicbrainz");
    const year = await firstReleaseYear(ISRC);
    expect(year).toBe(1975);
  }, 20000);

  it("ReccoBeats: audio features pelo ID do Spotify", async () => {
    const { audioFeatures } = await import("@/lib/enrich/reccobeats");
    const map = await audioFeatures([SPOTIFY_ID]);
    const f = map.get(SPOTIFY_ID);
    expect(f).toBeDefined();
    for (const k of ["energy", "valence", "danceability", "acousticness"] as const) {
      expect(f![k]).toBeGreaterThanOrEqual(0);
      expect(f![k]).toBeLessThanOrEqual(1);
    }
    expect(f!.tempo).toBeGreaterThan(40);
  }, 20000);
});
