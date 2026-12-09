"use client";

// O motor que conduz tudo o que demora, em qualquer página do site:
// 1) importa a biblioteca (no servidor; aqui só acompanha, então recarregar não recomeça nada);
// 2) analisa as músicas em rodadas (uma aba por vez, mesmo com várias abertas: Web Locks);
// 3) monta o modelo assim que o essencial fica pronto (antes, só na página de importação);
// 4) acompanha a lista que está sendo garimpada e avisa quando fica pronta, onde a pessoa estiver.

import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { ApiError, followJob, getJson, heavyWorkRunning, latestJob, sendJson, type JobView, type Me } from "@/components/client";
import { getState, headline, setState, toast, useProgress, type Analysis, type RecResult } from "@/components/progress/store";

type Tick = { processed: number; pending: Record<string, number>; batchesInFlight: number; done: boolean; ready: boolean };

const READY_KINDS = ["lastfm_track", "audio"];
const LOCK = "garimpo-analise";
const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((r) => {
    const t = setTimeout(r, ms);
    signal?.addEventListener("abort", () => (clearTimeout(t), r()), { once: true });
  });
let currentPath = "/";

export function ProgressEngine() {
  const path = usePathname();
  useEffect(() => {
    currentPath = path;
  }, [path]);
  useEffect(() => {
    boot();
  }, []);

  // Título da aba com o andamento: dá pra deixar a aba no fundo e ver o % de longe.
  const head = useProgress(headline);
  const label = head ? (head.pct !== null ? `(${head.pct}%)` : "…") : null;
  useEffect(() => {
    const t = setTimeout(() => {
      const base = document.title.replace(/^(\(\d+%\)|…|✓ Pronto ·)\s*/, "");
      document.title = label ? `${label} ${base}` : base;
    }, 80);
    return () => clearTimeout(t);
  }, [label, path]);
  return null;
}

// ── Início ──────────────────────────────────────────────────────────

let booted = false;
async function boot() {
  if (booted) return;
  booted = true;
  setState({ notify: typeof window !== "undefined" && localStorage.getItem("garimpo:notify") === "1" && typeof Notification !== "undefined" && Notification.permission === "granted" });
  const s = await getJson<{ signedIn: boolean }>("/api/session").catch(() => ({ signedIn: false }));
  if (!s.signedIn) {
    setState({ phase: "signedOut" });
    return;
  }
  if (!(await refreshMe())) return;
  resumeRec();
  drive();
  if (getState().me?.importedAt) syncPlaylists(600);
}

// ── Playlists novas ou editadas no Spotify depois da importação ─────

export type PlaylistSyncResult = {
  sync: { skipped: boolean; added: { id: string; name: string }[]; changed: number; removed: number; newTracks: number };
  playlists: Me["playlists"];
};

let syncing: Promise<PlaylistSyncResult | null> | null = null;
/**
 * Confere as playlists no Spotify (no servidor, só as que mudaram). Quem chama enquanto uma conferência
 * está andando espera essa mesma, em vez de receber a lista antiga.
 * `minSec`: não confere de novo se a última foi há menos que isso.
 */
export function syncPlaylists(minSec = 600): Promise<PlaylistSyncResult | null> {
  if (syncing) return syncing;
  syncing = sendJson<PlaylistSyncResult>(`/api/playlists?min=${minSec}`, {})
    .then(async (r) => {
      const { added, changed, removed, newTracks } = r.sync;
      if (added.length || changed || removed) await refreshMe();
      // Faixas novas entram na análise; quando ela termina, o modelo é refeito.
      if (newTracks) analysisLoop();
      if (added.length === 1) {
        toast({ title: `Playlist nova: “${added[0].name}”`, body: "Já dá pra completar ela no Descobrir.", href: `/descobrir?playlist=${added[0].id}`, action: "Completar", tone: "good" });
      } else if (added.length > 1) {
        toast({ title: `${added.length} playlists novas do Spotify`, body: added.map((a) => a.name).join(", "), href: "/descobrir?playlist", action: "Ver", tone: "good" });
      }
      return r;
    })
    .catch(() => null)
    .finally(() => {
      syncing = null;
    });
  return syncing;
}

