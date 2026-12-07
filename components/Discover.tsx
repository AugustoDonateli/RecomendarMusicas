"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { beaconEvents, getJson, sendJson, streamNdjson, type Me } from "@/components/client";
import { SpotifyPlayer, type ListenResult, type NowPlaying } from "@/components/SpotifyPlayer";
import { listenSignal } from "@/lib/pipeline/signals";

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
};
type Mode = "style" | "track" | "playlist" | "random" | "surprise";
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
];

const send = (type: string, trackId: string, recommendationId?: string | null, meta?: Record<string, unknown>) =>
  sendJson("/api/events", { type, trackId, recommendationId: recommendationId ?? null, meta }).catch(() => {});

export function Discover() {
  const router = useRouter();
  const [me, setMe] = useState<Me | null>(null);
  const [mode, setMode] = useState<Mode>("style");
  const [clusterId, setClusterId] = useState<string | null>(null);
  const [playlistId, setPlaylistId] = useState<string>("");
  const [distance, setDistance] = useState(5);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [seedTrack, setSeedTrack] = useState<SearchHit | null>(null);

  const [items, setItems] = useState<RecItem[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const [pattern, setPattern] = useState<Pattern | null>(null);
  const [progress, setProgress] = useState<{ message: string; pct: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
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

  useEffect(() => {
    getJson<Me>("/api/me")
      .then((m) => {
        setMe(m);
        if (!m.user.importedAt) router.push("/importar");
        if (m.playlists[0]) setPlaylistId(m.playlists[0].id);
        // Veio do "Recomendar desse lado" (página DNA)?
        const lado = new URLSearchParams(window.location.search).get("lado");
        if (lado && m.clusters.some((c) => c.id === lado)) {
          setMode("style");
          setClusterId(lado);
        }
      })
      .catch((e) => setError(e.message));
    getJson<{ items?: RecItem[]; batch: { note: string | null; pattern?: Pattern | null } | null }>("/api/recommend")
      .then((r) => {
        if (r.items?.length) {
          setItems(r.items);
          setNote(r.batch?.note ?? null);
          setPattern(r.batch?.pattern ?? null);
          setSelected(new Set(r.items.map((i) => i.recommendationId)));
          setPlaylistName(`Descobertas · ${new Date().toLocaleDateString("pt-BR")}`);
        }
      })
      .catch(() => {});
  }, [router]);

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
    setNote(null);
    setPattern(null);
    setProgress({ message: "Começando…", pct: 1 });
    const body: Record<string, unknown> = { mode };
    if (mode === "style") body.clusterId = clusterId;
    if (mode === "track") {
      if (!seedTrack) {
        setError("Escolha uma música primeiro.");
        setProgress(null);
        return;
      }
      body.trackId = seedTrack.id;
    }
    if (mode === "playlist") body.playlistId = playlistId;
    if (mode === "random") body.distance = distance;
    try {
      await streamNdjson("/api/recommend", body, (m) => {
        if (m.type === "progress") setProgress({ message: String(m.message), pct: Number(m.pct) });
        if (m.type === "result") {
          const list = m.items as RecItem[];
          setItems(list);
          setNote((m.note as string | null) ?? null);
          setPattern((m.pattern as Pattern | null) ?? null);
          setFeedback({});
          setSelected(new Set(list.map((i) => i.recommendationId)));
          const label = MODES.find((x) => x.id === mode)?.label ?? "Descobertas";
          setPlaylistName(`${mode === "track" && seedTrack ? `Tipo “${seedTrack.name}”` : label} · ${new Date().toLocaleDateString("pt-BR")}`);
        }
      });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setProgress(null);
    }
  };

  const setFb = (id: string, patch: Feedback) => setFeedback((f) => ({ ...f, [id]: { ...f[id], ...patch } }));

  const play = (it: RecItem) => {
    setCurrent({ trackId: it.trackId, recommendationId: it.recommendationId, name: it.name, artists: it.artists });
    setFb(it.recommendationId, { played: true });
  };

  const onListen = useCallback((r: ListenResult) => {
    if (r.listenedMs < 2000 && !r.ended) return; // trocou rápido demais: não conta
    const type = r.ended ? "complete" : listenSignal(r.listenedMs, r.durationMs);
    send(type, r.trackId, r.recommendationId, { listenedMs: r.listenedMs, durationMs: r.durationMs, preview: r.durationMs > 0 && r.durationMs <= 31000 });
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

  const hint = MODES.find((m) => m.id === mode)?.hint;
  const busy = progress !== null;

  return (
    <div className="py-10">
      <h1 className="text-3xl font-bold tracking-tight">Descobrir</h1>
      <p className="text-muted mt-1">Cada lista aprende com a anterior. Ouça, pule, salve: o site percebe.</p>

      <section className="card p-5 mt-6">
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Modo">
          {MODES.map((m) => (
            <button key={m.id} role="tab" aria-selected={mode === m.id} className="chip" onClick={() => setMode(m.id)}>
              {m.label}
            </button>
          ))}
        </div>
        <p className="text-sm text-muted mt-3">{hint}</p>

        <div className="mt-4">
          {mode === "style" && me && me.clusters.length > 0 && (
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
          )}

          {mode === "track" && (
            <div className="max-w-xl">
              {seedTrack ? (
                <div className="flex items-center gap-3">
                  {seedTrack.image && <img src={seedTrack.image} alt="" className="w-12 h-12 rounded" />}
                  <div className="flex-1">
                    <div className="font-medium">{seedTrack.name}</div>
                    <div className="text-sm text-muted">{seedTrack.artists.join(", ")}</div>
                  </div>
                  <button className="btn btn-ghost !py-1.5" onClick={() => setSeedTrack(null)}>
                    Trocar
                  </button>
                </div>
              ) : (
                <>
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Busque uma música ou artista…"
                    className="w-full bg-surface-2 border border-line rounded-xl px-4 py-2.5 outline-none focus:border-accent"
                    aria-label="Buscar música"
                  />
                  {visibleHits.length > 0 && (
                    <ul className="mt-2 card divide-y divide-line overflow-hidden">
                      {visibleHits.map((h) => (
                        <li key={h.id}>
                          <button className="w-full flex items-center gap-3 p-2.5 text-left hover:bg-surface-2" onClick={() => (setSeedTrack(h), setHits([]), setQuery(""))}>
                            {h.image && <img src={h.image} alt="" className="w-10 h-10 rounded" />}
                            <span>
                              <span className="block">{h.name}</span>
                              <span className="text-sm text-muted">
                                {h.artists.join(", ")}
                                {h.year ? ` · ${h.year}` : ""}
                              </span>
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              )}
            </div>
          )}

          {mode === "playlist" &&
            (me?.playlists.length ? (
              <select value={playlistId} onChange={(e) => setPlaylistId(e.target.value)} className="bg-surface-2 border border-line rounded-xl px-4 py-2.5" aria-label="Playlist">
                {me.playlists.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.tracks})
                  </option>
                ))}
              </select>
            ) : (
              <p className="text-sm text-muted">Nenhuma playlist sua foi importada (o Spotify só mostra as que você criou ou as colaborativas).</p>
            ))}

          {mode === "random" && (
            <label className="block max-w-md">
              <span className="text-sm">
                Distância do seu gosto: <strong className="tabular-nums">{distance}</strong>/10 <span className="text-muted">({distance <= 3 ? "bem perto" : distance <= 6 ? "vizinhança" : distance <= 8 ? "fora da bolha" : "bem longe"})</span>
              </span>
              <input type="range" min={1} max={10} value={distance} onChange={(e) => setDistance(Number(e.target.value))} className="w-full mt-2" />
            </label>
          )}
        </div>

        <div className="mt-5 flex items-center gap-4">
          <button className="btn btn-primary" onClick={generate} disabled={busy || (mode === "track" && !seedTrack)}>
            {busy ? "Gerando…" : items.length ? "Gerar nova lista" : "Gerar recomendações"}
          </button>
          {busy && (
            <div className="flex-1 max-w-md" aria-live="polite">
              <div className="text-sm text-muted mb-1">{progress.message}</div>
              <div className="h-1.5 rounded-full bg-surface-2 overflow-hidden">
                <div className="h-full bg-accent transition-all duration-500" style={{ width: `${progress.pct}%` }} />
              </div>
            </div>
          )}
        </div>
      </section>

      {error && (
        <div role="alert" className="card border-div-neg/50 p-4 mt-6 text-sm">
          <strong className="text-div-neg">Ops:</strong> {error}
        </div>
      )}

      {pattern && <PatternCard p={pattern} />}

      {note && <p className="mt-8 text-muted italic">“{note}”</p>}

      <ul className="mt-4 space-y-3">
        {items.map((it, i) => {
          const f = feedback[it.recommendationId] ?? {};
          const dim = f.thumb === -1 || f.known;
          const isPlaying = current?.trackId === it.trackId;
          return (
            <li
              key={it.recommendationId}
              data-rec={it.recommendationId}
              className={`card p-4 flex gap-4 items-start transition-opacity ${dim ? "opacity-45" : ""} ${isPlaying ? "border-accent/60" : ""}`}
            >
              <input
                type="checkbox"
                className="mt-6 accent-[var(--accent)]"
                checked={selected.has(it.recommendationId)}
                onChange={(e) => setSelected((s) => (e.target.checked ? new Set([...s, it.recommendationId]) : new Set([...s].filter((x) => x !== it.recommendationId))))}
                aria-label={`Incluir ${it.name} na playlist`}
              />
              <button className="relative shrink-0 group" onClick={() => play(it)} aria-label={`Tocar ${it.name}`}>
                {it.albumImageUrl ? <img src={it.albumImageUrl} alt="" className="w-16 h-16 rounded-lg object-cover" /> : <div className="w-16 h-16 rounded-lg bg-surface-2" />}
                <span className="absolute inset-0 rounded-lg bg-black/50 flex items-center justify-center text-2xl opacity-0 group-hover:opacity-100 transition-opacity">{isPlaying ? "♪" : "▶"}</span>
              </button>
              <div className="flex-1 min-w-0">
                <div className="flex items-baseline gap-2 flex-wrap">
                  <span className="text-muted text-sm tabular-nums">{i + 1}.</span>
                  <span className="font-semibold">{it.name}</span>
                  <span className="text-muted">
                    {it.artists.join(", ")}
                    {it.releaseYear ? ` · ${it.releaseYear}` : ""}
                  </span>
                </div>
                <p className="text-sm mt-1.5 leading-relaxed">{it.reason}</p>
                <div className="flex flex-wrap gap-2 mt-2 text-xs">
                  {it.clusterName && <span className="px-2 py-0.5 rounded-full bg-surface-2 text-muted">{it.clusterName}</span>}
                  {it.hypothesis && (
                    <span className="px-2 py-0.5 rounded-full bg-surface-2 text-muted" title={it.hypothesis.statement || it.hypothesis.id}>
                      🧪 testando uma hipótese{it.hypothesis.statement ? `: ${it.hypothesis.statement}` : ""}
                    </span>
                  )}
                  {f.known && <span className="px-2 py-0.5 rounded-full bg-surface-2">já conhecia</span>}
                </div>
              </div>
              <div className="flex flex-col items-end gap-2 shrink-0">
                <div className="text-right" title="Chance estimada de você curtir">
                  <div className="text-2xl font-bold tabular-nums leading-none">{it.predictedPct}%</div>
                  <div className="text-[11px] text-muted">chance de curtir</div>
                </div>
                <div className="flex gap-1">
                  <button className={`btn btn-ghost !px-2.5 !py-1 text-sm ${f.thumb === 1 ? "!bg-accent !text-accent-ink" : ""}`} onClick={() => thumb(it, 1)} aria-label="Gostei" aria-pressed={f.thumb === 1}>
                    👍
                  </button>
                  <button className={`btn btn-ghost !px-2.5 !py-1 text-sm ${f.thumb === -1 ? "!bg-div-neg !text-black" : ""}`} onClick={() => thumb(it, -1)} aria-label="Não gostei" aria-pressed={f.thumb === -1}>
                    👎
                  </button>
                  <button className="btn btn-ghost !px-2.5 !py-1 text-xs" onClick={() => known(it)} disabled={f.known}>
                    Já conheço
                  </button>
                </div>
              </div>
            </li>
          );
        })}
      </ul>

      {items.length === 0 && !busy && (
        <div className="text-center text-muted mt-16">
          <p>Escolha um modo e gere sua primeira lista.</p>
        </div>
      )}

      <div className="fixed bottom-0 left-0 right-0 z-40 border-t border-line bg-background/95 backdrop-blur">
        <div className="max-w-6xl mx-auto px-6 py-3 flex items-center gap-4">
          <div className="flex-1 min-w-0">
            <SpotifyPlayer current={current} onListen={onListen} onEnded={playNext} />
          </div>
          {items.length > 0 && (
            <div className="flex items-center gap-2 shrink-0">
              {saved ? (
                <a href={saved} target="_blank" rel="noreferrer" className="btn btn-primary">
                  Abrir no Spotify ↗
                </a>
              ) : (
                <>
                  <input
                    value={playlistName}
                    onChange={(e) => setPlaylistName(e.target.value)}
                    placeholder="Nome da playlist"
                    className="bg-surface-2 border border-line rounded-full px-4 py-2 text-sm w-56"
                    aria-label="Nome da playlist"
                  />
                  <button className="btn btn-primary" onClick={save} disabled={saving || selected.size === 0}>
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

/** "O padrão que encontrei": o que define a playlist (ou o lado), medido e nas palavras da IA. */
function PatternCard({ p }: { p: Pattern }) {
  const has = p.theme || p.rules.length || p.traits.length;
  return (
    <section className="card p-5 mt-6" aria-label="O padrão que encontrei">
      <div className="text-xs uppercase tracking-wider text-muted">
        O padrão que encontrei {p.kind === "playlist" ? "na playlist" : "nesse lado"} “{p.name}” · {p.size} faixas
      </div>
      {!has && <p className="mt-2 text-sm text-muted">Nenhum padrão forte além do estilo geral: segui o clima e o gênero das faixas.</p>}
      {p.theme && (
        <p className="mt-2 text-lg font-medium">
          {p.theme}
          {p.purpose && <span className="text-muted font-normal"> · {p.purpose}</span>}
        </p>
      )}
      {p.rules.length > 0 && (
        <ul className="mt-3 space-y-1 text-sm">
          {p.rules.map((r) => (
            <li key={r}>
              <span className="text-accent">●</span> {r}
            </li>
          ))}
        </ul>
      )}
      {(p.traits.length > 0 || p.avoid.length > 0) && (
        <div className="mt-3 flex flex-wrap gap-2 text-xs">
          {p.traits.map((t) => (
            <span key={t} className="chip !cursor-default">{t}</span>
          ))}
          {p.avoid.map((t) => (
            <span key={t} className="chip !cursor-default opacity-70">sem {t}</span>
          ))}
        </div>
      )}
      {p.tags.length > 0 && <p className="mt-3 text-xs text-muted">Também garimpei por: {p.tags.join(", ")}.</p>}
    </section>
  );
}
