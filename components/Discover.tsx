"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { beaconEvents, getJson, sendJson, type Me } from "@/components/client";
import { DiscoverTabs } from "@/components/DiscoverTabs";
import { useBackdrop } from "@/components/fx/Backdrop";
import { HoloDefs, HoloShape, TradingCard, type HoloKind } from "@/components/fx/Objects";
import { startRec, syncPlaylists } from "@/components/progress/Engine";
import { Ring } from "@/components/progress/ProgressUi";
import { fmtEta, useProgress, type RecResult } from "@/components/progress/store";
import { SpotifyPlayer, type ListenResult, type NowPlaying } from "@/components/SpotifyPlayer";
import { MatchRing, SciencePanel, ScoreLine, TraitChips, type ScoreData, type Trait } from "@/components/DiscoverExtras";
import { isPreviewLength, listenSignal } from "@/lib/pipeline/signals";

type RecItem = {
  recommendationId: string;
  trackId: string;
  name: string;
  artists: string[];
  albumImageUrl: string | null;
  durationMs: number | null;
  releaseYear: number | null;
  predictedPct: number;
  reason: string;
  hypothesis: { id: string; statement: string } | null;
  clusterName: string | null;
  traits?: Trait[];
};
type Mode = "style" | "track" | "playlist" | "random" | "surprise" | "journey" | "now";
type ListMeta = { experiment: { name: string; arms: [string, string] } | null; journey: { from: string; to: string | null } | null };
type Pattern = {
  kind: "playlist" | "lado";
  name: string;
  size: number;
  theme: string | null;
  purpose: string | null;
  rules: string[];
  traits: string[];
  avoid: string[];
  tags: string[];
  confidence: number | null;
};
type Feedback = { thumb?: 1 | -1; known?: boolean; played?: boolean };
type SearchHit = { id: string; name: string; artists: string[]; image: string | null; year: string | null };

const MODES: { id: Mode; label: string; hint: string }[] = [
  { id: "style", label: "Pelo meu estilo", hint: "O melhor do seu gosto atual, ou focado num dos seus lados." },
  { id: "track", label: "Tipo essa música", hint: "Mesma alma: clima, vocal, produção, época, cena." },
  { id: "playlist", label: "Completar playlist", hint: "Faixas que caberiam naturalmente numa playlist sua." },
  { id: "random", label: "Aleatório", hint: "Você escolhe o quão longe do seu gosto." },
  { id: "surprise", label: "Surpreenda-me", hint: "Apostas que testam as hipóteses sobre o seu gosto." },
  { id: "journey", label: "Viagem", hint: "Uma lista que sai de um lado seu e chega em outro, música a música." },
  { id: "now", label: "Vibe de agora", hint: "Continua o clima do que você ouviu nas últimas horas." },
];

const send = (type: string, trackId: string, recommendationId?: string | null, meta?: Record<string, unknown>) =>
  sendJson("/api/events", { type, trackId, recommendationId: recommendationId ?? null, meta }).catch(() => {});

