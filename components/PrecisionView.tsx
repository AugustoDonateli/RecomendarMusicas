"use client";

import { useEffect, useState } from "react";
import { CalibrationChart, type Bucket } from "@/components/Charts";
import { getJson } from "@/components/client";

type Week = {
  week: string;
  total: number;
  played: number;
  complete: number;
  saved: number;
  later: number;
  thumbsUp: number;
  thumbsDown: number;
  completeRate: number | null;
  skipRate: number | null;
  saveRate: number | null;
  laterRate: number | null;
};
type Data = {
  weeks: Week[];
  calibration: Bucket[];
  offline: { hitRate: number; ndcg: number; hidden: number; k: number; candidates: number; chance: number } | null;
  aiCost30d: number;
  totals: { recommendations: number; signals: number };
};

const pct = (v: number | null) => (v == null ? "—" : `${Math.round(v * 100)}%`);

/** Barrinha dentro da célula da tabela (uma medida por coluna). */
function Cell({ v }: { v: number | null }) {
  return (
    <td className="py-2.5 pr-4">
      <div className="flex items-center gap-2">
        <span className="tabular-nums w-10 text-right">{pct(v)}</span>
        <span className="h-[8px] w-20 rounded-r bg-[var(--grid)]/40 hidden sm:block">
          {v != null && <span className="bar block !h-[8px] bg-series-1" style={{ width: `${Math.max(2, v * 100)}%` }} />}
        </span>
      </div>
    </td>
  );
}

export function PrecisionView() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    getJson<Data>("/api/precision").then(setData).catch((e) => setError(e.message));
  }, []);

  if (error) return <div className="py-10 text-div-neg">{error}</div>;
  if (!data) return <div className="py-10 text-muted">Calculando…</div>;
  const last = data.weeks[data.weeks.length - 1];

  return (
    <div className="py-10 space-y-8">
      <header>
        <h1 className="text-3xl font-bold tracking-tight">Precisão</h1>
        <p className="text-muted mt-1">Precisão medida, não prometida. É aqui que você vê o site ficando mais certeiro com o tempo.</p>
      </header>

      <section className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Tile label="ouvidas até o fim (esta semana)" value={pct(last?.completeRate ?? null)} />
        <Tile label="salvas ou curtidas no Spotify" value={pct(last?.saveRate ?? null)} />
        <Tile label="ouvidas depois, no Spotify" value={pct(last?.laterRate ?? null)} />
        <Tile
          label={data.offline ? `achou suas favoritas escondidas no top ${data.offline.k} (o acaso acharia ${pct(data.offline.chance)})` : "teste offline: precisa de 30+ músicas analisadas"}
          value={pct(data.offline?.hitRate ?? null)}
        />
      </section>

      <section className="card p-6">
        <h2 className="text-xl font-semibold mb-1">Semana a semana</h2>
        <p className="text-sm text-muted mb-4">
          {data.totals.recommendations} recomendações e {data.totals.signals} sinais nas últimas 12 semanas.
        </p>
        {data.weeks.length ? (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-muted text-left">
                <tr>
                  <th className="font-normal py-2 pr-4">Semana de</th>
                  <th className="font-normal py-2 pr-4">Recomendadas</th>
                  <th className="font-normal py-2 pr-4">Tocadas</th>
                  <th className="font-normal py-2 pr-4">Até o fim*</th>
                  <th className="font-normal py-2 pr-4">Puladas*</th>
                  <th className="font-normal py-2 pr-4">Salvas/curtidas</th>
                  <th className="font-normal py-2 pr-4">Ouvidas depois</th>
                  <th className="font-normal py-2 pr-4">👍 / 👎</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.weeks.map((w) => (
                  <tr key={w.week}>
                    <td className="py-2.5 pr-4 tabular-nums">{new Date(w.week + "T12:00:00Z").toLocaleDateString("pt-BR")}</td>
                    <td className="py-2.5 pr-4 tabular-nums">{w.total}</td>
                    <td className="py-2.5 pr-4 tabular-nums">{w.played}</td>
                    <Cell v={w.completeRate} />
                    <Cell v={w.skipRate} />
                    <Cell v={w.saveRate} />
                    <Cell v={w.laterRate} />
                    <td className="py-2.5 pr-4 tabular-nums">
                      {w.thumbsUp} / {w.thumbsDown}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="text-xs text-muted mt-3">* entre as que você tocou aqui no site.</p>
          </div>
        ) : (
          <p className="text-sm text-muted">Gere e ouça algumas listas para começar a medir.</p>
        )}
      </section>

      <section className="card p-6">
        <h2 className="text-xl font-semibold mb-1">O % previsto bate com a realidade?</h2>
        <p className="text-sm text-muted mb-5">
          Para cada faixa de previsão, comparamos o % médio que o site disse com a fração que você curtiu de verdade (ouviu até o fim, salvou, ouviu depois ou deu 👍). As próximas listas são corrigidas
          com isso.
        </p>
        <CalibrationChart buckets={data.calibration} />
      </section>

      <p className="text-xs text-muted">Custo da IA nos últimos 30 dias: US$ {data.aiCost30d.toFixed(2)}</p>
    </div>
  );
}

function Tile({ label, value }: { label: string; value: string }) {
  return (
    <div className="card p-5">
      <div className="text-3xl font-bold tabular-nums">{value}</div>
      <div className="text-sm text-muted mt-1 leading-snug">{label}</div>
    </div>
  );
}