export async function refreshMe(): Promise<boolean> {
  try {
    const m = await getJson<Me>("/api/me");
    setState((st) => ({
      me: { name: m.user.name, image: m.user.image, importedAt: m.user.importedAt, tracks: m.tracks, playlists: m.playlists.length },
      modelReady: m.modelReady,
      clusters: m.clusters.length ? m.clusters : st.clusters,
      phase: !m.user.importedAt ? "importing" : m.modelReady ? "ready" : st.phase === "modeling" ? "modeling" : "analyzing",
    }));
    return true;
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) setState({ phase: "signedOut" });
    return false;
  }
}

async function drive() {
  if (!getState().me?.importedAt) {
    if (!(await runImport(false))) return;
    await refreshMe();
  }
  await analysisLoop();
}

// ── 1) Importação ───────────────────────────────────────────────────

let importing = false;
async function runImport(force: boolean): Promise<boolean> {
  if (importing) return false;
  importing = true;
  try {
    let job = await latestJob("import");
    // Um erro de verdade (ex.: Spotify recusou) espera a pessoa pedir de novo; "interrompido" recomeça sozinho.
    if (!force && job?.status === "error" && job.error !== "interrompido") {
      setState({ importJob: job, importError: job.error });
      return false;
    }
    // Terminou entre ler o perfil e chegar aqui (ex.: recarregou no finzinho): não importa de novo.
    if (!force && job?.status === "done") {
      setState({ importJob: job, importError: null });
      return true;
    }
    if (!job || job.status !== "running") job = (await sendJson<{ job: JobView }>("/api/import", {})).job;
    setState({ importJob: job, importError: null, ...(getState().modelReady ? {} : { phase: "importing" as const }) });
    await followJob(job.id, (j, offline) => setState({ importJob: j, offline }));
    setState({ offline: false });
    return true;
  } catch (e) {
    const msg = (e as Error).message;
    setState((s) => ({ importError: msg, importJob: s.importJob ? { ...s.importJob, status: "error", error: msg } : null }));
    return false;
  } finally {
    importing = false;
  }
}

/** "Atualizar biblioteca" ou "Tentar de novo": importa e retoma a análise das músicas novas. */
export async function reimport() {
  if (await runImport(true)) {
    await refreshMe();
    toast({ title: "Biblioteca atualizada", body: `${getState().importJob?.result?.tracks ?? ""} músicas lidas. As novas entram na análise.`, tone: "good" });
    analysisLoop();
  }
}

// ── 2) Análise e modelo ─────────────────────────────────────────────

let analyzing = false;
async function analysisLoop() {
  if (analyzing) return;
  analyzing = true;
  try {
    const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
    if (!locks) return await lead();
    let got = false;
    await locks.request(LOCK, { ifAvailable: true }, async (lock) => {
      if (!lock) return;
      got = true;
      await lead();
    });
    if (got) return;
    // Outra aba está processando: esta só mostra o andamento e assume se aquela fechar.
    const ctl = new AbortController();
    const watching = watch(ctl);
    try {
      await locks.request(LOCK, { signal: ctl.signal }, async () => {
        ctl.abort();
        await watching;
        if (!getState().analysis?.done) await lead();
      });
    } catch {
      // a análise terminou enquanto esperava a vez
    }
  } finally {
    analyzing = false;
  }
}

async function watch(ctl: AbortController) {
  while (!ctl.signal.aborted) {
    try {
      const r = await getJson<Tick>("/api/enrich/tick");
      applyTick(r, false);
      if (r.ready && !getState().modelReady) {
        // A outra aba montou o modelo (e talvez já começou a primeira lista): esta acompanha também.
        await refreshMe();
        if (getState().modelReady) resumeRec();
      }
      if (r.done) {
        ctl.abort();
        return;
      }
    } catch {
      // tenta de novo na próxima volta
    }
    // Acorda na hora se esta aba virar a líder (ex.: a outra fechou ou recarregou).
    await sleep(5000, ctl.signal);
  }
}

