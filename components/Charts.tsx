"use client";

// Gráficos simples em HTML/CSS, com a paleta validada para o fundo escuro:
// azul = magnitude; azul ↔ vermelho = puxa pra cima / pra baixo; azul e laranja (com legenda) = previsto vs. real.

export type Share = { label: string; pct: number };

/** Lista de barras horizontais (uma série só: o título nomeia, sem legenda). */
export function BarList({ data, max, format = (v) => `${v}%` }: { data: Share[]; max?: number; format?: (v: number) => string }) {
  const m = max ?? Math.max(...data.map((d) => d.pct), 1);
  if (!data.length) return <p className="text-sm text-muted">Sem dados ainda.</p>;
  return (
    <ul className="space-y-2.5">
      {data.map((d) => (
        <li key={d.label} className="grid grid-cols-[minmax(0,12rem)_1fr_3.25rem] items-center gap-3 text-sm" title={`${d.label}: ${format(d.pct)}`}>
          <span className="truncate font-semibold text-white/90">{d.label}</span>
          <span className="h-[10px] rounded-r bg-white/[0.06]">
            <span className="bar block bg-series-1" style={{ width: `${Math.max(1.5, (100 * d.pct) / m)}%` }} />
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
  const Row = ({ label, weight }: { label: string; weight: number }) => {
    const w = (50 * Math.abs(weight)) / max;
    return (
      <li className="grid grid-cols-[minmax(0,11rem)_1fr] items-center gap-3 text-sm" title={`${label}: ${weight > 0 ? "+" : ""}${weight.toFixed(2)}`}>
        <span className="truncate">{label}</span>
        <span className="relative h-[10px]">
          <span className="absolute left-1/2 top-[-4px] bottom-[-4px] w-px bg-[var(--grid)]" />
          {weight > 0 ? (
            <span className="absolute left-1/2 h-full rounded-r bg-series-1" style={{ width: `${w}%` }} />
          ) : (
            <span className="absolute right-1/2 h-full rounded-l bg-div-neg" style={{ width: `${w}%` }} />
          )}
        </span>
      </li>
    );
  };
  return (
    <div>
      <div className="flex justify-between text-xs text-muted mb-3 pl-[12rem]">
        <span className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-sm bg-div-neg" /> afasta você
        </span>
        <span className="flex items-center gap-1.5">
          atrai você <span className="w-2.5 h-2.5 rounded-sm bg-series-1" />
        </span>
      </div>
      <ul className="space-y-2.5">
        {positive.map((p) => (
          <Row key={`p${p.label}`} {...p} />
        ))}
        {negative.map((n) => (
          <Row key={`n${n.label}`} {...n} />
        ))}
      </ul>
    </div>
  );
}

export type Bucket = { from: number; to: number; n: number; predicted: number; actual: number };

/** Calibração: para cada faixa de % previsto, o previsto médio (azul) e o que aconteceu (laranja). */
export function CalibrationChart({ buckets }: { buckets: Bucket[] }) {
  const used = buckets.filter((b) => b.n > 0);
  if (!used.length) return <p className="text-sm text-muted">Ainda sem dados: ouça e avalie algumas recomendações e volte em um dia.</p>;
  return (
    <div>
      <div className="flex gap-4 text-xs text-muted mb-4" aria-hidden>
        <span className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-sm bg-series-1" /> previsto
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-sm bg-series-2" /> aconteceu (curtiu de verdade)
        </span>
      </div>
      <ul className="space-y-4">
        {used.map((b) => (
          <li key={b.from} className="grid grid-cols-[7rem_1fr] gap-3 items-center text-sm">
            <span>
              {Math.round(b.from * 100)}–{Math.round(b.to * 100)}%
              <span className="block text-xs text-muted">{b.n} faixas</span>
            </span>
            <span className="space-y-[2px]">
              <span className="grid grid-cols-[1fr_3rem] items-center gap-2" title={`Previsto: ${Math.round(b.predicted * 100)}%`}>
                <span className="h-[10px]">
                  <span className="bar block bg-series-1" style={{ width: `${Math.max(1, b.predicted * 100)}%` }} />
                </span>
                <span className="tabular-nums text-muted text-xs">{Math.round(b.predicted * 100)}%</span>
              </span>
              <span className="grid grid-cols-[1fr_3rem] items-center gap-2" title={`Aconteceu: ${Math.round(b.actual * 100)}%`}>
                <span className="h-[10px]">
                  <span className="bar block bg-series-2" style={{ width: `${Math.max(1, b.actual * 100)}%` }} />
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
