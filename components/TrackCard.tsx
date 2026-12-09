"use client";

// A carta garimpo: o mesmo desenho no Pacote do dia e no Deslizar.
// Capa em cima, nome e artista, e uma fileira de números embaixo. A raridade aparece na moldura
// (dourada nas raras e épicas, holográfica na lendária) e num brilho que segue o dedo ou o mouse.

import { useRef, type PointerEvent, type ReactNode } from "react";
import { RARITY_LABEL, type Rarity } from "@/lib/pack/rarity";

export type CardStat = { label: string; value: string };

const FRAME: Record<Rarity, string> = {
  comum: "ring-1 ring-white/12",
  rara: "ring-[1.5px] ring-gold/60",
  epica: "ring-2 ring-gold",
  lendaria: "holo-frame",
};
const GLOW: Record<Rarity, string> = {
  comum: "",
  rara: "shadow-[0_0_60px_-16px_var(--gold)]",
  epica: "shadow-[0_0_90px_-10px_var(--gold)]",
  lendaria: "shadow-[0_0_110px_-8px_#b7a4ff]",
};
const PILL: Record<Rarity, string> = {
  comum: "bg-black/55 text-white/75",
  rara: "bg-black/60 text-gold",
  epica: "bg-gold text-[#2a1f05]",
  lendaria: "holo text-[#15142e]",
};

export function TrackCard({
  name,
  artists,
  image,
  stats = [],
  rarity = null,
  playing = false,
  small = false,
  tilt = false,
  children,
}: {
  name: string;
  artists: string[];
  image: string | null;
  stats?: CardStat[];
  rarity?: Rarity | null;
  playing?: boolean;
  small?: boolean;
  /** Inclina e move o brilho com o ponteiro (só onde a carta não é arrastada). */
  tilt?: boolean;
  /** Camadas por cima da carta (carimbos, progresso da prévia). */
  children?: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const shiny = rarity != null && rarity !== "comum";

  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const el = ref.current;
    if (!tilt || !el) return;
    const r = el.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    const y = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
    el.dataset.live = "1";
    el.style.setProperty("--ry", `${(x - 0.5) * 14}deg`);
    el.style.setProperty("--rx", `${(0.5 - y) * 10}deg`);
    el.style.setProperty("--mx", `${x * 100}%`);
    el.style.setProperty("--my", `${y * 100}%`);
    el.style.setProperty("--gx", `${x * 100}%`);
    el.style.setProperty("--gy", `${y * 100}%`);
  };
  const onLeave = () => {
    const el = ref.current;
    if (!el) return;
    delete el.dataset.live;
    for (const v of ["--rx", "--ry", "--mx", "--my", "--gx", "--gy"]) el.style.removeProperty(v);
  };

  return (
    <div
      ref={ref}
      className={`track-card @container relative aspect-[5/7] w-full overflow-hidden rounded-[22px] bg-[#131313] text-left ${rarity ? FRAME[rarity] : "ring-1 ring-white/12"} ${rarity && !small ? GLOW[rarity] : ""}`}
      onPointerMove={tilt ? onMove : undefined}
      onPointerLeave={tilt ? onLeave : undefined}
    >
      <div className="absolute inset-x-0 top-0 h-[64%] overflow-hidden">
        {image ? (
          <img src={image} alt="" draggable={false} className="h-full w-full object-cover" />
        ) : (
          <div className="h-full w-full bg-[radial-gradient(circle_at_50%_35%,#2b2550,#101014_72%)]" />
        )}
        <div className="absolute inset-0 bg-gradient-to-b from-transparent from-50% to-[#131313]" />
      </div>

      {rarity && (
        <span className={`absolute left-[5.5%] top-[4.5%] z-10 rounded-full px-[3.2cqw] py-[1.3cqw] text-[max(8px,3.3cqw)] font-extrabold uppercase leading-none tracking-[0.1em] backdrop-blur ${PILL[rarity]}`}>
          {RARITY_LABEL[rarity]}
        </span>
      )}
      {playing && (
        <span className="absolute right-[5.5%] top-[4.5%] z-10 flex h-[7cqw] items-end gap-[0.8cqw] rounded-full bg-black/55 px-[2.4cqw] py-[1.6cqw] backdrop-blur" aria-hidden>
          {[0, 1, 2].map((b) => (
            <span key={b} className="h-full w-[1.1cqw] origin-bottom animate-[eq_0.9s_ease-in-out_infinite] rounded-sm bg-white" style={{ animationDelay: `${b * 0.18}s` }} />
          ))}
        </span>
      )}

      <div className="absolute inset-x-0 bottom-0 flex flex-col px-[6.5%] pb-[6%]">
        <div className="display-std line-clamp-2 text-[8.4cqw] text-white">{name}</div>
        <div className="mt-[1.4cqw] truncate text-[max(10px,4.2cqw)] font-semibold text-white/65">{artists.join(", ")}</div>
        {stats.length > 0 && (
          <div className="mt-[4.2cqw] grid auto-cols-fr grid-flow-col gap-[3cqw] border-t border-white/12 pt-[3.4cqw]">
            {stats.map((s) => (
              <div key={s.label} className="min-w-0">
                <div className="truncate text-[max(7px,2.9cqw)] font-bold uppercase tracking-[0.07em] text-white/45">{s.label}</div>
                <div className="display-std mt-[0.6cqw] truncate text-[6.4cqw] text-white">{s.value}</div>
              </div>
            ))}
          </div>
        )}
      </div>

      {shiny && <div className={`foil-glare pointer-events-none absolute inset-0 z-[6] ${rarity === "lendaria" ? "is-holo" : ""}`} aria-hidden />}
      {children}
    </div>
  );
}
