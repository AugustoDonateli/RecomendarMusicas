"use client";

// Gráficos simples em HTML/CSS, com a paleta validada para o fundo escuro:
// azul = magnitude; azul ↔ vermelho = puxa pra cima / pra baixo; azul e laranja (com legenda) = previsto vs. real.
// As barras crescem do zero quando o gráfico aparece na tela.

import { useEffect, useRef, useState, type CSSProperties } from "react";

export type Share = { label: string; pct: number };

/** true quando o elemento entra na tela (uma vez só). */
export function useInView<T extends Element>(threshold = 0.2) {
  const ref = useRef<T>(null);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || shown) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setShown(true);
          io.disconnect();
        }
      },
      { threshold },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [shown, threshold]);
  return [ref, shown] as const;
}

/** Lista de barras horizontais (uma série só: o título nomeia, sem legenda). */
export function BarList({ data, max, format = (v) => `${v}%` }: { data: Share[]; max?: number; format?: (v: number) => string }) {
  const m = max ?? Math.max(...data.map((d) => d.pct), 1);
  const [ref, shown] = useInView<HTMLUListElement>();
  if (!data.length) return <p className="text-sm text-muted">Sem dados ainda.</p>;
  return (
    <ul ref={ref} data-shown={shown} className="space-y-3 md:space-y-2.5">
      {data.map((d, i) => (
        // No celular: nome e valor numa linha, barra embaixo com a largura toda.
        <li
          key={d.label}
          className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 text-sm md:grid-cols-[minmax(0,12rem)_1fr_3.25rem]"
          title={`${d.label}: ${format(d.pct)}`}
          style={{ "--i": i } as CSSProperties}
        >
          <span className="truncate font-semibold text-white/90">{d.label}</span>
          <span className="order-last col-span-2 h-[10px] rounded-r bg-white/[0.06] md:order-none md:col-span-1">
            <span className="bar grow-bar block bg-series-1" style={{ width: `${Math.max(1.5, (100 * d.pct) / m)}%` }} />
          </span>
          <span className="text-right tabular-nums text-muted">{format(d.pct)}</span>
        </li>
      ))}
    </ul>
  );
}

/** Pesos do modelo: o que puxa pra cima (azul) e pra baixo (vermelho), a partir do centro. */
export function DivergingBars({ positive, negative }: { positive: { label: string; weight: number }[]; negative: { label: string; weight: number }[] }) {
  const max = Math.max(...positive.map((p) => p.weight), ...negative.map((n) => -n.weight), 1e-6);
  const [ref, shown] = useInView<HTMLDivElement>();
  const Row = ({ label, weight, i }: { label: string; weight: number; i: number }) => {
    const w = (50 * Math.abs(weight)) / max;
    return (
      <li
        className="grid grid-cols-1 items-center gap-x-3 gap-y-1.5 text-sm md:grid-cols-[minmax(0,11rem)_1fr]"
        title={`${label}: ${weight > 0 ? "+" : ""}${weight.toFixed(2)}`}
        style={{ "--i": i } as CSSProperties}
      >
        <span className="truncate">{label}</span>
        <span className="relative h-[10px]">
          <span className="absolute left-1/2 top-[-4px] bottom-[-4px] w-px bg-[var(--grid)]" />
          {weight > 0 ? (
            <span className="grow-bar absolute left-1/2 h-full rounded-r bg-series-1" style={{ width: `${w}%` }} />
          ) : (
            <span className="grow-bar absolute right-1/2 h-full origin-right rounded-l bg-div-neg" style={{ width: `${w}%` }} />
          )}
        </span>
      </li>
    );
  };
  return (
    <div ref={ref} data-shown={shown}>
      <div className="mb-3 flex justify-between text-xs text-muted md:pl-[12rem]">
        <span className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-sm bg-div-neg" /> afasta você
        </span>
        <span className="flex items-center gap-1.5">
          atrai você <span className="w-2.5 h-2.5 rounded-sm bg-series-1" />
        </span>
      </div>
      <ul className="space-y-2.5">
        {positive.map((p, i) => (
          <Row key={`p${p.label}`} {...p} i={i} />
        ))}
        {negative.map((n, i) => (
          <Row key={`n${n.label}`} {...n} i={positive.length + i} />
        ))}
      </ul>
    </div>
  );
}

export type Bucket = { from: number; to: number; n: number; predicted: number; actual: number };

/** Calibração: para cada faixa de % previsto, o previsto médio (azul) e o que aconteceu (laranja). */
export function CalibrationChart({ buckets }: { buckets: Bucket[] }) {
  const used = buckets.filter((b) => b.n > 0);
  const [ref, shown] = useInView<HTMLDivElement>();
  if (!used.length) return <p className="text-sm text-muted">Ainda sem dados: ouça e avalie algumas recomendações e volte em um dia.</p>;
  return (
    <div ref={ref} data-shown={shown}>
      <div className="flex gap-4 text-xs text-muted mb-4" aria-hidden>
        <span className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-sm bg-series-1" /> previsto
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-sm bg-series-2" /> aconteceu (curtiu de verdade)
        </span>
      </div>
      <ul className="space-y-4">
        {used.map((b, i) => (
          <li key={b.from} className="grid grid-cols-[5.5rem_1fr] items-center gap-3 text-sm md:grid-cols-[7rem_1fr]" style={{ "--i": i } as CSSProperties}>
            <span>
              {Math.round(b.from * 100)}–{Math.round(b.to * 100)}%<span className="block text-xs text-muted">{b.n} faixas</span>
            </span>
            <span className="space-y-[2px]">
              <span className="grid grid-cols-[1fr_3rem] items-center gap-2" title={`Previsto: ${Math.round(b.predicted * 100)}%`}>
                <span className="h-[10px]">
                  <span className="bar grow-bar block bg-series-1" style={{ width: `${Math.max(1, b.predicted * 100)}%` }} />
                </span>
                <span className="tabular-nums text-muted text-xs">{Math.round(b.predicted * 100)}%</span>
              </span>
              <span className="grid grid-cols-[1fr_3rem] items-center gap-2" title={`Aconteceu: ${Math.round(b.actual * 100)}%`}>
                <span className="h-[10px]">
                  <span className="bar grow-bar block bg-series-2" style={{ width: `${Math.max(1, b.actual * 100)}%` }} />
                </span>
                <span className="tabular-nums text-muted text-xs">{Math.round(b.actual * 100)}%</span>
              </span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