async function lead() {
  let ticks = 0;
  let failures = 0;
  let worked = false;
  let builtAt = -1;
  const isNew = !getState().modelReady;
  for (;;) {
    // Lista sendo garimpada nesta aba: ela tem prioridade (e evita analisar as mesmas faixas em dobro).
    if (heavyWorkRunning()) {
      await sleep(3000);
      continue;
    }
    try {
      ticks++;
      // Nas primeiras rodadas de quem acabou de chegar, a IA descreve na hora as músicas mais
      // importantes (o resto vai em lote, 50% mais barato).
      const r = await sendJson<Tick>("/api/enrich/tick", { aiSync: isNew && ticks >= 2 && ticks <= 5 ? 25 : 0 });
      failures = 0;
      worked ||= r.processed > 0;
      applyTick(r, true);
      if (r.ready && !getState().modelReady) {
        if (await buildModel()) builtAt = ticks;
      }
      if (r.done) {
        // Terminou tudo: refaz o modelo com o que veio depois (sem refazer à toa o que acabou de sair).
        if (worked && getState().modelReady && builtAt !== ticks) await sendJson("/api/model?dossier=skip", {}).catch(() => {});
        clearMax();
        break;
      }
      const onlyAi = Object.entries(r.pending).every(([k, v]) => k === "ai" || v === 0);
      if (onlyAi && r.batchesInFlight > 0) await sleep(25000); // lotes da IA terminam sozinhos
      else if (r.processed === 0) await sleep(12000);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) return;
      if (++failures >= 6) {
        setState({ offline: true });
        await sleep(30000);
        failures = 3;
        continue;
      }
      await sleep(3000 * failures);
    }
  }
}

// O máximo visto de cada fila fica guardado: recarregar a página não faz o % voltar para zero.
const MAX_KEY = "garimpo:analise-max";
function storedMax(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(MAX_KEY) ?? "{}");
  } catch {
    return {};
  }
}
const clearMax = () => localStorage.removeItem(MAX_KEY);

let rate: { at: number; left: number; perSec: number | null } | null = null;

function applyTick(r: Tick, leader: boolean) {
  const max = storedMax();
  for (const [k, v] of Object.entries(r.pending)) max[k] = Math.max(max[k] ?? 0, v);
  localStorage.setItem(MAX_KEY, JSON.stringify(max));
  const frac = (kinds: string[]) => {
    const tot = kinds.reduce((s, k) => s + (max[k] ?? 0), 0);
    const left = kinds.reduce((s, k) => s + (r.pending[k] ?? 0), 0);
    return tot ? 1 - left / tot : 1;
  };
  // Tempo estimado até liberar: quanto das filas essenciais caiu por segundo (média móvel).
  const left = READY_KINDS.reduce((s, k) => s + (r.pending[k] ?? 0), 0);
  const now = Date.now();
  if (rate && left < rate.left) {
    const perSec = (rate.left - left) / Math.max(1, (now - rate.at) / 1000);
    rate = { at: now, left, perSec: rate.perSec ? rate.perSec * 0.6 + perSec * 0.4 : perSec };
  } else if (!rate || left > rate.left) rate = { at: now, left, perSec: rate?.perSec ?? null };
  const eta = r.ready ? 0 : rate.perSec ? Math.round(left / rate.perSec + 6) : null;
  const analysis: Analysis = {
    pending: r.pending,
    max,
    readyPct: Math.round(100 * (r.ready ? 1 : Math.min(0.99, frac(READY_KINDS)))),
    pct: Math.round(100 * (r.done ? 1 : Math.min(0.99, frac(Object.keys(r.pending))))),
    ready: r.ready,
    done: r.done,
    eta,
    leader,
  };
  setState({ analysis, offline: false });
}