export function Discover() {
  const [me, setMe] = useState<Me | null>(null);
  const [mode, setMode] = useState<Mode>("style");
  const [clusterId, setClusterId] = useState<string | null>(null);
  const [playlistId, setPlaylistId] = useState<string>("");
  const [plChecking, setPlChecking] = useState(false);
  const plSynced = useRef(false);
  const linkedPlaylist = useRef<string | null>(null);
  const syncedPlaylists = useRef<Me["playlists"] | null>(null); // a conferência pode chegar antes do /api/me
  const [distance, setDistance] = useState(5);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [seedTrack, setSeedTrack] = useState<SearchHit | null>(null);
  const [fromId, setFromId] = useState<string | null>(null);
  const [toId, setToId] = useState<string>("fora");
  const [steers, setSteers] = useState<Record<string, 1 | -1>>({});
  const [steerNote, setSteerNote] = useState<string | null>(null);
  const [score, setScore] = useState<ScoreData | null>(null);
  const [meta, setMeta] = useState<ListMeta>({ experiment: null, journey: null });

  const [items, setItems] = useState<RecItem[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const [pattern, setPattern] = useState<Pattern | null>(null);
  const [error, setError] = useState<string | null>(null);
  // A lista é garimpada no servidor e acompanhada pelo motor de progresso: recarregar a página ou
  // sair e voltar continua mostrando o andamento, e o resultado aparece aqui quando fica pronto.
  const rec = useProgress((s) => s.rec);
  const recError = useProgress((s) => s.recError);
  const phase = useProgress((s) => s.phase);
  const modelReady = useProgress((s) => s.modelReady);
  const analysis = useProgress((s) => s.analysis);
  const progress = rec?.status === "running" ? { message: rec.progress.message, pct: rec.progress.pct } : null;
  const preparing = !modelReady && (phase === "importing" || phase === "analyzing" || phase === "modeling");
  const [pendingName, setPendingName] = useState<string | null>(null);
  const [shownJob, setShownJob] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Record<string, Feedback>>({});
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [current, setCurrent] = useState<NowPlaying | null>(null);
  const [playlistName, setPlaylistName] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);

  const seen = useRef(new Map<string, number>()); // impressões: recId → quando apareceu
  const feedbackRef = useRef(feedback);
  const itemsRef = useRef(items);
  useEffect(() => {
    feedbackRef.current = feedback;
    itemsRef.current = items;
  }, [feedback, items]);

  // Confere no Spotify se tem playlist nova ou editada (a que você acabou de criar) e atualiza a lista.
  // Mesmo quando não precisa conferir de novo (`minSec`), a resposta traz a lista atual do banco.
  const refreshPlaylists = useCallback((minSec: number) => {
    setPlChecking(true);
    return syncPlaylists(minSec)
      .then((r) => {
        if (!r) return;
        syncedPlaylists.current = r.playlists;
        setMe((m) => (m ? { ...m, playlists: r.playlists } : m));
        const fresh = r.sync.added[0]?.id;
        setPlaylistId((cur) => {
          const linked = linkedPlaylist.current;
          if (linked && r.playlists.some((p) => p.id === linked)) return linked;
          if (fresh) return fresh;
          return r.playlists.some((p) => p.id === cur) ? cur : (r.playlists[0]?.id ?? "");
        });
      })
      .finally(() => setPlChecking(false));
  }, []);

  useEffect(() => {
    if (mode !== "playlist" || plSynced.current) return;
    plSynced.current = true;
    refreshPlaylists(15);
  }, [mode, refreshPlaylists]);

  // Veio de um aviso "Playlist nova" (/descobrir?playlist=<id>).
  const pickPlaylist = useCallback(
    (id: string) => {
      if (id) {
        linkedPlaylist.current = id;
        setPlaylistId(id);
      }
      if (plSynced.current) refreshPlaylists(600); // já conferiu nesta visita: só relê a lista
      setMode("playlist");
    },
    [refreshPlaylists],
  );

  const loadScore = useCallback(() => {
    getJson<ScoreData>("/api/score")
      .then(setScore)
      .catch(() => {});
  }, []);

  useEffect(() => {
    loadScore();
    getJson<{ steers: { key: string; dir: 1 | -1 }[] }>("/api/steer")
      .then((r) => setSteers(Object.fromEntries(r.steers.map((x) => [x.key, x.dir]))))
      .catch(() => {});
    getJson<Me>("/api/me")
      .then((m) => {
        const playlists = syncedPlaylists.current ?? m.playlists;
        setMe({ ...m, playlists });
        setPlaylistId((cur) => cur || playlists[0]?.id || "");
        // Veio do "Recomendar desse lado" (página DNA)?
        const lado = new URLSearchParams(window.location.search).get("lado");
        if (lado && m.clusters.some((c) => c.id === lado)) {
          setMode("style");
          setClusterId(lado);
        }
      })
      .catch((e) => setError(e.message));
    getJson<{ items?: RecItem[]; batch: ({ note: string | null; pattern?: Pattern | null } & Partial<ListMeta>) | null }>("/api/recommend")
      .then((r) => {
        if (r.items?.length) {
          setItems(r.items);
          setNote(r.batch?.note ?? null);
          setPattern(r.batch?.pattern ?? null);
          setMeta({ experiment: r.batch?.experiment ?? null, journey: r.batch?.journey ?? null });
          setSelected(new Set(r.items.map((i) => i.recommendationId)));
          setPlaylistName(`Descobertas · ${new Date().toLocaleDateString("pt-BR")}`);
        }
      })
      .catch(() => {});
  }, [loadScore]);

  const applyResult = useCallback((r: RecResult) => {
    const list = (r.items ?? []) as RecItem[];
    setItems(list);
    setNote((r.note as string | null) ?? null);
    setPattern((r.pattern as Pattern | null) ?? null);
    setMeta({ experiment: (r.experiment as ListMeta["experiment"]) ?? null, journey: (r.journey as ListMeta["journey"]) ?? null });
    setFeedback({});
    setSelected(new Set(list.map((i) => i.recommendationId)));
    loadScore();
  }, [loadScore]);

  // Terminou uma lista (aqui ou enquanto você estava em outra página): mostra.
  if (rec?.status === "done" && rec.result && rec.id !== shownJob) {
    setShownJob(rec.id);
    applyResult(rec.result);
    setPlaylistName(pendingName ?? `Descobertas · ${new Date().toLocaleDateString("pt-BR")}`);
  }

  // "Viu e ignorou": apareceu no topo por alguns segundos e você não tocou nem avaliou.
  const flushIgnored = useCallback(() => {
    const now = Date.now();
    const evs = itemsRef.current
      .slice(0, 10)
      .filter((it) => {
        const t = seen.current.get(it.recommendationId);
        const f = feedbackRef.current[it.recommendationId];
        return t && now - t > 4000 && !f?.played && !f?.thumb && !f?.known;
      })
      .map((it) => ({ type: "ignored", trackId: it.trackId, recommendationId: it.recommendationId }));
    beaconEvents(evs);
    seen.current.clear();
  }, []);

  useEffect(() => {
    window.addEventListener("pagehide", flushIgnored);
    return () => {
      window.removeEventListener("pagehide", flushIgnored);
      flushIgnored();
    };
  }, [flushIgnored]);

  // Busca de música (modo "tipo essa").
  useEffect(() => {
    if (mode !== "track" || query.trim().length < 2) return;
    const t = setTimeout(() => {
      getJson<{ tracks: SearchHit[] }>(`/api/search?q=${encodeURIComponent(query)}`)
        .then((r) => setHits(r.tracks))
        .catch(() => setHits([]));
    }, 400);
    return () => clearTimeout(t);
  }, [query, mode]);

  const generate = async () => {
    flushIgnored();
    setError(null);
    setSaved(null);
    const body: Record<string, unknown> = { mode };
    if (mode === "style") body.clusterId = clusterId;
    if (mode === "track") {
      if (!seedTrack) {
        setError("Escolha uma música primeiro.");
        return;
      }
      body.trackId = seedTrack.id;
    }
    if (mode === "playlist") body.playlistId = playlistId;
    if (mode === "random") body.distance = distance;
    if (mode === "journey") {
      body.fromClusterId = fromId ?? me?.clusters[0]?.id ?? null;
      body.toClusterId = toId;
    }
    const label = MODES.find((x) => x.id === mode)?.label ?? "Descobertas";
    const nameOf = (id: string | null) => me?.clusters.find((c) => c.id === id)?.name;
    const journeyName = `Viagem: ${nameOf(fromId ?? me?.clusters[0]?.id ?? null) ?? "meu gosto"} → ${toId === "fora" ? "fora da bolha" : (nameOf(toId) ?? "?")}`;
    setPendingName(`${mode === "track" && seedTrack ? `Tipo “${seedTrack.name}”` : mode === "journey" ? journeyName : label} · ${new Date().toLocaleDateString("pt-BR")}`);
    try {
      await startRec(body);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const setFb = (id: string, patch: Feedback) => setFeedback((f) => ({ ...f, [id]: { ...f[id], ...patch } }));

  const play = (it: RecItem) => {
    setCurrent({ trackId: it.trackId, recommendationId: it.recommendationId, name: it.name, artists: it.artists });
    setFb(it.recommendationId, { played: true });
  };

  const onListen = useCallback((r: ListenResult) => {
    if (r.listenedMs < 2000 && !r.ended) return; // trocou rápido demais: não conta
    const preview = isPreviewLength(r.durationMs);
    const type = r.ended ? (preview ? "preview_complete" : "complete") : listenSignal(r.listenedMs, r.durationMs);
    send(type, r.trackId, r.recommendationId, { listenedMs: r.listenedMs, durationMs: r.durationMs, preview });
  }, []);

  const playNext = useCallback(() => {
    setCurrent((cur) => {
      const list = itemsRef.current;
      const idx = list.findIndex((i) => i.trackId === cur?.trackId);
      const next = list.slice(idx + 1).find((i) => {
        const f = feedbackRef.current[i.recommendationId];
        return f?.thumb !== -1 && !f?.known;
      });
      if (!next) return null;
      setFeedback((f) => ({ ...f, [next.recommendationId]: { ...f[next.recommendationId], played: true } }));
      return { trackId: next.trackId, recommendationId: next.recommendationId, name: next.name, artists: next.artists };
    });
  }, []);

  const thumb = (it: RecItem, v: 1 | -1) => {
    if (feedback[it.recommendationId]?.thumb === v) return;
    setFb(it.recommendationId, { thumb: v });
    send(v === 1 ? "thumb_up" : "thumb_down", it.trackId, it.recommendationId);
    if (v === -1) setSelected((s) => new Set([...s].filter((x) => x !== it.recommendationId)));
  };

  const known = (it: RecItem) => {
    if (feedback[it.recommendationId]?.known) return;
    setFb(it.recommendationId, { known: true });
    send("known", it.trackId, it.recommendationId);
  };

  // "Mais disso / menos disso" num motivo: o modelo aprende na hora; clicar de novo desfaz.
  const steer = async (t: Trait, dir: 1 | -1) => {
    const undo = steers[t.key] === dir;
    setSteers((m) => {
      const n = { ...m };
      if (undo) delete n[t.key];
      else n[t.key] = dir;
      return n;
    });
    setSteerNote(undo ? `Desfeito: ${t.label} volta ao normal.` : `Anotado: ${dir === 1 ? "mais" : "menos"} ${t.label} nas próximas listas.`);
    try {
      const r = undo
        ? await fetch(`/api/steer?key=${encodeURIComponent(t.key)}`, { method: "DELETE" }).then((x) => x.json() as Promise<{ steers: { key: string; dir: 1 | -1 }[] }>)
        : await sendJson<{ steers: { key: string; dir: 1 | -1 }[] }>("/api/steer", { key: t.key, dir });
      if (r?.steers) setSteers(Object.fromEntries(r.steers.map((x) => [x.key, x.dir])));
    } catch (e) {
      setSteerNote(`Não deu pra salvar: ${(e as Error).message}`);
    }
  };

  const save = async () => {
    const tracks = items.filter((i) => selected.has(i.recommendationId)).map((i) => ({ trackId: i.trackId, recommendationId: i.recommendationId }));
    if (!tracks.length) return;
    setSaving(true);
    setError(null);
    try {
      const r = await sendJson<{ url: string }>("/api/playlist", { name: playlistName || "Descobertas", tracks });
      setSaved(r.url);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  // Impressões: quando cada card ficou visível de verdade.
  useEffect(() => {
    if (!("IntersectionObserver" in window)) return;
    const obs = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const id = (e.target as HTMLElement).dataset.rec;
          if (id && e.isIntersecting && e.intersectionRatio >= 0.6 && !seen.current.has(id)) seen.current.set(id, Date.now());
        }
      },
      { threshold: [0.6] },
    );
    document.querySelectorAll("[data-rec]").forEach((el) => obs.observe(el));
    return () => obs.disconnect();
  }, [items]);

  const visibleHits = mode === "track" && query.trim().length >= 2 ? hits : [];

  const busy = progress !== null;
  const shownError = error ?? (busy ? null : recError);
  useBackdrop(busy ? { mix: [0, 0.85, 0], energy: 0.75, speed: 1.5 } : items.length ? { mix: [0.45, 0, 0], seed: 7, energy: 0.35 } : { mix: [0.7, 0, 0], seed: 8, energy: 0.5 });

  return (
    <div className="mx-auto w-full max-w-6xl px-6 pb-44 pt-6">
      <HoloDefs />
      <Suspense fallback={null}>
        <PlaylistLink onPick={pickPlaylist} />
      </Suspense>
      <DiscoverTabs current="/descobrir" />
      <header className="rise">
        <p className="kicker text-lilac text-lg">Descobrir</p>
        <h1 className="display mt-2 text-[clamp(2.4rem,5.4vw,4.6rem)]">O que a gente ouve hoje?</h1>
        <p className="mt-3 max-w-2xl text-white/70">Cada lista aprende com a anterior. Ouça, pule, salve: o site percebe.</p>
        <ScoreLine s={score} />
        {/* No celular o aviso de baixo fica fora da tela: um resumo aqui em cima evita tocar em modos que ainda não andam. */}
        {preparing && (
          <a href="#gerar" className="mt-5 flex items-center gap-3 rounded-2xl border border-lilac/30 bg-lilac/10 p-3 text-sm md:hidden">
            <span className="text-lilac">
              <Ring pct={phase === "analyzing" ? (analysis?.readyPct ?? null) : null} size={26} stroke={3} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block font-bold">Preparando sua primeira lista{phase === "analyzing" && analysis ? ` · ${analysis.readyPct}%` : "…"}</span>
              <span className="block text-white/60">Ela começa sozinha quando a análise terminar.</span>
            </span>
          </a>
        )}
      </header>

      <section className="rise d1 mt-10" aria-label="Como descobrir">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4" role="tablist" aria-label="Modo">
          {MODES.map((m, i) => {
            const on = mode === m.id;
            return (
              <button
                key={m.id}
                role="tab"
                aria-selected={on}
                onClick={() => setMode(m.id)}
                className={`group relative flex items-start gap-3 border-t py-4 pr-4 text-left transition-colors ${on ? "border-white" : "border-white/20 hover:border-white/50"}`}
              >
                <span className={`pt-1 text-sm font-bold tabular-nums ${on ? "text-white" : "text-white/40"}`}>{i + 1}</span>
                <span className="min-w-0">
                  <span className={`kicker block text-[1.05rem] leading-tight transition-colors ${on ? "text-lilac" : "text-white/75 group-hover:text-white"}`}>{m.label}</span>
                  <span className={`mt-1 block text-xs leading-snug ${on ? "text-white/70" : "text-white/35"}`}>{m.hint}</span>
                </span>
              </button>
            );
          })}
        </div>

        <div className="panel mt-4 p-5 md:p-6">
          <div className="min-h-[3rem]">
            {mode === "style" &&
              (me && me.clusters.length > 0 ? (
                <div>
                  <p className="mb-3 text-xs font-bold uppercase tracking-[0.14em] text-white/45">Qual lado do seu gosto?</p>
                  <div className="flex flex-wrap gap-2">
                    <button className="chip" aria-pressed={clusterId === null} onClick={() => setClusterId(null)}>
                      Todos os meus lados
                    </button>
                    {me.clusters.map((c) => (
                      <button key={c.id} className="chip" aria-pressed={clusterId === c.id} onClick={() => setClusterId(c.id)} title={c.label}>
                        {c.name}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <p className="text-sm text-white/60">O melhor do seu gosto atual, misturando todos os seus lados.</p>
              ))}

            {mode === "track" && (
              <div className="max-w-xl">
                {seedTrack ? (
                  <div className="flex items-center gap-4">
                    {seedTrack.image ? <img src={seedTrack.image} alt="" className="h-14 w-14 rounded-md object-cover" /> : <div className="h-14 w-14 rounded-md bg-surface-2" />}
                    <div className="min-w-0 flex-1">
                      <div className="kicker truncate text-lg">{seedTrack.name}</div>
                      <div className="truncate text-sm text-white/60">{seedTrack.artists.join(", ")}</div>
                    </div>
                    <button className="btn btn-ghost !py-2" onClick={() => setSeedTrack(null)}>
                      Trocar
                    </button>
                  </div>
                ) : (
                  <div className="relative">
                    <svg
                      className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-white/50"
                      width="18"
                      height="18"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.4"
                      strokeLinecap="round"
                      aria-hidden
                    >
                      <circle cx="11" cy="11" r="7" />
                      <path d="M20 20l-3.5-3.5" />
                    </svg>
                    <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Busque uma música ou artista…" className="field !pl-11" aria-label="Buscar música" />
                    {visibleHits.length > 0 && (
                      <ul className="panel absolute inset-x-0 top-full z-20 mt-2 overflow-hidden !bg-[#1c1c1cf2] p-1.5">
                        {visibleHits.map((h) => (
                          <li key={h.id}>
                            <button className="flex w-full items-center gap-3 rounded-xl p-2 text-left hover:bg-white/10" onClick={() => (setSeedTrack(h), setHits([]), setQuery(""))}>
                              {h.image ? <img src={h.image} alt="" className="h-10 w-10 rounded object-cover" /> : <div className="h-10 w-10 rounded bg-surface-2" />}
                              <span className="min-w-0">
                                <span className="block truncate font-semibold">{h.name}</span>
                                <span className="block truncate text-sm text-white/55">
                                  {h.artists.join(", ")}
                                  {h.year ? ` · ${h.year}` : ""}
                                </span>
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>
            )}

            {mode === "playlist" &&
              (me?.playlists.length ? (
                <div className="max-w-md">
                  <select value={playlistId} onChange={(e) => setPlaylistId(e.target.value)} className="field" aria-label="Playlist">
                    {me.playlists.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.tracks})
                      </option>
                    ))}
                  </select>
                  <p className="mt-2 text-xs text-white/45" aria-live="polite">
                    {plChecking ? "Conferindo se tem playlist nova no Spotify…" : "Ele descobre o fio condutor da playlist e garimpa faixas com o mesmo padrão."}
                  </p>
                </div>
              ) : (
                <p className="text-sm text-white/60" aria-live="polite">
                  {plChecking ? "Conferindo suas playlists no Spotify…" : "Nenhuma playlist sua por aqui ainda (o Spotify só mostra as que você criou ou as colaborativas)."}
                </p>
              ))}

            {mode === "random" && (
              <label className="block max-w-xl">
                <span className="flex items-end justify-between gap-4">
                  <span className="text-sm text-white/70">Distância do seu gosto</span>
                  <span className="text-right">
                    <span className="display-num text-4xl text-lilac">{distance}</span>
                    <span className="text-sm font-bold text-white/50">/10</span>
                    <span className="ml-2 text-sm font-semibold text-white/70">{distance <= 3 ? "bem perto" : distance <= 6 ? "vizinhança" : distance <= 8 ? "fora da bolha" : "bem longe"}</span>
                  </span>
                </span>
                <input type="range" min={1} max={10} value={distance} onChange={(e) => setDistance(Number(e.target.value))} className="mt-3 w-full" />
              </label>
            )}

            {mode === "surprise" && <p className="text-sm text-white/60">Só apostas: músicas escolhidas pra confirmar ou derrubar as hipóteses sobre o seu gosto.</p>}

            {mode === "journey" &&
              (me && me.clusters.length > 0 ? (
                <div className="grid gap-5 md:grid-cols-2">
                  <div>
                    <p className="mb-3 text-xs font-bold uppercase tracking-[0.14em] text-white/45">Saindo de</p>
                    <div className="flex flex-wrap gap-2">
                      {me.clusters.map((c) => (
                        <button key={c.id} className="chip" aria-pressed={(fromId ?? me.clusters[0].id) === c.id} onClick={() => (setFromId(c.id), toId === c.id && setToId("fora"))} title={c.label}>
                          {c.name}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <p className="mb-3 text-xs font-bold uppercase tracking-[0.14em] text-white/45">Chegando em</p>
                    <div className="flex flex-wrap gap-2">
                      <button className="chip" aria-pressed={toId === "fora"} onClick={() => setToId("fora")}>
                        Fora da bolha
                      </button>
                      {me.clusters
                        .filter((c) => c.id !== (fromId ?? me.clusters[0].id))
                        .map((c) => (
                          <button key={c.id} className="chip" aria-pressed={toId === c.id} onClick={() => setToId(c.id)} title={c.label}>
                            {c.name}
                          </button>
                        ))}
                    </div>
                  </div>
                  <p className="text-xs text-white/45 md:col-span-2">A ordem é a viagem: cada música fica um passo mais perto do destino. Bom pra ouvir do começo ao fim.</p>
                </div>
              ) : (
                <p className="text-sm text-white/60">A viagem precisa dos seus lados musicais: eles aparecem quando o seu modelo fica pronto.</p>
              ))}

            {mode === "now" && (
              <p className="max-w-2xl text-sm text-white/60">
                Lê o que você ouviu no Spotify nas últimas 3 horas (e o que está tocando agora) e continua no mesmo clima, só com músicas novas pra você.
              </p>
            )}
          </div>

          {preparing ? (
            <div id="gerar" className="rule-soft mt-5 flex scroll-mt-28 flex-wrap items-center gap-5 pt-5" aria-live="polite">
              <span className="grid h-14 w-14 shrink-0 place-items-center rounded-full bg-white/[0.06] text-lilac">
                <Ring pct={phase === "analyzing" ? (analysis?.readyPct ?? null) : null} size={34} stroke={3} />
              </span>
              <div className="min-w-[220px] flex-1">
                <p className="font-bold">
                  {phase === "importing" ? "Lendo sua biblioteca…" : phase === "modeling" ? "Montando o seu modelo…" : `Analisando suas músicas${analysis ? ` · ${analysis.readyPct}%` : "…"}`}
                  {phase === "analyzing" && analysis?.eta ? <span className="font-normal text-white/60"> · falta ~{fmtEta(analysis.eta)}</span> : null}
                </p>
                <p className="mt-1 text-sm text-white/60">Assim que terminar, a sua primeira lista começa sozinha e a gente avisa. Pode explorar os modos enquanto isso.</p>
              </div>
              <Link href="/importar" className="btn btn-ghost !py-3">
                Afinar meu gosto enquanto isso
              </Link>
            </div>
          ) : (
          <div className="rule-soft mt-5 flex flex-wrap items-center gap-5 pt-5">
            <button className="btn btn-primary !px-8 !py-4 !text-base" onClick={generate} disabled={busy || (mode === "track" && !seedTrack)}>
              {busy ? "Gerando…" : items.length ? "Gerar nova lista" : "Gerar recomendações"}
            </button>
            {busy && (
              <div className="flex min-w-[240px] flex-1 items-center gap-5" aria-live="polite">
                <span className="display-num w-[4.5ch] text-right text-5xl text-lilac">{Math.round(progress.pct)}%</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold text-white/85">{progress.message}</span>
                  <span className="mt-2 block h-[3px] overflow-hidden rounded-full bg-white/15">
                    <span className="block h-full rounded-full bg-white transition-all duration-500" style={{ width: `${progress.pct}%` }} />
                  </span>
                </span>
              </div>
            )}
          </div>
          )}
        </div>
      </section>

      {shownError && (
        <div role="alert" className="panel mt-6 flex gap-3 !border-coral/40 p-4 text-sm">
          <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-coral text-xs font-black text-[#2a0f10]">!</span>
          <p>
            <strong className="text-coral">Ops:</strong> {shownError}
          </p>
        </div>
      )}

      {pattern && <PatternCard p={pattern} />}

      {note && (
        <blockquote className="rise mx-auto mt-14 max-w-3xl text-center">
          <p className="display text-lilac text-[clamp(1.4rem,2.6vw,2.2rem)]">“{note}”</p>
        </blockquote>
      )}

      {items.length > 0 && (
        <div className="mt-12 flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
          <h2 className="kicker text-lilac text-xl">{meta.journey ? `Viagem: ${meta.journey.from} → ${meta.journey.to ?? "fora da bolha"}` : "Sua lista"}</h2>
          <span className="text-xs font-semibold text-white/45">{items.length} músicas · % = chance de você curtir</span>
          {meta.experiment && (
            <p className="basis-full text-xs text-white/45" data-testid="experiment-note">
              Esta lista mistura duas formas de escolher ({meta.experiment.name === "ia_vs_modelo" ? "a IA e o modelo" : "pesos aprendidos e pesos fixos"}) pra medir qual acerta mais com você. O placar fica em Precisão.
            </p>
          )}
          {items.some((i) => i.traits?.length) && <p className="basis-full text-xs text-white/45">Toque num motivo pra pedir mais ou menos daquilo.</p>}
        </div>
      )}
      {steerNote && (
        <p role="status" className="mt-3 text-sm font-semibold text-lilac" data-testid="steer-note">
          {steerNote}
        </p>
      )}

      <ol className="mt-3">
        {items.map((it, i) => {
          const f = feedback[it.recommendationId] ?? {};
          const dim = f.thumb === -1 || f.known;
          const isPlaying = current?.trackId === it.trackId;
          return (
            <li
              key={it.recommendationId}
              data-rec={it.recommendationId}
              className={`rise rec-row group/row relative items-start border-t py-4 md:py-5 [&>*]:transition-opacity [&>*]:duration-300 ${i === items.length - 1 ? "border-b" : ""} ${isPlaying ? "border-white" : "border-white/20"} ${dim ? "[&>*]:opacity-40" : ""}`}
              style={{ "--i": Math.min(i, 12), "--step": "0.045s" } as CSSProperties}
            >
              <input
                type="checkbox"
                className="mt-[22px] h-4 w-4 shrink-0 [grid-area:check]"
                checked={selected.has(it.recommendationId)}
                onChange={(e) => setSelected((s) => (e.target.checked ? new Set([...s, it.recommendationId]) : new Set([...s].filter((x) => x !== it.recommendationId))))}
                aria-label={`Incluir ${it.name} na playlist`}
              />
              <span className="mt-5 hidden w-6 shrink-0 text-right text-lg font-bold tabular-nums text-white/85 [grid-area:num] md:block">{i + 1}</span>
              <button className="group relative shrink-0 [grid-area:cover]" onClick={() => play(it)} aria-label={`Tocar ${it.name}`}>
                {it.albumImageUrl ? (
                  <img src={it.albumImageUrl} alt="" className="h-16 w-16 rounded-md object-cover shadow-lg md:h-[72px] md:w-[72px]" />
                ) : (
                  <div className="h-16 w-16 rounded-md bg-surface-2 md:h-[72px] md:w-[72px]" />
                )}
                <span className={`absolute inset-0 grid place-items-center rounded-md bg-black/55 transition-opacity ${isPlaying ? "opacity-100" : "opacity-0 group-hover:opacity-100"}`}>
                  {isPlaying ? (
                    <span className="flex h-5 items-end gap-[3px]" aria-hidden>
                      {[0, 1, 2].map((b) => (
                        <span key={b} className="w-[4px] origin-bottom animate-[eq_0.9s_ease-in-out_infinite] rounded-sm bg-white" style={{ animationDelay: `${b * 0.18}s`, height: "100%" }} />
                      ))}
                    </span>
                  ) : (
                    <svg width="22" height="22" viewBox="0 0 24 24" fill="#fff" aria-hidden>
                      <path d="M7 4.5v15l13-7.5z" />
                    </svg>
                  )}
                </span>
              </button>
              <div className="min-w-0 [grid-area:text]">
                <div className="kicker truncate text-[clamp(1.05rem,1.6vw,1.4rem)] leading-tight">{it.name}</div>
                <div className="mt-0.5 truncate text-sm font-semibold text-white/60">
                  {it.artists.join(", ")}
                  {it.releaseYear ? ` · ${it.releaseYear}` : ""}
                  {it.clusterName && <span className="font-medium text-white/40"> · {it.clusterName}</span>}
                </div>
              </div>
              {/* o porquê: no celular, ocupa também o espaço embaixo da porcentagem */}
              <div className="min-w-0 [grid-area:more]">
                <p className="mt-2 text-sm leading-relaxed text-white/80">{it.reason}</p>
                <TraitChips traits={it.traits ?? []} steers={steers} onSteer={steer} />
                {(it.hypothesis || f.known) && (
                  <div className="mt-2.5 flex flex-wrap gap-2 text-xs">
                    {it.hypothesis && (
                      <span className="rounded-full border border-lilac/40 px-2.5 py-1 font-semibold text-lilac" title={it.hypothesis.statement || it.hypothesis.id}>
                        Testando uma hipótese{it.hypothesis.statement ? `: ${it.hypothesis.statement}` : ""}
                      </span>
                    )}
                    {f.known && <span className="rounded-full bg-white/10 px-2.5 py-1 font-semibold">já conhecia</span>}
                  </div>
                )}
              </div>
              <div className="pl-1 text-right [grid-area:pct]">
                <MatchRing pct={it.predictedPct} />
              </div>
              {/* no celular, embaixo do texto; no computador, embaixo da porcentagem */}
              <div className="mt-3 flex items-center gap-1.5 [grid-area:act] md:justify-end">
                <button
                  className={`icon-btn !h-9 !w-9 ${f.thumb === 1 ? "!border-lilac !bg-lilac !text-accent-ink" : ""}`}
                  onClick={() => thumb(it, 1)}
                  aria-label="Gostei"
                  aria-pressed={f.thumb === 1}
                >
                  <Thumb />
                </button>
                <button
                  className={`icon-btn !h-9 !w-9 ${f.thumb === -1 ? "!border-coral !bg-coral !text-[#2a0f10]" : ""}`}
                  onClick={() => thumb(it, -1)}
                  aria-label="Não gostei"
                  aria-pressed={f.thumb === -1}
                >
                  <Thumb down />
                </button>
                <button className="chip !px-3 !py-1.5 !text-xs" onClick={() => known(it)} disabled={f.known}>
                  Já conheço
                </button>
              </div>
            </li>
          );
        })}
      </ol>

      <SciencePanel s={score} />

      {items.length === 0 && !busy && (
        <div className="rise d3 mt-20 text-center">
          <p className="display text-lilac text-[clamp(1.6rem,3vw,2.6rem)]">Sua próxima lista está a um clique.</p>
          <p className="mt-3 text-white/60">Escolha um modo aí em cima e gere.</p>
        </div>
      )}

      <div className={`bar-in fixed inset-x-0 bottom-0 z-40 px-3 pb-[max(1rem,env(safe-area-inset-bottom))] md:block md:px-6 md:pb-6 ${!current && !items.length ? "hidden" : ""}`}>
        {/* esmaece o conteúdo que passa por trás da barra */}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 -z-10 h-[150%] bg-gradient-to-t from-[#111] via-[#111111d0] to-transparent" aria-hidden />
        <div className="panel mx-auto flex max-w-6xl flex-wrap items-center gap-3 !rounded-[22px] !border-white/15 !bg-[#161616] p-2.5 shadow-[0_20px_60px_-10px_#000] md:flex-nowrap md:gap-4 md:p-3">
          <div className={`min-w-0 flex-1 basis-full md:block md:basis-auto ${current ? "" : "hidden"}`}>
            <SpotifyPlayer current={current} onListen={onListen} onEnded={playNext} />
          </div>
          {items.length > 0 && (
            <div className="flex w-full shrink-0 items-center gap-2 md:w-auto">
              {saved ? (
                <a href={saved} target="_blank" rel="noreferrer" className="btn btn-primary w-full md:w-auto">
                  Abrir no Spotify ↗
                </a>
              ) : (
                <>
                  <input
                    value={playlistName}
                    onChange={(e) => setPlaylistName(e.target.value)}
                    placeholder="Nome da playlist"
                    className="field !w-full !rounded-full !py-2.5 text-sm md:!w-56"
                    aria-label="Nome da playlist"
                  />
                  <button className="btn btn-primary shrink-0" onClick={save} disabled={saving || selected.size === 0}>
                    {saving ? "Salvando…" : `Salvar ${selected.size} no Spotify`}
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function Thumb({ down = false }: { down?: boolean }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      style={down ? { transform: "rotate(180deg)" } : undefined}
    >
      <path d="M7 10v11H4V10zM7 10l4-8c1.7 0 3 1.3 3 3v4h5.2c1.3 0 2.2 1.2 1.9 2.4l-1.9 8c-.2.9-1 1.6-1.9 1.6H7" />
    </svg>
  );
}

/** Escolhe o objeto da carta pelo tema (jogo → controle, amor → coração…). */
function holoFor(p: Pattern): HoloKind {
  const t = `${p.theme ?? ""} ${p.purpose ?? ""} ${p.name} ${p.tags.join(" ")}`.toLowerCase();
  if (/jog|game|gaming|gamer|video ?game/.test(t)) return "pad";
  if (/amor|roman|paix|sofr|love|coração/.test(t)) return "heart";
  if (/dorm|sono|sleep|relax|chill|calm|lo-?fi|estud|study|foco/.test(t)) return "vinyl";
  if (/festa|party|treino|academia|workout|energia|corr/.test(t)) return "spark";
  return "note";
}

/** "O padrão que encontrei": o que define a playlist (ou o lado), medido e nas palavras da IA. */
function PatternCard({ p }: { p: Pattern }) {
  const has = p.theme || p.rules.length || p.traits.length;
  const title = p.purpose || p.theme || p.name;
  return (
    <section className="rise mt-10 grid items-center gap-8 md:grid-cols-[minmax(0,300px)_1fr] md:gap-12" aria-label="O padrão que encontrei">
      <div className="mx-auto w-[min(260px,70vw)] md:w-full">
        <div className="tilt">
          <TradingCard
            rank="#1"
            title={title.length > 22 ? `${title.slice(0, 21)}…` : title}
            art={<HoloShape kind={holoFor(p)} className="block" style={{ width: "66%", height: "auto", aspectRatio: "1" }} />}
            stats={[
              { label: "Faixas", value: String(p.size) },
              { label: "Confiança", value: p.confidence != null ? `${Math.round(p.confidence * 100)}%` : "—" },
            ]}
            edge={p.kind === "playlist" ? "Padrão da playlist" : "Padrão do seu lado"}
            footer={p.name}
          />
        </div>
      </div>
      <div>
        <p className="kicker text-white/75">
          O padrão que encontrei {p.kind === "playlist" ? "na playlist" : "nesse lado"} “{p.name}” · {p.size} faixas
        </p>
        {p.theme ? (
          <h2 className="display mt-3 text-lilac text-[clamp(1.8rem,3.4vw,3rem)]">
            {p.theme}
            {p.purpose && <span className="block pt-1 text-[0.55em] text-white/70">{p.purpose}</span>}
          </h2>
        ) : (
          !has && <p className="mt-3 text-white/70">Nenhum padrão forte além do estilo geral: segui o clima e o gênero das faixas.</p>
        )}
        {p.rules.length > 0 && (
          <ol className="mt-5">
            {p.rules.map((r, i) => (
              <li key={r} className={`flex gap-4 border-t border-white/25 py-2.5 text-sm ${i === p.rules.length - 1 ? "border-b" : ""}`}>
                <span className="w-4 shrink-0 text-right font-bold text-white/60">{i + 1}</span>
                <span className="font-semibold text-white/90">{r}</span>
              </li>
            ))}
          </ol>
        )}
        {(p.traits.length > 0 || p.avoid.length > 0) && (
          <div className="mt-4 flex flex-wrap gap-2 text-xs">
            {p.traits.map((t) => (
              <span key={t} className="chip !cursor-default">
                {t}
              </span>
            ))}
            {p.avoid.map((t) => (
              <span key={t} className="chip !cursor-default opacity-60">
                sem {t}
              </span>
            ))}
          </div>
        )}
        {p.tags.length > 0 && <p className="mt-4 text-xs text-white/50">Também garimpei por: {p.tags.join(", ")}.</p>}
      </div>
    </section>
  );
}

/** Lê ?playlist=<id> (os avisos de "Playlist nova" levam pra cá). Isolado no Suspense: o resto da página continua pré-renderizado. */
function PlaylistLink({ onPick }: { onPick: (id: string) => void }) {
  const id = useSearchParams().get("playlist");
  useEffect(() => {
    if (id !== null) onPick(id);
  }, [id, onPick]);
  return null;
}
