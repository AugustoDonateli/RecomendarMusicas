"use client";

// Modo deslizar: uma música por vez, com a prévia tocando. Direita = curti, esquerda = não.
// Cada gesto é um sinal pro modelo; no fim dá pra salvar as curtidas no Spotify.

import { useCallback, useEffect, useRef, useState, type CSSProperties, type PointerEvent as RPointerEvent } from "react";
import { runJob, sendJson } from "@/components/client";
import { DiscoverTabs } from "@/components/DiscoverTabs";
import { useBackdrop } from "@/components/fx/Backdrop";
import { previewUrl, usePreview } from "@/components/preview";
import { Ring } from "@/components/progress/ProgressUi";
import { useProgress } from "@/components/progress/store";
import Link from "next/link";

type Card = {
  recommendationId: string;
  trackId: string;
  name: string;
  artists: string[];
  albumImageUrl: string | null;
  releaseYear: number | null;
  predictedPct: number;
  reason: string;
  clusterName: string | null;
};
type Verdict = "right" | "left" | "known";

const DECK = 20;
const THRESHOLD = 110;

const send = (type: string, c: Card, meta: Record<string, unknown>) =>
  sendJson("/api/events", { type, trackId: c.trackId, recommendationId: c.recommendationId, meta: { via: "swipe", ...meta } }).catch(() => {});

