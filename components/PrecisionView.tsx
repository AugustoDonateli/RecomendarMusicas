"use client";

import { useCallback, useEffect, useState } from "react";
import { CalibrationChart, type Bucket } from "@/components/Charts";
import { getJson } from "@/components/client";
import { useBackdrop } from "@/components/fx/Backdrop";
import { CountUp } from "@/components/story/Story";
import { CombinerSection, Experiments, LabSection, type Combiner, type Experiment, type Lab } from "@/components/PrecisionExtras";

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
  aiMonth: number;
  aiLimit: number;
  totals: { recommendations: number; signals: number };
  experiments: Experiment[];
  lab: Lab | null;
  combiner: Combiner | null;
};

const pct = (v: number | null) => (v == null ? "—" : `${Math.round(v * 100)}%`);

/** Barrinha dentro da célula da tabela (uma medida por coluna). */
function Cell({ v }: { v: number | null }) {
  return (
    <td className="py-3 pr-4">
      <div className="flex items-center gap-2">
        <span className="w-10 text-right tabular-nums">{pct(v)}</span>
        <span className="hidden h-[8px] w-20 rounded-r bg-white/[0.07] sm:block">{v != null && <span className="bar block !h-[8px] bg-series-1" style={{ width: `${Math.max(2, v * 100)}%` }} />}</span>
      </div>
    </td>
  );
}

export function PrecisionView() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    getJson<Data>("/api/precision")
      .then(setData)
      .catch((e) => setError(e.message));
  }, []);
  useEffect(load, [load]);
  useBackdrop({ mix: [0, 0.55, 0], energy: 0.35, speed: 0.7 });

  if (error)
    return (
      <div className="mx-auto max-w-6xl px-6 py-16">
        <div role="alert" className="panel !border-coral/40 p-5 text-sm">
          <strong className="text-coral">Não deu pra calcular:</strong> {error}
        </div>
      </div>
    );
  if (!data)
    return (
      <div className="mx-auto grid min-h-[60vh] max-w-6xl place-items-center px-6">
        <p className="kicker animate-pulse text-xl text-lilac">Calculando…</p>
      </div>
    );
  const last = data.weeks[data.weeks.length - 1];

  return (
    <div className="mx-auto w-full max-w-6xl px-6 pb-32 pt-6">
      <header className="rise">
        <p className="kicker text-lg text-lilac">Medida, não prometida</p>
        <h1 className="display mt-2 text-[clamp(2.4rem,5.4vw,4.6rem)]">Precisão</h1>
        <p className="mt-3 max-w-2xl text-white/70">É aqui que você vê o site ficando mais certeiro com o tempo.</p>
      </header>

      <section className="rise d1 mt-10 grid grid-cols-2 gap-x-6 gap-y-8 border-y border-white/20 py-8 md:gap-x-8 lg:grid-cols-4">
        <Tile label="ouvidas até o fim (esta semana)" value={last?.completeRate ?? null} />
        <Tile label="salvas ou curtidas no Spotify" value={last?.saveRate ?? null} />
        <Tile label="ouvidas depois, no Spotify" value={last?.laterRate ?? null} />
        <Tile
          label={data.offline ? `achou suas favoritas escondidas no top ${data.offline.k} (o acaso acharia ${pct(data.offline.chance)})` : "teste offline: precisa de 30+ músicas analisadas"}
          value={data.offline?.hitRate ?? null}
        />
      </section>

      <section className="mt-16">
        <h2 className="kicker text-xl text-lilac md:text-2xl">Semana a semana</h2>
        <p className="mt-1 text-sm text-white/55">
          {data.totals.recommendations} recomendações e {data.totals.signals} sinais nas últimas 12 semanas.
        </p>
        <div className="panel mt-5 p-6">
          {data.weeks.length ? (
            <div>
              {/* no celular a tabela rola de lado: a borda esmaecida e o aviso mostram que tem mais */}
              <p className="mb-3 flex items-center gap-1.5 text-xs font-semibold text-white/55 md:hidden">
                Deslize pro lado pra ver todas as colunas
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d="M5 12h14M13 6l6 6-6 6" />
                </svg>
              </p>
              <div className="relative -mx-6 md:mx-0">
                <div className="overflow-x-auto px-6 md:px-0 [scrollbar-width:thin]">
                  <table className="w-full min-w-[720px] text-sm">
                    <thead className="text-left text-[11px] uppercase tracking-[0.12em] text-white/50">
                      <tr>
                        <th className="py-2 pr-4 font-bold">Semana de</th>
                        <th className="py-2 pr-4 font-bold">Recomendadas</th>
                        <th className="py-2 pr-4 font-bold">Tocadas</th>
                        <th className="py-2 pr-4 font-bold">Até o fim*</th>
                        <th className="py-2 pr-4 font-bold">Puladas*</th>
                        <th className="py-2 pr-4 font-bold">Salvas/curtidas</th>
                        <th className="py-2 pr-4 font-bold">Ouvidas depois</th>
                        <th className="py-2 pr-4 font-bold">Gostei / Não</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.weeks.map((w) => (
                        <tr key={w.week} className="border-t border-white/15">
                          <td className="py-3 pr-4 font-semibold tabular-nums">{new Date(w.week + "T12:00:00Z").toLocaleDateString("pt-BR")}</td>
                          <td className="py-3 pr-4 tabular-nums">{w.total}</td>
                          <td className="py-3 pr-4 tabular-nums">{w.played}</td>
                          <Cell v={w.completeRate} />
                          <Cell v={w.skipRate} />
                          <Cell v={w.saveRate} />
                          <Cell v={w.laterRate} />
                          <td className="py-3 pr-4 tabular-nums">
                            {w.thumbsUp} / {w.thumbsDown}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="pointer-events-none absolute inset-y-0 right-0 w-10 bg-gradient-to-l from-[#242424] to-transparent md:hidden" aria-hidden />
              </div>
              <p className="mt-3 text-xs text-white/45">* entre as que você tocou aqui no site.</p>
            </div>
          ) : (
            <p className="text-sm text-white/60">Gere e ouça algumas listas para começar a medir.</p>
          )}
        </div>
      </section>

      <section className="mt-16">
        <h2 className="kicker text-xl text-lilac md:text-2xl">O % previsto bate com a realidade?</h2>
        <p className="mt-1 max-w-3xl text-sm text-white/55">
          Para cada faixa de previsão, comparamos o % médio que o site disse com a fração que você curtiu de verdade (ouviu até o fim, salvou, ouviu depois ou deu “gostei”). As próximas listas são
          corrigidas com isso.
        </p>
        <div className="panel mt-5 p-6">
          <CalibrationChart buckets={data.calibration} />
        </div>
      </section>

      <Experiments list={data.experiments ?? []} />
      <LabSection lab={data.lab} onDone={load} />
      <CombinerSection c={data.combiner} />

      <p className="mt-10 text-xs font-semibold text-white/40">
        IA neste mês: US$ {data.aiMonth.toFixed(2)} de US$ {data.aiLimit.toFixed(2)} (teto mensal; chegou nele, a IA descansa até o mês virar e o site segue sem ela).
      </p>
    </div>
  );
}

function Tile({ label, value }: { label: string; value: number | null }) {
  return (
    <div>
      <div className="display-num text-[clamp(2.4rem,5vw,4.2rem)] text-lilac">{value == null ? "—" : <CountUp to={Math.round(value * 100)} suffix="%" duration={1400} />}</div>
      <div className="kicker mt-2 text-[0.9rem] leading-snug text-lilac md:text-[0.95rem]">{label}</div>
    </div>
  );
}
