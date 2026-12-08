import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

// O banco é simulado: o teste é sobre o caminho do login, não sobre o Supabase.
vi.mock("@/lib/db/supabase", () => {
  const chain = (data: unknown) => ({ select: () => ({ single: async () => ({ data, error: null }) }), then: (ok: (v: unknown) => void) => ok({ data: null, error: null }) });
  return {
    db: () => ({ from: (t: string) => ({ upsert: () => chain(t === "app_users" ? { id: "u1", imported_at: null } : null) }) }),
    must: <T,>(res: { data: T; error: { message: string } | null }, what: string) => {
      if (res.error) throw new Error(`${what}: ${res.error.message}`);
      return res.data;
    },
  };
});

const { packState, openState, LOGIN_TTL_MS } = await import("@/lib/spotify/loginState");
const { GET: login } = await import("@/app/api/auth/login/route");
const { GET: callback } = await import("@/app/api/auth/callback/route");
const { seal } = await import("@/lib/session");

const APP = "https://garimpo.test";

beforeEach(() => {
  vi.stubEnv("SESSION_SECRET", "x".repeat(40));
  vi.stubEnv("APP_URL", APP);
  vi.stubEnv("SPOTIFY_CLIENT_ID", "cid");
  vi.stubEnv("SPOTIFY_CLIENT_SECRET", "");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function spotifyOk(meStatus = 200) {
  const calls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      calls.push(String(url));
      if (String(url).includes("/api/token")) return Response.json({ access_token: "at", refresh_token: "rt", expires_in: 3600 });
      if (String(url).endsWith("/v1/me")) return meStatus === 200 ? Response.json({ id: "sp1", display_name: "Fulano" }) : new Response("no", { status: meStatus });
      return new Response("?", { status: 404 });
    }),
  );
  return calls;
}

const get = (path: string, cookie?: string) => new NextRequest(`${APP}${path}`, { headers: cookie ? { cookie } : {} });
const where = (res: Response) => res.headers.get("location") ?? "";

describe("state do login", () => {
  it("guarda o verificador cifrado e recusa alteração, prazo vencido e outro segredo", () => {
    const s = packState({ v: "verificador-secreto", t: Date.now(), n: "n1", r: 0 });
    expect(s).not.toContain("verificador");
    expect(openState(s)).toMatchObject({ v: "verificador-secreto", n: "n1", r: 0 });
    const flipped = s.slice(0, -2) + (s.endsWith("A") ? "B" : "A") + s.slice(-1);
    expect(openState(flipped)).toBeNull();
    expect(openState(s, Date.now() + LOGIN_TTL_MS + 1000)).toBeNull();
    expect(openState("errado")).toBeNull();
    vi.stubEnv("SESSION_SECRET", "y".repeat(40));
    expect(openState(s)).toBeNull();
  });
});

describe("login com o Spotify", () => {
  async function start(path = "/api/auth/login") {
    const res = await login(get(path));
    const u = new URL(where(res));
    const cookie = res.headers.getSetCookie().find((c) => c.startsWith("rm_oauth="))!.split(";")[0];
    return { state: u.searchParams.get("state")!, cookie, url: u };
  }

  it("a volta no mesmo navegador entra", async () => {
    spotifyOk();
    const { state, cookie, url } = await start();
    expect(url.hostname).toBe("accounts.spotify.com");
    expect(url.searchParams.get("show_dialog")).toBeNull(); // nova tentativa volta direto, sem perguntar
    const res = await callback(get(`/api/auth/callback?code=c1&state=${encodeURIComponent(state)}`, cookie));
    expect(where(res)).toBe(`${APP}/importar`);
    expect(res.headers.getSetCookie().some((c) => c.startsWith("rm_session="))).toBe(true);
  });

  it("a volta em outro navegador (sem o cookie do login) também entra", async () => {
    const calls = spotifyOk();
    const { state } = await start();
    const res = await callback(get(`/api/auth/callback?code=c1&state=${encodeURIComponent(state)}`));
    expect(where(res)).toBe(`${APP}/importar`);
    expect(res.headers.getSetCookie().some((c) => c.startsWith("rm_session="))).toBe(true);
    expect(calls.some((u) => u.includes("/api/token"))).toBe(true);
  });

  it("tropeçou na volta: recomeça sozinho uma vez, e só na segunda mostra o erro", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400 })));
    const first = await start();
    const r1 = await callback(get(`/api/auth/callback?code=c1&state=${encodeURIComponent(first.state)}`, first.cookie));
    expect(where(r1)).toBe(`${APP}/api/auth/login?retry=1`);

    const second = await start("/api/auth/login?retry=1");
    const r2 = await callback(get(`/api/auth/callback?code=c2&state=${encodeURIComponent(second.state)}`, second.cookie));
    expect(where(r2).startsWith(`${APP}/?erro=`)).toBe(true);
  });

  it("state que não é nosso ou vencido: recomeça (sem entrar)", async () => {
    spotifyOk();
    const res = await callback(get(`/api/auth/callback?code=c1&state=errado`));
    expect(where(res)).toBe(`${APP}/api/auth/login?retry=1`);
    expect(res.headers.getSetCookie().some((c) => c.startsWith("rm_session="))).toBe(false);
  });

  it("outro login mais novo aberto neste navegador: vale o mais novo", async () => {
    spotifyOk();
    const old = await start();
    const res = await callback(get(`/api/auth/callback?code=c1&state=${encodeURIComponent(old.state)}`, `rm_oauth=${seal({ n: "outro", iat: Date.now() })}`));
    expect(where(res)).toBe(`${APP}/api/auth/login?retry=1`);
  });

  it("cancelar e conta não liberada viram aviso direto (tentar de novo não resolveria)", async () => {
    const { state, cookie } = await start();
    const denied = await callback(get(`/api/auth/callback?error=access_denied&state=${encodeURIComponent(state)}`, cookie));
    expect(decodeURIComponent(where(denied))).toContain("cancelou");

    spotifyOk(403);
    const blocked = await callback(get(`/api/auth/callback?code=c1&state=${encodeURIComponent(state)}`, cookie));
    expect(decodeURIComponent(where(blocked))).toContain("User Management");
  });
});
