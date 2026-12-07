// Objetos "3D" holográficos (SVG com luz especular) e as cartas colecionáveis.
// Desenhos próprios: coração, notas, vinil, controle de videogame, brilho.

import type { CSSProperties, ReactNode } from "react";

/** Gradiente e filtro compartilhados. Renderize uma vez por página que usa <HoloShape>. */
export function HoloDefs() {
  return (
    <svg width="0" height="0" className="absolute" aria-hidden focusable="false">
      <defs>
        <linearGradient id="holo-grad" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#ff6f91" />
          <stop offset="0.2" stopColor="#ffb35c" />
          <stop offset="0.4" stopColor="#7ee08a" />
          <stop offset="0.58" stopColor="#4fd8f0" />
          <stop offset="0.78" stopColor="#6c6cff" />
          <stop offset="1" stopColor="#c27dff" />
          <animateTransform attributeName="gradientTransform" type="rotate" from="0 .5 .5" to="360 .5 .5" dur="12s" repeatCount="indefinite" />
        </linearGradient>
        <filter id="holo-fx" x="-25%" y="-25%" width="150%" height="150%" colorInterpolationFilters="sRGB">
          <feGaussianBlur in="SourceAlpha" stdDeviation="3.2" result="b" />
          <feSpecularLighting in="b" surfaceScale="7" specularConstant="1.15" specularExponent="26" lightingColor="#ffffff" result="spec">
            <fePointLight x="10" y="-40" z="120" />
          </feSpecularLighting>
          <feComposite in="spec" in2="SourceAlpha" operator="in" result="specIn" />
          <feGaussianBlur in="SourceAlpha" stdDeviation="5" result="b2" />
          <feOffset in="b2" dx="-5" dy="-7" result="off" />
          <feComposite in="SourceAlpha" in2="off" operator="out" result="rim" />
          <feFlood floodColor="#1a0b4a" floodOpacity="0.6" />
          <feComposite in2="rim" operator="in" result="shade" />
          <feMerge>
            <feMergeNode in="SourceGraphic" />
            <feMergeNode in="shade" />
            <feMergeNode in="specIn" />
          </feMerge>
        </filter>
      </defs>
    </svg>
  );
}

const SHAPES: Record<string, { d: string; evenodd?: boolean }> = {
  heart: { d: "M50 90C19 67 5 51 5 32 5 18 16 7 30 7c9 0 16 5 20 12 4-7 11-12 20-12 14 0 25 11 25 25 0 19-14 35-45 58z" },
  note: {
    d: "M38 24 86 11v13L44 36zM38 24h7v52h-7zM79 13h7v52h-7zM18 77a13 10-20 1 0 26 0 13 10-20 1 0-26 0zM59 66a13 10-20 1 0 26 0 13 10-20 1 0-26 0z",
  },
  vinyl: {
    d: "M50 4a46 46 0 1 0 .01 0zM50 43a7 7 0 1 1-.01 0z",
    evenodd: true,
  },
  pad: {
    d: "M30 28h40c14 0 22 9 25 23l3 19c2 13-11 20-20 11l-9-9H31l-9 9c-9 9-22 2-20-11l3-19c3-14 11-23 25-23zM24 44h6v-6h7v6h6v7h-6v6h-7v-6h-6zM70 40a4.5 4.5 0 1 0 .01 0zM79 50a4.5 4.5 0 1 0 .01 0z",
    evenodd: true,
  },
  spark: { d: "M50 3c4 33 14 43 47 47-33 4-43 14-47 47-4-33-14-43-47-47 33-4 43-14 47-47z" },
};

export type HoloKind = keyof typeof SHAPES;

/** Um objeto holográfico com brilho e sombra, que flutua. */
export function HoloShape({ kind, size = 120, className = "", style, spin = false }: { kind: HoloKind; size?: number; className?: string; style?: CSSProperties; spin?: boolean }) {
  const s = SHAPES[kind];
  return (
    <span aria-hidden className={`pointer-events-none ${className}`} style={{ width: size, height: size, filter: "drop-shadow(0 28px 34px #0009)", ...style }}>
      <svg viewBox="0 0 100 100" width="100%" height="100%" className={spin ? "spin-slow" : undefined} overflow="visible">
        <path d={s.d} fill="url(#holo-grad)" fillRule={s.evenodd ? "evenodd" : "nonzero"} filter="url(#holo-fx)" />
        {kind === "vinyl" && (
          <g fill="none" stroke="#0b0b1a" strokeOpacity=".28" strokeWidth=".7">
            {[38, 33, 28, 23, 18].map((r) => (
              <circle key={r} cx="50" cy="50" r={r} />
            ))}
          </g>
        )}
      </svg>
    </span>
  );
}

