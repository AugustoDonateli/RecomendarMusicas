"use client";

// Story em tela cheia: uma tela por vez, fundo que muda de clima, barra de progresso,
// "Próximo" no canto, avanço automático (segura pra pausar), teclado, rolagem e toque.
// Troca de tela vertical: a tela inteira (fundo animado junto) sobe e a próxima entra por baixo;
// ao voltar, o contrário. Os textos da tela nova entram em ordem depois que ela assenta.

import { useCallback, useEffect, useEffectEvent, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { SLIDE_MS, useBackdrop, useBackdropApi, type BackdropTarget } from "@/components/fx/Backdrop";
import { Wordmark } from "@/components/Mark";

export type SlideCtx = {
  active: boolean;
  go: (i: number) => void;
  next: () => void;
  index: number;
  count: number;
  /** A tela está saindo pra frente e pediu um tempo pra animar a saída (ver Slide.exit). */
  exiting: boolean;
  /** Quando (ms depois de montar) os textos desta tela começam a entrar. */
  stage: number;
};

export type Slide = {
  id: string;
  backdrop: BackdropTarget;
  /** Tempo na tela (ms) antes de avançar sozinho. 0 = só avança quando a pessoa pede. */
  duration?: number;
  /** Botão branco do rodapé (troca o padrão da story). null = sem botão. */
  cta?: ReactNode | null;
  content: (ctx: SlideCtx) => ReactNode;
  /** Ao avançar, segura a tela por esse tempo (ms) com ctx.exiting = true (ex.: o pacote abrindo). */
  exit?: number;
};

/** Espera antes dos textos entrarem: na primeira tela, quase nada; depois de uma troca, a tela assentar. */
const STAGE_FIRST = 150;
const STAGE_NAV = 470;
/** Toques logo depois de uma troca são ignorados (evita pular duas telas sem querer). */
const TAP_GUARD = 450;

const INTERACTIVE = "a,button,input,select,textarea,label,[role=slider],[data-interactive]";

export function Story({
  slides,
  cta,
  onExit,
  exitLabel = "Fechar",
  autoplay = true,
  initial = 0,
  top,
}: {
  slides: Slide[];
  /** Botão branco padrão do rodapé (ex.: "Entrar com Spotify"). */
  cta?: ReactNode;
  onExit?: () => void;
  exitLabel?: string;
  autoplay?: boolean;
  initial?: number;
  /** Algo no topo (ex.: aviso de configuração). */
  top?: ReactNode;
}) {
  const [index, setIndex] = useState(() => Math.min(Math.max(0, initial), slides.length - 1));
  /** A última troca: de onde veio, pra que lado, e se a tela que saiu animou a saída. */
  const [nav, setNav] = useState<{ from: number; dir: 1 | -1; key: number; held: boolean } | null>(null);
  /** A tela que sai continua na tela enquanto desliza. */
  const [outgoing, setOutgoing] = useState(false);
  /** Pra onde vai depois que a tela atual terminar de animar a saída (Slide.exit). */
  const [exitTo, setExitTo] = useState<number | null>(null);
  const exiting = exitTo != null;
  const [paused, setPaused] = useState(false);
  const [held, setHeld] = useState(false);
  const progressRef = useRef<HTMLDivElement>(null);
  const elapsed = useRef(0);
  const lock = useRef(0);
  const lastNav = useRef(0);
  const count = slides.length;
  const slide = slides[index];
  const backdrop = useBackdropApi();

  // O clima da primeira tela; depois, cada troca desliza o fundo junto (go → backdrop.slide).
  useBackdrop(nav ? null : slide.backdrop);

  // Enquanto a story está aberta, a página de trás não rola e a navegação some (o fundo vivo continua).
  useEffect(() => {
    const el = document.documentElement;
    const prev = el.style.overflow;
    el.style.overflow = "hidden";
    el.dataset.story = "1";
    return () => {
      el.style.overflow = prev;
      delete el.dataset.story;
    };
  }, []);

  const change = useCallback(
    (target: number, heldExit: boolean) => {
      const dir = target > index ? 1 : -1;
      backdrop?.slide(slides[target].backdrop, dir);
      setNav({ from: index, dir, key: Date.now(), held: heldExit });
      setOutgoing(true);
      setIndex(target);
    },
    [index, slides, backdrop],
  );
  const go = useCallback(
    (i: number) => {
      const target = Math.min(Math.max(0, i), count - 1);
      if (target === index || exiting) return;
      const hold = slides[index].exit ?? 0;
      if (target === index + 1 && hold > 0 && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) setExitTo(target);
      else change(target, false);
    },
    [count, index, slides, exiting, change],
  );
  const next = useCallback(() => go(index + 1), [go, index]);
  const prev = useCallback(() => go(index - 1), [go, index]);

  // A saída animada termina e a troca acontece.
  const finishExit = useEffectEvent(() => {
    if (exitTo == null) return;
    setExitTo(null);
    change(exitTo, true);
  });
  const exitMs = slide.exit ?? 0;
  useEffect(() => {
    if (exitTo == null) return;
    const t = setTimeout(finishExit, exitMs);
    return () => clearTimeout(t);
  }, [exitTo, exitMs]);

  // A tela que sai é desmontada quando termina de deslizar.
  useEffect(() => {
    if (!nav) return;
    lastNav.current = nav.key;
    const t = setTimeout(() => setOutgoing(false), SLIDE_MS + 60);
    return () => clearTimeout(t);
  }, [nav]);

  // Cada tela começa a contar do zero.
  useEffect(() => {
    elapsed.current = 0;
  }, [index]);

  // Avanço automático + barra de progresso (sem re-render por quadro).
  const duration = slide.duration ?? 6500;
  const auto = autoplay && duration > 0 && index < count - 1;
  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const tick = (now: number) => {
      const dt = now - last;
      last = now;
      if (auto && !paused && !held && !document.hidden && !reduced) elapsed.current += dt;
      const pct = auto ? Math.min(1, elapsed.current / duration) : 1;
      if (progressRef.current) progressRef.current.style.transform = `scaleX(${pct})`;
      if (auto && elapsed.current >= duration) {
        next();
        return;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [auto, paused, held, duration, next, index]);

  // Teclado, rolagem e toque.
  useEffect(() => {
    const step = (dir: 1 | -1) => {
      const now = Date.now();
      if (now - lock.current < 650) return;
      lock.current = now;
      if (dir === 1) next();
      else prev();
    };
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest?.("input,textarea,select")) return;
      const dir = ["ArrowRight", "ArrowDown", "PageDown", " "].includes(e.key) ? 1 : ["ArrowLeft", "ArrowUp", "PageUp"].includes(e.key) ? -1 : 0;
      if (dir) {
        if (e.key === " " && (e.target as HTMLElement)?.closest?.("button,a")) return; // espaço num botão = clicar nele
        e.preventDefault();
        step(dir);
      } else if (e.key === "Escape" && onExit) onExit();
    };
    let acc = 0;
    let accT = 0;
    const onWheel = (e: WheelEvent) => {
      const now = Date.now();
      if (now - accT > 250) acc = 0;
      accT = now;
      acc += e.deltaY;
      if (Math.abs(acc) > 70) {
        step(acc > 0 ? 1 : -1);
        acc = 0;
      }
    };
    let sy = 0,
      sx = 0;
    const onTouchStart = (e: TouchEvent) => {
      sy = e.touches[0].clientY;
      sx = e.touches[0].clientX;
    };
    const onTouchEnd = (e: TouchEvent) => {
      const dy = sy - e.changedTouches[0].clientY;
      const dx = sx - e.changedTouches[0].clientX;
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 50) return;
      if (Math.abs(dy) > Math.abs(dx)) step(dy > 0 ? 1 : -1);
      else step(dx > 0 ? 1 : -1);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("wheel", onWheel, { passive: true });
    window.addEventListener("touchstart", onTouchStart, { passive: true });
    window.addEventListener("touchend", onTouchEnd, { passive: true });
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("wheel", onWheel);
      window.removeEventListener("touchstart", onTouchStart);
      window.removeEventListener("touchend", onTouchEnd);
    };
  }, [next, prev, onExit]);

  // Toque na tela: lado esquerdo volta, o resto avança (como nas stories).
  const onStageClick = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest(INTERACTIVE)) return;
    if (Date.now() - lastNav.current < TAP_GUARD) return;
    const x = e.clientX / window.innerWidth;
    if (x < 0.28) prev();
    else next();
  };

  const footerCta = slide.cta === undefined ? cta : slide.cta;
  const stage = nav ? STAGE_NAV : STAGE_FIRST;
  const ctx = (i: number): SlideCtx => ({
    active: i === index,
    go,
    next,
    index: i,
    count,
    exiting: i === index ? exiting : !!nav?.held,
    stage,
  });
  // Na troca, as duas telas ficam no palco (sempre em ordem, pra o React não mover a que já estava).
  const shown = outgoing && nav && nav.from !== index ? [nav.from, index].sort((a, b) => a - b) : [index];
  const up = nav?.dir === 1;

  return (
    <div className="fixed inset-0 z-40 select-none overflow-hidden" aria-roledescription="story" style={{ "--step": "0.3s", "--rise": "34px", "--after": "2.35s" } as CSSProperties}>
      {/* Topo: voltar · marca · pausar/fechar */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-center justify-between px-5 pt-5 md:px-8 md:pt-7">
        <button className="icon-btn pointer-events-auto" onClick={index === 0 && onExit ? onExit : prev} aria-label={index === 0 && onExit ? exitLabel : "Voltar"} disabled={index === 0 && !onExit}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M15 18l-6-6 6-6" />
          </svg>
        </button>
        <div className="pointer-events-auto flex items-center gap-3">
          <Wordmark height={26} className="text-[#f8f8f8]" />
          {top}
        </div>
        <div className="pointer-events-auto flex items-center gap-2">
          {autoplay && (
            <button className="icon-btn" onClick={() => setPaused((p) => !p)} aria-label={paused ? "Continuar" : "Pausar"} aria-pressed={paused}>
              {paused ? (
                <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
                  <path d="M7 4.5v15l13-7.5z" />
                </svg>
              ) : (
                <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
                  <rect x="6" y="4.5" width="4" height="15" rx="1.2" />
                  <rect x="14" y="4.5" width="4" height="15" rx="1.2" />
                </svg>
              )}
            </button>
          )}
          {onExit && (
            <button className="icon-btn" onClick={onExit} aria-label={exitLabel}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden>
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          )}
        </div>
      </div>

      {/* Palco */}
      <div
        className="absolute inset-0 cursor-pointer"
        onClick={onStageClick}
        onPointerDown={(e) => !(e.target as HTMLElement).closest(INTERACTIVE) && setHeld(true)}
        onPointerUp={() => setHeld(false)}
        onPointerLeave={() => setHeld(false)}
      >
        {/* As duas telas usam o mesmo elemento: a que sai é a mesma que estava (nada reinicia nela). */}
        {shown.map((i) => {
          const out = i !== index;
          return (
            <section
              key={slides[i].id}
              className={`absolute inset-0 ${out ? `pointer-events-none ${up ? "out-up" : "out-down"}` : outgoing ? (up ? "in-up" : "in-down") : ""}`}
              style={{ "--stage": `${stage}ms` } as CSSProperties}
              role={out ? undefined : "group"}
              aria-roledescription={out ? undefined : "tela"}
              aria-label={out ? undefined : `${index + 1} de ${count}`}
              aria-hidden={out || undefined}
              inert={out}
            >
              {slides[i].content(ctx(i))}
            </section>
          );
        })}
      </div>

      {/* Rodapé: Próximo · botão branco · contagem */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 px-5 pb-6 md:px-8 md:pb-8">
        <div className="relative flex items-end justify-between">
          <div className="pointer-events-auto flex flex-col items-center gap-1.5">
            {index < count - 1 && (
              <div key={index} className="next-in flex flex-col items-center gap-1.5">
                <span className="text-[11px] font-semibold text-white/70">Próximo</span>
                <button className="icon-btn" onClick={next} aria-label="Próximo">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                    <path d="M12 5v14M6 13l6 6 6-6" />
                  </svg>
                </button>
              </div>
            )}
          </div>
          <div className="pointer-events-auto absolute bottom-1 left-1/2 -translate-x-1/2">{footerCta}</div>
          <div className="pointer-events-auto hidden gap-1.5 pb-4 md:flex" aria-hidden>
            {slides.map((s, i) => (
              <button
                key={s.id}
                tabIndex={-1}
                onClick={() => go(i)}
                className={`h-1.5 rounded-full transition-all duration-500 ${i === index ? "w-6 bg-white" : "w-1.5 bg-white/30 hover:bg-white/60"}`}
              />
            ))}
          </div>
        </div>
        <div className="mt-5 h-[3px] w-full overflow-hidden rounded-full bg-white/15">
          <div ref={progressRef} className="h-full origin-left rounded-full bg-white" style={{ transform: "scaleX(0)" }} />
        </div>
      </div>
    </div>
  );
}

/** Número que conta até o valor quando aparece na tela (acelera e desacelera, ~2 s). */
export function CountUp({
  to,
  duration = 1900,
  delay = 0,
  suffix = "",
  decimals = 0,
  className,
  instant = false,
}: {
  to: number;
  duration?: number;
  /** Não começa antes desse tempo (ms depois de montar), mesmo já visível. */
  delay?: number;
  suffix?: string;
  decimals?: number;
  className?: string;
  /** Mostra o valor final direto (ex.: na tela que está saindo). */
  instant?: boolean;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const fmt = useCallback((v: number) => v.toLocaleString("pt-BR", { minimumFractionDigits: decimals, maximumFractionDigits: decimals }) + suffix, [decimals, suffix]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (instant || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      el.textContent = fmt(to);
      return;
    }
    let raf = 0;
    let t0 = 0;
    const born = performance.now();
    const tick = (now: number) => {
      const k = Math.min(1, Math.max(0, (now - t0) / duration));
      const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2; // acelera e desacelera
      el.textContent = fmt(to * e);
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((en) => en.isIntersecting)) return;
        io.disconnect();
        t0 = Math.max(performance.now(), born + delay);
        raf = requestAnimationFrame(tick);
      },
      { threshold: 0.5 },
    );
    io.observe(el);
    return () => {
      io.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [to, duration, delay, fmt, instant]);
  return (
    <span ref={ref} className={className} aria-label={fmt(to)}>
      {fmt(instant ? to : 0)}
    </span>
  );
}

/** Lista numerada como na referência: fios finos, nome grande, seta à direita. */
export function RankList({ items, tone = "white" }: { items: { title: string; sub?: string; href?: string; onClick?: () => void }[]; tone?: "white" | "lilac" | "coral" }) {
  const color = tone === "lilac" ? "text-lilac" : tone === "coral" ? "text-coral" : "text-white";
  return (
    <ol className="w-full" style={{ "--base": "0.3s", "--step": "0.14s" } as CSSProperties}>
      {items.map((it, i) => (
        <li
          key={`${it.title}-${i}`}
          style={{ "--i": i } as CSSProperties}
          className={`rise rule flex items-center gap-4 py-4 md:gap-6 md:py-5 ${i === items.length - 1 ? "border-b border-b-white/85" : ""}`}
        >
          <span className="w-6 shrink-0 text-right text-lg font-bold text-white/90 md:text-xl">{i + 1}</span>
          <span className="min-w-0 flex-1 text-left">
            <span className={`display block truncate ${color} ${i === 0 ? "text-[clamp(1.5rem,4.4vw,3.6rem)]" : "text-[clamp(1.15rem,3vw,2.5rem)]"}`}>{it.title}</span>
            {it.sub && <span className="mt-1.5 block truncate text-sm font-semibold text-white/75">{it.sub}</span>}
          </span>
          {i === 0 ? (
            <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" className="shrink-0 text-white" aria-hidden>
              <rect x="4" y="10" width="3" height="10" rx="1" />
              <rect x="10.5" y="4" width="3" height="16" rx="1" />
              <rect x="17" y="8" width="3" height="12" rx="1" />
            </svg>
          ) : (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" className="shrink-0 text-white" aria-hidden>
              <path d="M6 4l14 8-14 8z" />
            </svg>
          )}
        </li>
      ))}
    </ol>
  );
}