export function Swipe() {
  const [phase, setPhase] = useState<"intro" | "loading" | "swiping" | "done">("intro");
  const [progress, setProgress] = useState({ message: "", pct: 0 });
  const [deck, setDeck] = useState<Card[]>([]);
  const [idx, setIdx] = useState(0);
  const [liked, setLiked] = useState<Card[]>([]);
  const [drag, setDrag] = useState({ x: 0, y: 0, active: false });
  const [fly, setFly] = useState<Verdict | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const start = useRef<{ x: number; y: number; t: number } | null>(null);
  const { state: pv, play, stop, toggle, unlock, heardMs } = usePreview();
  const top = phase === "swiping" ? deck[idx] : undefined;
  // Enquanto o gosto ainda está sendo mapeado, o baralho esperaria a análise (e montaria um modelo pela metade).
  const waiting = useProgress((s) => (s.me && !s.modelReady ? { pct: s.analysis?.readyPct ?? null, eta: s.analysis?.eta ?? null } : null));

  useBackdrop(phase === "loading" ? { mix: [0, 0.85, 0], energy: 0.75, speed: 1.5 } : { mix: [0.55, 0, 0], seed: 21, energy: 0.45 });

  // A carta de cima toca sozinha; a próxima já vai buscando a prévia.
  useEffect(() => {
    if (!top) return;
    play(top.trackId);
    const next = deck[idx + 1];
    if (next) previewUrl(next.trackId);
  }, [top, deck, idx, play]);
  useEffect(() => {
    if (phase !== "swiping") stop();
  }, [phase, stop]);

  const load = async (far: boolean) => {
    unlock();
    setError(null);
    setSaved(null);
    setPhase("loading");
    setProgress({ message: "Começando…", pct: 1 });
    try {
      const result = await runJob<{ items: Card[] }>("/api/recommend", far ? { mode: "random", distance: 6, count: DECK, origin: "swipe" } : { mode: "style", count: DECK, origin: "swipe" }, (job, offline) =>
        setProgress({ message: offline ? "Sem conexão: tentando de novo…" : job.progress.message, pct: job.progress.pct }),
      );
      const got = result?.items ?? [];
      if (!got.length) throw new Error("Não achei novidades agora. Tente de novo daqui a pouco.");
      got.slice(0, 3).forEach((c) => previewUrl(c.trackId));
      setDeck(got);
      setIdx(0);
      setLiked([]);
      setPhase("swiping");
    } catch (e) {
      setError((e as Error).message);
      setPhase("intro");
    }
  };

  const decide = useCallback(
    (v: Verdict) => {
      const c = deck[idx];
      if (!c || fly) return;
      const heard = heardMs();
      if (v === "right") {
        send("swipe_right", c, { heardMs: heard });
        setLiked((l) => [...l, c]);
      } else if (v === "left") send("swipe_left", c, { heardMs: heard });
      else send("known", c, { heardMs: heard });
      setFly(v);
      setTimeout(
        () => {
          setFly(null);
          setDrag({ x: 0, y: 0, active: false });
          if (idx + 1 >= deck.length) setPhase("done");
          setIdx((i) => i + 1);
        },
        window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 60 : 280,
      );
    },
    [deck, idx, fly, heardMs],
  );

  // Teclado: ← não, → curti, ↑ já conheço, espaço pausa.
  useEffect(() => {
    if (phase !== "swiping") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLElement && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
      if (e.key === "ArrowRight") decide("right");
      else if (e.key === "ArrowLeft") decide("left");
      else if (e.key === "ArrowUp") decide("known");
      else if (e.key === " ") {
        e.preventDefault();
        toggle();
      } else return;
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phase, decide, toggle]);

  const onDown = (e: RPointerEvent<HTMLDivElement>) => {
    if (fly) return;
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    start.current = { x: e.clientX, y: e.clientY, t: performance.now() };
    setDrag({ x: 0, y: 0, active: true });
  };
  const onMove = (e: RPointerEvent<HTMLDivElement>) => {
    if (!start.current) return;
    setDrag({ x: e.clientX - start.current.x, y: e.clientY - start.current.y, active: true });
  };
  const onUp = (e: RPointerEvent<HTMLDivElement>) => {
    const s = start.current;
    start.current = null;
    if (!s) return;
    const dx = e.clientX - s.x;
    const dy = e.clientY - s.y;
    const v = Math.abs(dx) / Math.max(1, performance.now() - s.t); // px/ms
    if (Math.abs(dx) > THRESHOLD || (Math.abs(dx) > 40 && v > 0.6)) decide(dx > 0 ? "right" : "left");
    else if (dy < -THRESHOLD && Math.abs(dx) < 60) decide("known");
    else if (Math.abs(dx) < 6 && Math.abs(dy) < 6) {
      setDrag({ x: 0, y: 0, active: false });
      toggle(); // toque simples: pausa/volta
    } else setDrag({ x: 0, y: 0, active: false });
  };

  const saveLiked = async () => {
    if (!liked.length) return;
    setSaving(true);
    try {
      const r = await sendJson<{ url: string }>("/api/playlist", {
        name: `Curti deslizando · ${new Date().toLocaleDateString("pt-BR")}`,
        tracks: liked.map((c) => ({ trackId: c.trackId, recommendationId: c.recommendationId })),
      });
      setSaved(r.url);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const topStyle = (): CSSProperties => {
    if (fly === "right") return { transform: "translate(130vw, -6vh) rotate(28deg)", transition: "transform .28s var(--ease-out, ease-out)" };
    if (fly === "left") return { transform: "translate(-130vw, -6vh) rotate(-28deg)", transition: "transform .28s var(--ease-out, ease-out)" };
    if (fly === "known") return { transform: "translateY(-120vh)", transition: "transform .28s var(--ease-out, ease-out)" };
    return { transform: `translate(${drag.x}px, ${drag.y * 0.25}px) rotate(${drag.x / 18}deg)`, transition: drag.active ? "none" : "transform .35s cubic-bezier(.16,1,.3,1)" };
  };
  const lean = fly === "right" ? 1 : fly === "left" ? -1 : Math.max(-1, Math.min(1, drag.x / THRESHOLD));

  return (
    <div className="mx-auto w-full max-w-6xl px-6 pb-24 pt-6">
      <DiscoverTabs current="/descobrir/deslizar" />

      {phase === "intro" && (
        <div className="grid min-h-[60vh] items-center gap-10 md:grid-cols-[1.1fr_1fr]">
          <header className="rise">
            <p className="kicker text-lg text-lilac">Modo deslizar</p>
            <h1 className="display mt-2 text-[clamp(2.4rem,5.4vw,4.6rem)]">Ouviu, decidiu.</h1>
            <p className="mt-4 max-w-xl text-white/70">
              {DECK} músicas, uma de cada vez, com a prévia já tocando. Arraste pra direita se curtiu, pra esquerda se não. Pra cima se você já conhece. Cada decisão ensina o modelo na hora.
            </p>
            {waiting ? (
              <div className="mt-8 flex max-w-xl items-center gap-4 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
                <Ring pct={waiting.pct ?? 0} size={46} stroke={4} />
                <div className="text-sm text-white/70">
                  <p className="font-medium text-white">O baralho abre assim que seu gosto estiver mapeado.</p>
                  <p className="mt-1">
                    Falta pouco.{" "}
                    <Link href="/importar" className="text-lilac underline-offset-4 hover:underline">
                      Responder &quot;isso ainda é você?&quot; enquanto isso
                    </Link>
                  </p>
                </div>
              </div>
            ) : (
              <div className="mt-8 flex flex-wrap gap-3">
                <button className="btn btn-primary !px-8 !py-4 !text-base" onClick={() => load(false)}>
                  Começar
                </button>
                <button className="btn btn-ghost !px-6 !py-4 !text-base" onClick={() => load(true)}>
                  Mais longe da bolha
                </button>
              </div>
            )}
            <p className="mt-5 text-xs text-white/45">No computador: ← não · → curti · ↑ já conheço · espaço pausa.</p>
            {error && (
              <p role="alert" className="mt-5 text-sm text-coral">
                {error}
              </p>
            )}
          </header>
          <div className="rise d2 relative mx-auto hidden aspect-[4/5] w-[min(78vw,340px)] md:block" aria-hidden>
            <div className="absolute inset-0 rotate-[-8deg] rounded-[28px] border border-white/10 bg-[#141414]" />
            <div className="absolute inset-0 rotate-[5deg] rounded-[28px] border border-white/10 bg-[#171717]" />
            <div className="sheen absolute inset-0 grid place-items-center rounded-[28px] border border-white/15 bg-[radial-gradient(circle_at_50%_35%,#2b2550,#101014_70%)]">
              <span className="kicker text-[4.5rem] leading-none text-lilac">← →</span>
            </div>
          </div>
        </div>
      )}

      {phase === "loading" && (
        <div className="grid min-h-[60vh] place-items-center text-center">
          <div className="w-full max-w-md">
            <p className="kicker animate-pulse text-xl text-lilac">Garimpando…</p>
            <p aria-live="polite" className="mt-3 text-sm text-white/65">
              {progress.message}
            </p>
            <div className="mt-5 h-1.5 overflow-hidden rounded-full bg-white/10">
              <div className="h-full rounded-full bg-lilac transition-[width] duration-700" style={{ width: `${Math.max(3, progress.pct)}%` }} />
            </div>
          </div>
        </div>
      )}

      {phase === "swiping" && top && (
        <div className="mx-auto flex max-w-md flex-col items-center">
          <div className="mb-4 flex w-full items-center justify-between text-sm text-white/55">
            <span className="tabular-nums">
              {idx + 1} / {deck.length}
            </span>
            <span>
              {liked.length} curtida{liked.length === 1 ? "" : "s"}
            </span>
          </div>

          <div className="relative aspect-[4/5] w-[min(86vw,400px)] select-none">
            {deck.slice(idx + 1, idx + 3).map((c, i) => (
              <div
                key={c.recommendationId}
                aria-hidden
                className="absolute inset-0 overflow-hidden rounded-[28px] border border-white/10 bg-[#141414] transition-transform duration-300"
                style={{ transform: `translateY(${(i + 1) * 12}px) scale(${1 - (i + 1) * 0.05})`, zIndex: 2 - i, opacity: 1 - i * 0.35 }}
              >
                {c.albumImageUrl && <img src={c.albumImageUrl} alt="" className="h-full w-full object-cover opacity-40" />}
              </div>
            ))}

            <div
              key={top.recommendationId}
              role="group"
              aria-roledescription="carta"
              aria-label={`${top.name}, de ${top.artists.join(", ")}`}
              className="absolute inset-0 z-10 cursor-grab touch-none overflow-hidden rounded-[28px] border border-white/15 bg-[#121212] shadow-[0_40px_90px_-30px_#000] active:cursor-grabbing"
              style={topStyle()}
              onPointerDown={onDown}
              onPointerMove={onMove}
              onPointerUp={onUp}
              onPointerCancel={() => {
                start.current = null;
                setDrag({ x: 0, y: 0, active: false });
              }}
            >
              {top.albumImageUrl ? (
                <img src={top.albumImageUrl} alt="" draggable={false} className="h-full w-full object-cover" />
              ) : (
                <div className="h-full w-full bg-[radial-gradient(circle_at_50%_35%,#2b2550,#101014_70%)]" />
              )}
              <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black via-black/40 to-transparent" />

              {/* carimbos */}
              <span className="kicker pointer-events-none absolute left-5 top-6 -rotate-12 rounded-xl border-[3px] border-lilac px-3 py-1 text-3xl text-lilac" style={{ opacity: Math.max(0, lean) }}>
                Curti
              </span>
              <span className="kicker pointer-events-none absolute right-5 top-6 rotate-12 rounded-xl border-[3px] border-coral px-3 py-1 text-3xl text-coral" style={{ opacity: Math.max(0, -lean) }}>
                Não
              </span>

              <div className="pointer-events-none absolute inset-x-0 bottom-0 p-6">
                <div className="mb-3 flex items-center gap-2">
                  <span className="rounded-full bg-lilac px-2.5 py-0.5 text-xs font-bold text-black">{top.predictedPct}% de chance</span>
                  {top.releaseYear && <span className="rounded-full bg-white/15 px-2.5 py-0.5 text-xs font-bold">{top.releaseYear}</span>}
                </div>
                <h2 className="display-std text-[1.8rem] text-balance">{top.name}</h2>
                <p className="mt-1 truncate font-semibold text-white/80">{top.artists.join(", ")}</p>
                {top.reason && <p className="mt-3 line-clamp-2 text-sm text-white/65">{top.reason}</p>}
              </div>

              {/* progresso da prévia */}
              <div className="pointer-events-none absolute inset-x-0 top-0 h-1 bg-white/10">
                <div className="h-full bg-white/80 transition-[width] duration-300 ease-linear" style={{ width: `${pv.progress * 100}%` }} />
              </div>
            </div>
          </div>

          <p aria-live="polite" className="mt-4 h-5 text-xs text-white/50">
            {pv.missing ? "Sem prévia pra essa. Vai pelo instinto (ou abra no Spotify)." : pv.playing ? "Tocando a prévia · toque na carta pra pausar" : "Toque na carta pra tocar"}
          </p>

          <div className="mt-4 flex items-center gap-4">
            <button className="icon-btn !h-16 !w-16 !border-coral/40 !text-coral" aria-label="Não curti" onClick={() => decide("left")}>
              <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden>
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
            <button className="chip !px-4 !py-2 !text-xs" onClick={() => decide("known")}>
              Já conheço
            </button>
            <button className="icon-btn !h-16 !w-16 !border-lilac/50 !text-lilac" aria-label="Curti" onClick={() => decide("right")}>
              <svg width="26" height="26" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
                <path d="M12 21s-7.5-4.6-9.5-9.2C1.2 8.6 3.3 5 6.8 5c2 0 3.5 1.1 4.2 2.4h2C13.7 6.1 15.2 5 17.2 5c3.5 0 5.6 3.6 4.3 6.8C19.5 16.4 12 21 12 21z" />
              </svg>
            </button>
          </div>
          <a
            href={`https://open.spotify.com/track/${top.trackId}`}
            target="_blank"
            rel="noreferrer"
            className="mt-5 text-xs font-semibold text-white/45 underline-offset-4 hover:text-white hover:underline"
          >
            Abrir a música inteira no Spotify
          </a>
        </div>
      )}

      {phase === "done" && (
        <div className="mx-auto max-w-2xl">
          <header className="rise">
            <p className="kicker text-lg text-lilac">Fim do monte</p>
            <h1 className="display mt-2 text-[clamp(2.2rem,5vw,4rem)]">
              Você curtiu {liked.length} de {deck.length}.
            </h1>
            <p className="mt-3 text-white/70">Cada decisão já foi pro modelo. A próxima rodada vem mais afiada.</p>
          </header>
          {liked.length > 0 && (
            <ol className="mt-8 divide-y divide-white/10 border-y border-white/10">
              {liked.map((c, i) => (
                <li key={c.recommendationId} className="rise flex items-center gap-4 py-3" style={{ "--i": i, "--step": "0.06s" } as CSSProperties}>
                  {c.albumImageUrl ? <img src={c.albumImageUrl} alt="" className="h-12 w-12 rounded-lg object-cover" /> : <span className="h-12 w-12 rounded-lg bg-white/10" />}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{c.name}</span>
                    <span className="block truncate text-sm text-white/60">{c.artists.join(", ")}</span>
                  </span>
                  <span className="text-sm font-bold text-lilac">{c.predictedPct}%</span>
                </li>
              ))}
            </ol>
          )}
          <div className="mt-8 flex flex-wrap gap-3">
            {liked.length > 0 &&
              (saved ? (
                <a href={saved} target="_blank" rel="noreferrer" className="btn btn-lilac !px-6 !py-3.5">
                  Abrir no Spotify
                </a>
              ) : (
                <button className="btn btn-primary !px-6 !py-3.5" disabled={saving} onClick={saveLiked}>
                  {saving ? "Salvando…" : "Salvar as curtidas no Spotify"}
                </button>
              ))}
            <button className="btn btn-ghost !px-6 !py-3.5" onClick={() => load(false)}>
              Mais {DECK}
            </button>
          </div>
          {error && (
            <p role="alert" className="mt-5 text-sm text-coral">
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
