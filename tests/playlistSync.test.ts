import { describe, expect, it } from "vitest";
import { combineAffinity } from "@/lib/spotify/import";
import { mergePlaylistSources, playlistChanged } from "@/lib/spotify/playlists";
import type { SpotifyPlaylist } from "@/lib/spotify/import";

const pl = (over: Partial<SpotifyPlaylist> = {}): SpotifyPlaylist => ({ id: "p1", name: "Treino", collaborative: false, owner: { id: "eu" }, snapshot_id: "s2", items: { total: 12 }, ...over });

describe("playlistChanged", () => {
  it("nova playlist (nunca lida) conta como mudada", () => {
    expect(playlistChanged(pl(), undefined)).toBe(true);
  });
  it("usa o snapshot_id quando o Spotify manda", () => {
    expect(playlistChanged(pl(), { playlist_id: "p1", snapshot_id: "s2", track_count: 3 })).toBe(false);
    expect(playlistChanged(pl(), { playlist_id: "p1", snapshot_id: "s1", track_count: 12 })).toBe(true);
    // Linha antiga, de antes de guardar o snapshot: lê de novo uma vez.
    expect(playlistChanged(pl(), { playlist_id: "p1", snapshot_id: null, track_count: 12 })).toBe(true);
  });
  it("banco sem a migração (linha sem snapshot_id): compara o total de faixas", () => {
    expect(playlistChanged(pl(), { playlist_id: "p1", track_count: 12 })).toBe(false);
    expect(playlistChanged(pl(), { playlist_id: "p1", track_count: 13 })).toBe(true);
  });
  it("sem snapshot, compara o total de faixas", () => {
    expect(playlistChanged(pl({ snapshot_id: undefined }), { playlist_id: "p1", snapshot_id: null, track_count: 12 })).toBe(false);
    expect(playlistChanged(pl({ snapshot_id: undefined }), { playlist_id: "p1", snapshot_id: null, track_count: 11 })).toBe(true);
  });
});

describe("mergePlaylistSources", () => {
  it("faixa nova entra com o peso de playlist, igual à importação", () => {
    const out = mergePlaylistSources(new Map(), new Map([["playlist:p1", new Set(["t1"])]]), ["t1"]);
    expect(out).toEqual([{ trackId: "t1", sources: ["playlist:p1"], affinity: combineAffinity([{ source: "playlist:p1", weight: 0.4 }]), isNew: true }]);
  });

  it("somar a playlist numa faixa que já estava na biblioteca segue a conta da importação (noisy-or)", () => {
    const saved = combineAffinity([{ source: "saved", weight: 0.5 }]);
    const both = combineAffinity([
      { source: "saved", weight: 0.5 },
      { source: "playlist:p1", weight: 0.4 },
    ]);
    const [row] = mergePlaylistSources(new Map([["t1", { sources: ["saved"], affinity: saved }]]), new Map([["playlist:p1", new Set(["t1"])]]), ["t1"]);
    expect(row.sources).toEqual(["saved", "playlist:p1"]);
    expect(row.affinity).toBeCloseTo(both, 3);
    expect(row.isNew).toBe(false);
  });

  it("tirar da playlist desfaz exatamente o que pôr fez; quem já estava certo não muda", () => {
    const saved = combineAffinity([{ source: "saved", weight: 0.5 }]);
    const both = combineAffinity([
      { source: "saved", weight: 0.5 },
      { source: "playlist:p1", weight: 0.4 },
    ]);
    const current = new Map([
      ["t1", { sources: ["saved", "playlist:p1"], affinity: both }], // saiu da playlist
      ["t2", { sources: ["playlist:p1"], affinity: 0.4 }], // continua
      ["t3", { sources: ["playlist:p1"], affinity: 0.4 }], // saiu e não tem outra fonte
    ]);
    const out = mergePlaylistSources(current, new Map([["playlist:p1", new Set(["t2"])]]), ["t1", "t2", "t3"]);
    expect(out.map((o) => o.trackId)).toEqual(["t1", "t3"]);
    expect(out[0].sources).toEqual(["saved"]);
    expect(out[0].affinity).toBeCloseTo(saved, 3);
    expect(out[1]).toMatchObject({ sources: [], affinity: 0 });
  });

  it("rodar duas vezes seguidas não soma de novo", () => {
    const wanted = new Map([["playlist:p1", new Set(["t1"])]]);
    const [first] = mergePlaylistSources(new Map(), wanted, ["t1"]);
    const again = mergePlaylistSources(new Map([["t1", { sources: first.sources, affinity: first.affinity }]]), wanted, ["t1"]);
    expect(again).toEqual([]);
  });
});

describe("missingColumn (banco sem a migração nova)", async () => {
  const { missingColumn } = await import("@/lib/db/supabase");
  it("reconhece os erros do Postgres e do PostgREST", () => {
    expect(missingColumn({ code: "42703", message: "column app_users.playlists_synced_at does not exist" })).toBe(true);
    expect(missingColumn({ code: "PGRST204", message: "Could not find the 'snapshot_id' column of 'user_playlists' in the schema cache" })).toBe(true);
    expect(missingColumn({ message: "Could not find the 'snapshot_id' column of 'user_playlists' in the schema cache" })).toBe(true);
  });
  it("não confunde com outros erros", () => {
    expect(missingColumn(null)).toBe(false);
    expect(missingColumn({ code: "23505", message: "duplicate key value violates unique constraint" })).toBe(false);
    expect(missingColumn({ code: "42P01", message: 'relation "user_playlists" does not exist' })).toBe(false);
  });
});