/** A carta colecionável (como as da referência): arte no topo, nome grande condensado, números embaixo, fio holográfico na lateral. */
export function TradingCard({
  rank,
  title,
  art,
  stats,
  edge,
  footer,
  className = "",
}: {
  rank: string;
  title: string;
  art: ReactNode;
  stats: { label: string; value: string }[];
  edge: string;
  footer?: ReactNode;
  className?: string;
}) {
  return (
    <div className={`relative ${className}`} style={{ transformStyle: "preserve-3d" }}>
      {/* cartas de trás, só a borda aparece */}
      <div className="edge-holo absolute inset-0 translate-x-3 -translate-y-2 rotate-3 rounded-[22px] opacity-70" aria-hidden />
      <div className="edge-holo absolute inset-0 translate-x-1.5 -translate-y-1 rotate-[1.5deg] rounded-[22px] opacity-90" aria-hidden />
      <div className="sheen @container relative flex aspect-[5/7] w-full overflow-hidden rounded-[22px] border border-white/15 bg-[#121212] shadow-[0_40px_90px_-30px_#000]">
        <div className="flex min-w-0 flex-1 flex-col p-[7%]">
          <div className="relative mx-auto mt-[4%] grid aspect-square w-[78%] place-items-center rounded-full bg-[radial-gradient(circle_at_50%_40%,#2b2550,#0f0f16_70%)] ring-1 ring-white/10">
            {art}
          </div>
          <div className="display-std mt-auto truncate text-[12.5cqw] leading-none text-white">{title}</div>
          <div className="mt-3 grid grid-cols-2 gap-3 border-t border-white/15 pt-3">
            {stats.map((s) => (
              <div key={s.label} className="min-w-0">
                <div className="truncate text-[max(7px,3cqw)] font-bold uppercase tracking-[0.06em] text-white/55">{s.label}</div>
                <div className="display-std text-[7.5cqw] text-white">{s.value}</div>
              </div>
            ))}
          </div>
          {footer && <div className="mt-2 truncate text-[max(9px,3.4cqw)] font-semibold text-white/60">{footer}</div>}
        </div>
        <div className="edge-holo flex w-[13%] shrink-0 flex-col items-center justify-between py-4 text-[#15142e]">
          <span className="vertical kicker text-[3.6cqw] uppercase tracking-[0.08em]">{edge}</span>
          <span className="kicker text-[4.2cqw]">{rank}</span>
        </div>
      </div>
    </div>
  );
}

/** O pacote de cartas laminado (fechado). */
/** Pacote de cartas. open = o topo rasga e sai voando, e uma carta sobe de dentro. */
export function CardPack({ lines, edge, foot, open = false, className = "" }: { lines: string[]; edge: string; foot: [string, string]; open?: boolean; className?: string }) {
  const face = (
    <div className="foil sheen @container relative flex aspect-[5/7] w-full overflow-hidden rounded-[14px] shadow-[0_50px_100px_-30px_#000,inset_0_0_0_1px_#ffffff80]">
      {/* serrilhado do topo e de baixo */}
      <div className="absolute inset-x-0 top-0 h-3 bg-[repeating-linear-gradient(90deg,#00000026_0_6px,transparent_6px_12px)]" aria-hidden />
      <div className="absolute inset-x-0 bottom-0 h-3 bg-[repeating-linear-gradient(90deg,#00000026_0_6px,transparent_6px_12px)]" aria-hidden />
      <div className="flex min-w-0 flex-1 flex-col justify-between p-[8%] pt-[12%] text-[#0c0c0c]">
        <div className="display-std text-[13.5cqw] leading-[0.95]">
          {lines.map((l) => (
            <div key={l}>{l}</div>
          ))}
        </div>
        <div className="flex items-end justify-between text-[max(8px,3.2cqw)] font-extrabold uppercase tracking-[0.12em]">
          <span>{foot[0]}</span>
          <span>{foot[1]}</span>
        </div>
      </div>
      <div className="flex w-[17%] shrink-0 items-center justify-center pr-[3%] text-[#0c0c0c]">
        <span className="vertical kicker whitespace-nowrap text-[6.4cqw] uppercase">{edge}</span>
      </div>
    </div>
  );
  return (
    <div className={`relative ${open ? "pack-shift" : ""} ${className}`}>
      {/* a carta, guardada atrás do corpo do pacote até ele abrir */}
      <div className={`absolute inset-x-[9%] bottom-[5%] top-[16%] ${open ? "card-out" : "invisible"}`} aria-hidden>
        <div className="holo h-full w-full rounded-[10px] p-[5%] shadow-[0_24px_60px_-12px_#000]">
          <div className="flex h-full w-full items-start justify-center rounded-[7px] bg-[#151515] pt-[14%]">
            <span className="display-num text-[clamp(1.6rem,5vw,2.6rem)] text-white">#1</span>
          </div>
        </div>
      </div>
      <div
        className="relative"
        style={
          open
            ? {
                clipPath:
                  "polygon(-40% 13%,0% 12%,5% 14.5%,10% 12%,15% 14.5%,20% 12%,25% 14.5%,30% 12%,35% 14.5%,40% 12%,45% 14.5%,50% 12%,55% 14.5%,60% 12%,65% 14.5%,70% 12%,75% 14.5%,80% 12%,85% 14.5%,90% 12%,95% 14.5%,100% 12%,140% 13%,140% 140%,-40% 140%)",
              }
            : undefined
        }
      >
        {face}
      </div>
      {/* a tira de cima, que rasga */}
      <div
        className={`absolute inset-0 ${open ? "tear-off" : "invisible"}`}
        style={{
          clipPath:
            "polygon(-40% -40%,140% -40%,140% 13%,100% 12%,95% 14.5%,90% 12%,85% 14.5%,80% 12%,75% 14.5%,70% 12%,65% 14.5%,60% 12%,55% 14.5%,50% 12%,45% 14.5%,40% 12%,35% 14.5%,30% 12%,25% 14.5%,20% 12%,15% 14.5%,10% 12%,5% 14.5%,0% 12%,-40% 13%)",
        }}
        aria-hidden
      >
        {face}
      </div>
    </div>
  );
}
