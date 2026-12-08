import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanTitle, lookupVariants, matchRecordings, mergeTags, LISTENER_SCALE } from "@/lib/enrich/listenbrainz";
import { tracksCommunity, communitySource } from "@/lib/enrich/community";
import { nicheScore } from "@/lib/features/trackVector";

describe("nome da música para a busca", () => {
  it("tira versão e participação", () => {
    expect(cleanTitle("Here Comes The Sun - Remastered 2009")).toBe("Here Comes The Sun");
    expect(cleanTitle("This Is What You Came For (feat. Rihanna)")).toBe("This Is What You Came For");
    expect(cleanTitle("Os Anjos Cantam - Ao Vivo")).toBe("Os Anjos Cantam");
    expect(cleanTitle("Envolver (Ao Vivo)")).toBe("Envolver");
    expect(cleanTitle("Coisa Linda [with Fulano]")).toBe("Coisa Linda");
    expect(cleanTitle("Weird Fishes/Arpeggi")).toBe("Weird Fishes/Arpeggi");
  });

  it("pergunta dos jeitos que o MusicBrainz credita participações", () => {
    const v = lookupVariants(["Calvin Harris", "Rihanna"], "This Is What You Came For (feat. Rihanna)");
    expect(v[0]).toEqual({ artist_credit_name: "Calvin Harris", recording_name: "This Is What You Came For" });
    expect(v.map((q) => q.artist_credit_name)).toContain("Calvin Harris feat. Rihanna");
    expect(v.length).toBeLessThanOrEqual(6);
    expect(lookupVariants([], "x")).toEqual([]);
  });
});

describe("tags", () => {
  it("junta música e álbum na escala do Last.fm e ignora anotações pessoais", () => {
    const tags = mergeTags([
      { tags: [{ tag: "MPB", count: 4 }, { tag: "ph_4_stars", count: 9 }, { tag: "remark/catchy", count: 9 }], weight: 1 },
      { tags: [{ tag: "samba", count: 2 }, { tag: "mpb", count: 2 }], weight: 0.7 },
    ]);
    expect(tags[0]).toEqual({ name: "mpb", count: 100 });
    expect(tags.find((t) => t.name === "samba")?.count).toBe(Math.round((1.4 / 5.4) * 100));
    expect(tags.some((t) => t.name.includes("_") || t.name.startsWith("remark/"))).toBe(false);
  });
});

describe("popularidade", () => {
  it("com ouvintes e Deezer, o Deezer pesa mais", () => {
    const onlyListeners = nicheScore({ listeners: 10_000 } as never)!;
    const onlyDeezer = nicheScore({ deezerRank: 700_000 } as never)!;
    const both = nicheScore({ listeners: 10_000, deezerRank: 700_000 } as never)!;
    expect(onlyListeners).toBeCloseTo(0.75);
    expect(onlyDeezer).toBeCloseTo(0.3);
    expect(both).toBeCloseTo(0.4 * 0.75 + 0.6 * 0.3);
    expect(nicheScore({} as never)).toBeNull();
  });
});

// ── Com a rede simulada ─────────────────────────────────────────────

type Handler = (url: string, body: unknown) => unknown;

function mockFetch(handler: Handler) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      const data = handler(String(url), body);
      return new Response(data === undefined ? "not found" : JSON.stringify(data), { status: data === undefined ? 404 : 200 });
    }),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("ListenBrainz com a rede simulada", () => {
  it("fica com a melhor forma de perguntar que achou a faixa", async () => {
    mockFetch((url, body) => {
      if (!url.includes("acr-lookup")) return undefined;
      const qs = body as { artist_credit_name: string; recording_name: string }[];
      // Só a forma "feat." existe no MusicBrainz para a 1ª faixa; a 2ª não existe.
      return qs.flatMap((q, index) =>
        q.artist_credit_name === "Calvin Harris feat. Rihanna" && q.recording_name === "This Is What You Came For"
          ? [{ index, recording_mbid: "rec-1", artist_mbids: ["art-1", "art-2"], artist_credit_name: q.artist_credit_name, recording_name: q.recording_name }]
          : [],
      );
    });
    const m = await matchRecordings([
      { artists: ["Calvin Harris", "Rihanna"], title: "This Is What You Came For (feat. Rihanna)" },
      { artists: ["Ninguém"], title: "Não Existe" },
    ]);
    expect(m[0]).toMatchObject({ mbid: "rec-1", artistMbids: ["art-1", "art-2"] });
    expect(m[1]).toBeNull();
  });

  it("sem chave do Last.fm, as faixas vêm do ListenBrainz com o artista junto", async () => {
    vi.stubEnv("LASTFM_API_KEY", "");
    expect(communitySource()).toBe("ListenBrainz");
    mockFetch((url, body) => {
      if (url.includes("acr-lookup")) {
        const qs = body as { artist_credit_name: string; recording_name: string }[];
        return qs.flatMap((q, index) => (q.artist_credit_name === "Djavan" ? [{ index, recording_mbid: "rec-oceano", artist_mbids: ["art-djavan"] }] : []));
      }
      if (url.includes("/metadata/recording/"))
        return {
          "rec-oceano": {
            recording: { name: "Oceano" },
            artist: { name: "Djavan", artists: [{ artist_mbid: "art-djavan" }] },
            tag: { recording: [{ tag: "mpb", count: 3 }], release_group: [{ tag: "brazilian", count: 2 }], artist: [{ tag: "samba", count: 5, artist_mbid: "art-djavan" }, { tag: "outro", count: 9, artist_mbid: "art-outro" }] },
          },
        };
      if (url.endsWith("/popularity/recording")) return [{ recording_mbid: "rec-oceano", total_user_count: 1000, total_listen_count: 5000 }];
      if (url.endsWith("/popularity/artist")) return [{ artist_mbid: "art-djavan", total_user_count: 20000, total_listen_count: 900000 }];
      return undefined;
    });
    const { results, errors } = await tracksCommunity([
      { id: "a", artists: ["Djavan"], title: "Oceano" },
      { id: "b", artists: ["Ninguém"], title: "Nada" },
    ]);
    expect(errors.size).toBe(0);
    const a = results.get("a")!;
    expect(a.tags.map((t) => t.name)).toEqual(["mpb", "brazilian"]);
    expect(a.listeners).toBe(1000 * LISTENER_SCALE);
    expect(a.playcount).toBe(5000 * LISTENER_SCALE);
    expect(a.artist).toEqual({ name: "Djavan", tags: [{ name: "samba", count: 100 }], listeners: 20000 * LISTENER_SCALE });
    expect(results.get("b")).toBeNull();
  });

  it("serviço fora do ar vira erro passageiro do lote inteiro (tenta de novo depois)", async () => {
    vi.stubEnv("LASTFM_API_KEY", "");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("busy", { status: 503 })));
    const { results, errors } = await tracksCommunity([{ id: "a", artists: ["Djavan"], title: "Oceano" }]);
    expect(results.size).toBe(0);
    expect(String(errors.get("a"))).toMatch(/temporário/);
  });
});
