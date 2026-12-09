"use client";

// Precisão, parte "ciência": os experimentos (qual forma de escolher acerta mais), o laboratório
// (o modelo acertando músicas novas, e o freio por grupo) e os pesos que o ranking aprendeu.

import { useState } from "react";
import { getJson, sendJson } from "@/components/client";

export type Experiment = { name: string; arms: [string, string]; labels: string[]; wins: [number, number]; ties: number; pValue: number | null; verdict: "poucos_dados" | "empate" | "a" | "b" };
export type Lab = {
  ranAt: string;
  status: "ok" | "poucos_dados";
  test: { n: number; positives: number; negatives: number; since: string | null };
  baseAuc: number | null;
  groups: { group: string; label: string; delta: number; deltaHalves: [number, number] }[];
  brakes: Record<string, number>;
  appliedAuc: number | null;
};
export type Combiner = {
  ready: boolean;
  n: number;
  positives: number;
  negatives: number;
  minTraining: number;
  trainedAt: string;
  factors: { key: string; label: string; manual: number; learned: number; sd: number }[];
};

const NAMES: Record<string, string> = { ia_vs_modelo: "A IA escolhendo a dedo × só o modelo", combinador_vs_manual: "Pesos aprendidos × pesos fixos" };
const p2 = (v: number) => v.toFixed(2).replace(".", ",");

export function Experiments({ list }: { list: Experiment[] }) {
  if (!list.length) return null;
  return (
    <section className="mt-16">
      <h2 className="kicker text-xl text-lilac md:text-2xl">Quem escolhe melhor?</h2>
      <p className="mt-1 max-w-3xl text-sm text-white/55">
        Algumas listas misturam duas formas de escolher, faixa sim, faixa não, e guardam quem escolheu cada uma. Ganha a lista quem levou mais reações boas (ouviu, salvou, curtiu) e menos ruins.
        Junta as listas de todo mundo que usa o site.
      </p>
      <div className="mt-5 grid gap-4 md:grid-cols-2">
        {list.map((e) => {
          const n = e.wins[0] + e.wins[1] + e.ties;
          const verdict =
            e.verdict === "poucos_dados"
              ? `Ainda medindo: ${n} ${n === 1 ? "lista" : "listas"} com reação (o veredito sai a partir de 6).`
              : e.verdict === "empate"
                ? `Empate técnico até agora${e.pValue != null ? ` (chance de ser sorte: ${Math.round(e.pValue * 100)}%)` : ""}.`
                : `${e.labels[e.verdict === "a" ? 0 : 1]} está ganhando (chance de ser sorte: ${Math.round((e.pValue ?? 0) * 100)}%).`;
          const total = Math.max(1, e.wins[0] + e.wins[1] + e.ties);
          return (
            <div key={e.name} className="panel p-5" data-testid={`experiment-${e.name}`}>
              <p className="font-bold">{NAMES[e.name] ?? e.name}</p>
              <div className="mt-4 flex h-3 overflow-hidden rounded-full bg-white/[0.07]" aria-hidden>
                <span className="bg-series-1" style={{ width: `${(100 * e.wins[0]) / total}%` }} />
                <span className="bg-white/25" style={{ width: `${(100 * e.ties) / total}%` }} />
                <span className="bg-coral" style={{ width: `${(100 * e.wins[1]) / total}%` }} />
              </div>
              <div className="mt-2 flex justify-between gap-3 text-xs font-semibold">
                <span className="text-lilac">
                  {e.labels[0]}: {e.wins[0]}
                </span>
                <span className="text-white/45">empates: {e.ties}</span>
                <span className="text-coral">
                  {e.labels[1]}: {e.wins[1]}
                </span>
              </div>
              <p className="mt-3 text-sm text-white/70">{verdict}</p>
            </div>
          );
        })}
      </div>
    </section>
  );
}