let building = false;
async function buildModel(): Promise<boolean> {
  if (building) return false;
  building = true;
  setState({ phase: "modeling" });
  try {
    const m = await sendJson<{ clusters: { id: string; name: string; size: number }[]; firstList?: boolean }>("/api/model", {});
    setState({ modelReady: true, clusters: m.clusters, phase: "ready" });
    celebrate(m.clusters.length, Boolean(m.firstList));
    if (m.firstList) resumeRec();
    return true;
  } catch {
    setState({ phase: "analyzing" });
    return false;
  } finally {
    building = false;
  }
}

function celebrate(sides: number, firstList: boolean) {
  const body = firstList ? "Sua primeira lista já está sendo garimpada." : sides > 1 ? `Encontramos ${sides} lados no seu gosto.` : "Já dá pra recomendar.";
  // Fica até a pessoa fechar ou clicar: é o momento mais importante da chegada.
  if (currentPath !== "/importar") toast({ title: "Pronto! Seu gosto está mapeado", body, href: "/descobrir", action: "Ver recomendações", tone: "good" }, 0);
  ping("Seu gosto está mapeado", body);
}

// ── 3) A lista grande sendo garimpada ───────────────────────────────

let followingRec: string | null = null;

async function resumeRec() {
  const job = await latestJob<RecResult>("recommend").catch(() => null);
  if (job?.status === "running") followRec(job).catch(() => {});
}

async function followRec(job: JobView<RecResult>): Promise<RecResult | null> {
  if (followingRec === job.id) return null;
  followingRec = job.id;
  setState({ rec: job, recError: null });
  try {
    const result = await followJob<RecResult>(job.id, (j, offline) => setState({ rec: j, offline }));
    setState({ offline: false });
    const n = result?.items?.length ?? 0;
    if (currentPath !== "/descobrir") toast({ title: "Sua lista ficou pronta", body: `${n} músicas garimpadas pra você.`, href: "/descobrir", action: "Ver agora", tone: "good" }, 0);
    ping("Sua lista ficou pronta", `${n} músicas garimpadas pra você.`);
    return result;
  } catch (e) {
    const msg = (e as Error).message;
    setState({ recError: msg });
    if (currentPath !== "/descobrir") toast({ title: "Não deu pra terminar a lista", body: msg, href: "/descobrir", action: "Tentar de novo", tone: "bad" });
    throw e;
  } finally {
    followingRec = null;
  }
}

/** Começa uma lista (ou acompanha a que já está andando) e devolve o resultado. */
export async function startRec(body: Record<string, unknown>): Promise<RecResult | null> {
  setState({ recError: null });
  const { job } = await sendJson<{ job: JobView<RecResult>; started: boolean }>("/api/recommend", body);
  return followRec(job);
}

// ── Avisos fora da aba ──────────────────────────────────────────────

export async function enableNotify(): Promise<boolean> {
  if (typeof Notification === "undefined") return false;
  const p = Notification.permission === "default" ? await Notification.requestPermission() : Notification.permission;
  const ok = p === "granted";
  localStorage.setItem("garimpo:notify", ok ? "1" : "0");
  setState({ notify: ok });
  return ok;
}

function ping(title: string, body: string) {
  if (typeof document === "undefined" || !document.hidden) return;
  // O título da aba avisa mesmo sem permissão de notificação.
  const base = document.title.replace(/^(\(\d+%\)|…|✓ Pronto ·)\s*/, "");
  document.title = `✓ Pronto · ${base}`;
  const back = () => {
    document.title = base;
    document.removeEventListener("visibilitychange", back);
  };
  document.addEventListener("visibilitychange", back);
  if (getState().notify && typeof Notification !== "undefined" && Notification.permission === "granted") {
    try {
      const n = new Notification(title, { body, icon: "/icon.svg", tag: "garimpo" });
      n.onclick = () => {
        window.focus();
        n.close();
      };
    } catch {
      // alguns navegadores só notificam via service worker
    }
  }
}
