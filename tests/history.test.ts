import { describe, expect, it } from "vitest";
import { aggregateHistory, historyWeight, isHistoryFile, isHistoryReject } from "@/lib/history/parse";

const row = (id: string, ms: number, ts: string, extra: Record<string, unknown> = {}) => ({
  ts,
  ms_played: ms,
  spotify_track_uri: `spotify:track:${id}`,
  master_metadata_track_name: "Música " + id.slice(0, 3),
  master_metadata_album_artist_name: "Artista",
  master_metadata_album_album_name: "Disco",
  ...extra,
});
const A = "4uLU6hMCjMI75M1A2tKUQC";
const B = "7GhIk7Il098yCjg4BQjzvb";

describe("histórico completo", () => {
  it("junta reproduções por música e separa pulos", () => {
    const s = aggregateHistory([
      row(A, 200_000, "2024-01-01T10:00:00Z"),
      row(A, 5_000, "2024-02-01T10:00:00Z"),
      row(A, 180_000, "2025-03-01T10:00:00Z"),
      row(B, 3_000, "2023-05-01T10:00:00Z"),
      { ts: "2024-01-01T10:00:00Z", ms_played: 900000, spotify_episode_uri: "spotify:episode:x", episode_name: "podcast" },
    ]);
    expect(s.plays).toBe(4);
    expect(s.ignored).toBe(1);
    const a = s.items.find((i) => i.id === A)!;
    expect(a.streams).toBe(2);
    expect(a.skips).toBe(1);
    expect(a.first).toBe("2024-01-01T10:00:00Z");
    expect(a.last).toBe("2025-03-01T10:00:00Z");
    expect(s.from).toBe("2023-05-01T10:00:00Z");
    expect(s.to).toBe("2025-03-01T10:00:00Z");
  });

  it("ouvir muito e recente pesa mais; toda música ouvida fica marcada como conhecida", () => {
    const now = Date.parse("2026-12-01T00:00:00Z");
    const muito = historyWeight({ streams: 40, skips: 0, last: "2026-11-20T00:00:00Z" }, now);
    const antigo = historyWeight({ streams: 40, skips: 0, last: "2016-11-20T00:00:00Z" }, now);
    const umaVez = historyWeight({ streams: 1, skips: 0, last: "2026-11-20T00:00:00Z" }, now);
    const pulada = historyWeight({ streams: 3, skips: 12, last: "2026-11-20T00:00:00Z" }, now);
    expect(muito).toBeGreaterThan(0.8);
    expect(antigo).toBeLessThan(muito);
    expect(umaVez).toBeGreaterThanOrEqual(0.06);
    expect(umaVez).toBeLessThan(0.15);
    expect(pulada).toBeLessThan(historyWeight({ streams: 3, skips: 0, last: "2026-11-20T00:00:00Z" }, now));
    expect(historyWeight({ streams: 0, skips: 5, last: "2026-11-20T00:00:00Z" }, now)).toBe(0);
    expect(isHistoryReject({ streams: 0, skips: 3 })).toBe(true);
    expect(isHistoryReject({ streams: 1, skips: 3 })).toBe(false);
  });

  it("reconhece os arquivos de música do zip", () => {
    expect(isHistoryFile("Spotify Extended Streaming History/Streaming_History_Audio_2019-2021_0.json")).toBe(true);
    expect(isHistoryFile("Spotify Extended Streaming History/Streaming_History_Video_2020-2024.json")).toBe(false);
    expect(isHistoryFile("MyData/endsong_3.json")).toBe(true);
  });
});