export function LabSection({ lab, onDone }: { lab: Lab | null; onDone: () => void }) {
  const [running, setRunning] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const run = async () => {
    setErr(null);
    setRunning("Começando…");
    try {
      await sendJson("/api/lab", {});
      for (let i = 0; i < 150; i++) {
        await new Promise((r) => setTimeout(r, 2000));
        const { job } = await getJson<{ job: { status: string; progress: { message: string }; error: string | null } | null }>("/api/jobs?kind=lab");
        if (!job) continue;
        if (job.status === "running") setRunning(job.progress.message);
        else {
          if (job.status === "error") setErr(job.error ?? "falhou");
          break;
        }
      }
    } catch (e) {
      setErr((e as Error).message);
    }
    setRunning(null);
    onDone();
  };
  const ok = lab?.status === "ok" && lab.baseAuc != null;
  const brakes = Object.entries(lab?.brakes ?? {});
  const top = (lab?.groups ?? []).filter((g) => Math.abs(g.delta) >= 0.002);
  return (
    <section className="mt-16">
      <h2 className="kicker text-xl text-lilac md:text-2xl">Laboratório: acertando músicas novas</h2>
      <p className="mt-1 max-w-3xl text-sm text-white/55">
        A prova difícil: o modelo treina só com o que você fez antes de uma data e tenta prever como você reagiu às recomendações que vieram depois. Depois tira um grupo de características por vez:
        se ele acerta mais sem o grupo, o grupo ganha um freio (o modelo passa a exigir mais evidência dele). Roda sozinho uma vez por semana.
      </p>
      <div className="panel mt-5 p-6" data-testid="lab">
        {!lab ? (
          <p className="text-sm text-white/60">Ainda não rodou.</p>
        ) : !ok ? (
          <p className="text-sm text-white/60">
            Precisa de mais reações: {lab.test.n} recomendações com reação recente ({lab.test.positives} boas, {lab.test.negatives} ruins). O teste começa com 24, sendo 8 boas e 8 ruins.
          </p>
        ) : (
          <div className="grid gap-6 md:grid-cols-[minmax(0,240px)_1fr]">
            <div>
              <div className="display-num text-[clamp(2.6rem,5vw,4rem)] text-lilac">{Math.round((lab.appliedAuc ?? lab.baseAuc!) * 100)}%</div>
              <p className="kicker mt-1 text-[0.9rem] leading-snug text-lilac">acerto em pares de músicas novas (sorteio daria 50%)</p>
              <p className="mt-2 text-xs text-white/45">
                {lab.test.n} faixas recomendadas desde {lab.test.since ? new Date(lab.test.since).toLocaleDateString("pt-BR") : "—"}.
              </p>
            </div>
            <div>
              <p className="text-sm font-semibold">{brakes.length ? "Freio aplicado em:" : "Nenhum grupo atrapalhando: todos com o mesmo peso."}</p>
              {brakes.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {brakes.map(([g, m]) => (
                    <span key={g} className="chip !cursor-default">
                      {lab.groups.find((x) => x.group === g)?.label ?? g} · {m >= 25 ? "forte" : "leve"}
                    </span>
                  ))}
                </div>
              )}
              {top.length > 0 && (
                <ul className="mt-4 grid gap-1.5 text-xs">
                  {top.slice(0, 8).map((g) => (
                    <li key={g.group} className="flex items-center gap-3">
                      <span className="w-48 shrink-0 truncate text-white/70">sem {g.label}</span>
                      <span className={`w-14 shrink-0 text-right font-bold tabular-nums ${g.delta > 0 ? "text-coral" : "text-lilac"}`}>
                        {g.delta > 0 ? "+" : ""}
                        {p2(g.delta * 100)}
                      </span>
                      <span className="text-white/45">{g.delta > 0 ? "acerta mais sem ele" : "faz falta"}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
        <div className="rule-soft mt-5 flex flex-wrap items-center gap-4 pt-5">
          <button className="btn btn-ghost !py-2.5" onClick={run} disabled={!!running}>
            {running ? "Rodando…" : "Rodar o teste agora"}
          </button>
          {running && <span className="text-sm text-white/60">{running}</span>}
          {err && <span className="text-sm text-coral">{err}</span>}
          {lab?.ranAt && !running && <span className="text-xs text-white/40">Última vez: {new Date(lab.ranAt).toLocaleString("pt-BR")}</span>}
        </div>
      </div>
    </section>
  );
}

export function CombinerSection({ c }: { c: Combiner | null }) {
  if (!c) return null;
  const max = Math.max(1.2, ...c.factors.map((f) => Math.abs(f.learned)), ...c.factors.map((f) => f.manual));
  return (
    <section className="mt-16">
      <h2 className="kicker text-xl text-lilac md:text-2xl">Os pesos do ranking</h2>
      <p className="mt-1 max-w-3xl text-sm text-white/55">
        A nota final de cada faixa junta vários fatores. Em vez de pesos chutados, o site aprende quanto cada um vale com o que deu certo e errado (de todo mundo). Peso perto de zero: aquele
        fator não ajuda e sai da conta, na prática.
        {c.ready ? "" : ` Aprendendo: ${c.n} de ${c.minTraining} resultados (com pelo menos 8 bons e 8 ruins) até começar a competir.`}
      </p>
      <div className="panel mt-5 p-6" data-testid="combiner">
        <ul className="grid gap-2.5 text-sm">
          {c.factors.map((f) => (
            <li key={f.key} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 md:grid-cols-[minmax(0,260px)_1fr_auto]">
              <span className="font-semibold text-white/85">{f.label}</span>
              <span className="relative col-span-2 h-[10px] rounded bg-white/[0.06] md:col-span-1">
                <span className="absolute inset-y-0 left-0 rounded bg-white/20" style={{ width: `${(100 * Math.max(0, f.manual)) / max}%` }} title="peso fixo" />
                <span className={`absolute left-0 top-[3px] h-[4px] rounded ${f.learned >= 0 ? "bg-series-1" : "bg-coral"}`} style={{ width: `${(100 * Math.abs(f.learned)) / max}%` }} title="peso aprendido" />
              </span>
              <span className="row-start-1 text-right text-xs tabular-nums text-white/60 md:row-start-auto">
                {p2(f.manual)} → <b className={Math.abs(f.learned) < 0.15 ? "text-white/40" : "text-lilac"}>{p2(f.learned)}</b>
              </span>
            </li>
          ))}
        </ul>
        <p className="mt-4 text-xs text-white/40">Barra larga e clara: peso fixo. Linha colorida: peso aprendido{c.trainedAt ? ` (atualizado em ${new Date(c.trainedAt).toLocaleDateString("pt-BR")})` : ""}.</p>
      </div>
    </section>
  );
}
