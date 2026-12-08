"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { getJson, sendJson, streamNdjson, type Me } from "@/components/client";
import { useBackdrop } from "@/components/fx/Backdrop";
import { CountUp, RankList } from "@/components/story/Story";

const KIND_PT: Record<string, string> = {
  lastfm_track: "Tags e popularidade da comunidade",
  lastfm_artist: "Perfil dos artistas",
  audio: "Áudio: energia, clima, dançabilidade",
  deezer: "BPM e data de lançamento",
  musicbrainz: "Ano do primeiro lançamento",
  sound: "Ouvido: timbre, ritmo e tonalidade (pelas prévias)",
  ai: "Descrição pela IA (vocal, produção, contexto cultural)",
};

type Tick = { processed: number; pending: Record<string, number>; batchesInFlight: number; done: boolean; ready: boolean };

export function Onboarding() {
  const [me, setMe] = useState<Me | null>(null);
  const [phase, setPhase] = useState<"idle" | "importing" | "analyzing" | "modeling" | "ready" | "error">("idle");
  const [log, setLog] = useState<string[]>([]);
  const [summary, setSummary] = useState<{ tracks: number; playlists: number } | null>(null);
  const [pending, setPending] = useState<Record<string, number>>({});
  const maxRef = useRef<Record<string, number>>({});
  const [clusters, setClusters] = useState<{ id: string; name: string; size: number }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const running = useRef(false);
  // Saiu da página: este laço para e a análise em segundo plano (na barra de cima) assume.
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const addLog = (s: string) => setLog((l) => (l[l.length - 1] === s ? l : [...l.slice(-7), s]));

  const analyze = useCallback(async () => {
    setPhase("analyzing");
    let modelBuilt = false;
    let failures = 0;
    let ticks = 0;
    for (;;) {
      if (!alive.current) break;
      try {
        // Nas primeiras rodadas a IA descreve na hora as suas músicas mais importantes
        // (o resto vai em lote, 50% mais barato).
        ticks++;
        const r = await sendJson<Tick>("/api/enrich/tick", { aiSync: ticks >= 2 && ticks <= 5 ? 25 : 0 });
        failures = 0;
        for (const [k, v] of Object.entries(r.pending)) maxRef.current[k] = Math.max(maxRef.current[k] ?? 0, v);
        setPending(r.pending);
        if (r.ready && !modelBuilt) {
          setPhase("modeling");
          const m = await sendJson<{ clusters: { id: string; name: string; size: number }[] }>("/api/model", {});
          setClusters(m.clusters);
          modelBuilt = true;
          setPhase("ready");
        }
        if (r.done) {
          setDone(true);
          if (modelBuilt) await sendJson("/api/model?dossier=skip", {}).catch(() => {});
          break;
        }
        // Só os lotes da IA faltando: eles terminam sozinhos (pode levar alguns minutos).
        const onlyAi = Object.entries(r.pending).every(([k, v]) => k === "ai" || v === 0);
        if (onlyAi && r.batchesInFlight > 0) await new Promise((res) => setTimeout(res, 20000));
      } catch (e) {
        if (++failures >= 4) {
          setError((e as Error).message);
          if (!modelBuilt) setPhase("error");
          break;
        }
        await new Promise((res) => setTimeout(res, 3000 * failures));
      }
    }
  }, []);

  const runImport = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    setError(null);
    setPhase("importing");
    try {
      await streamNdjson("/api/import", {}, (m) => {
        if (m.type === "progress") addLog(`${m.message}${m.name ? `: ${m.name}` : ""}${m.count ? ` (${m.count})` : ""}`);
        if (m.type === "done") setSummary({ tracks: Number(m.tracks), playlists: Number(m.playlists) });
      });
      await analyze();
    } catch (e) {
      setError((e as Error).message);
      setPhase("error");
    } finally {
      running.current = false;
    }
  }, [analyze]);

  useEffect(() => {
    getJson<Me>("/api/me")
      .then((m) => {
        setMe(m);
        if (!m.user.importedAt) runImport();
      })
      .catch((e) => setError(e.message));
  }, [runImport]);

  const kinds = Object.keys(KIND_PT);
  const pcts = kinds.map((k) => {
    const max = maxRef.current[k] ?? 0;
    const left = pending[k] ?? 0;
    return max ? Math.round(100 * (1 - left / max)) : 100;
  });
  const overall = pcts.length ? Math.round(pcts.reduce((a, b) => a + b, 0) / pcts.length) : 0;
  const analyzing = phase === "analyzing" || phase === "modeling" || phase === "ready";

  useBackdrop(
    phase === "importing" || phase === "analyzing"
      ? { mix: [0, 1, 0], energy: 0.75 }
      : phase === "modeling"
        ? { mix: [0, 0, 0], warp: 1, wash: 0.4, energy: 0.8, speed: 1.4 }
        : phase === "ready"
          ? { mix: [0.6, 0.5, 0], seed: 9, energy: 0.85 }
          : phase === "error"
            ? { mix: [0.5, 0, 0], seed: 10, energy: 0.35 }
            : { mix: [0.7, 0, 0], seed: 11, energy: 0.55 },
  );

  return (
    <div className="mx-auto flex min-h-[calc(100svh-5rem)] w-full max-w-3xl flex-col items-center justify-center px-6 pb-28 pt-6 text-center">
      <p className="kicker rise text-white/70">{phase === "ready" ? "Tudo certo" : "Um minutinho"}</p>
      <h1 className="display rise d1 mt-2 text-lilac text-[clamp(2.3rem,5.6vw,4.6rem)]">{phase === "ready" ? "Pronto para recomendar." : "Lendo seu gosto musical"}</h1>
      <p className="lede rise d2 mx-auto mt-4 max-w-xl text-[1.08rem]">
        {phase === "idle" && me?.user.importedAt && "Sua biblioteca já foi importada. Você pode atualizar com o que ouviu desde então."}
        {phase === "importing" && "Lendo suas mais ouvidas, curtidas e playlists no Spotify…"}
        {phase === "analyzing" && "Analisando cada música: tags, áudio, época, popularidade e o olhar da IA. Na primeira vez leva alguns minutos."}
        {phase === "modeling" && "Montando o seu modelo pessoal e encontrando seus diferentes lados musicais…"}
        {phase === "ready" && (done ? "Análise completa." : "Seu modelo já está pronto. A análise fina continua sozinha enquanto você usa o site.")}
      </p>

      {phase === "idle" && me?.user.importedAt && (
        <div className="rise d3 mt-10 flex flex-wrap justify-center gap-3">
          <button className="btn btn-primary" onClick={runImport}>
            Atualizar biblioteca
          </button>
          <button className="btn btn-ghost" onClick={analyze}>
            Só continuar a análise
          </button>
          <Link href="/descobrir" className="btn btn-ghost">
            Ir para Descobrir
          </Link>
        </div>
      )}

      {phase === "importing" && (
        <ul className="mt-10 w-full max-w-lg space-y-1.5 text-sm" aria-live="polite">
          {log.map((l, i) => (
            <li key={`${i}-${l}`} className={`fade-in truncate ${i === log.length - 1 ? "font-semibold text-white" : "text-white/35"}`}>
              {l}
            </li>
          ))}
        </ul>
      )}

      {summary && (
        <div className="rise mt-12 grid w-full max-w-xl grid-cols-2 gap-6">
          <Stat label="músicas na sua biblioteca" value={summary.tracks} />
          <Stat label="playlists suas" value={summary.playlists} />
        </div>
      )}

      {analyzing && Object.keys(pending).length > 0 && (
        <div className="rise mt-12 w-full max-w-xl text-left">
          <div className="mb-4 flex items-end justify-between">
            <span className="kicker text-lilac text-lg">Análise de cada música</span>
            <span className="display-num text-4xl text-lilac">{overall}%</span>
          </div>
          <ol>
            {kinds.map((k, i) => {
              const left = pending[k] ?? 0;
              const pct = pcts[i];
              return (
                <li key={k} className={`border-t border-white/25 py-3 ${i === kinds.length - 1 ? "border-b" : ""}`}>
                  <div className="flex items-center gap-4 text-sm">
                    <span className="w-4 text-right font-bold text-white/60">{i + 1}</span>
                    <span className="flex-1 font-semibold">{KIND_PT[k]}</span>
                    <span className="tabular-nums text-white/60">{left ? `faltam ${left}` : "✓"}</span>
                  </div>
                  <div className="ml-8 mt-2 h-[3px] overflow-hidden rounded-full bg-white/15" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={KIND_PT[k]}>
                    <div className="h-full rounded-full bg-white transition-all duration-700" style={{ width: `${pct}%` }} />
                  </div>
                </li>
              );
            })}
          </ol>
        </div>
      )}

      {phase === "ready" && (
        <div className="mt-12 w-full max-w-xl">
          {clusters.length > 0 && (
            <div className="rise d2 mb-10 text-left">
              <h2 className="kicker mb-4 text-center text-lilac text-lg">Encontramos {clusters.length} lados no seu gosto</h2>
              <RankList items={clusters.map((c) => ({ title: c.name, sub: `${c.size} músicas` }))} />
            </div>
          )}
          <div className="rise d3 flex flex-wrap justify-center gap-3">
            <Link href="/descobrir" className="btn btn-primary !px-8 !py-4 !text-base">
              Ver recomendações
            </Link>
            <Link href="/dna" className="btn btn-ghost !px-7 !py-4 !text-base">
              Ver meu DNA musical
            </Link>
          </div>
          <p className="rise d4 mt-8 text-center text-sm text-white/55">
            Tem o arquivo do histórico completo do Spotify?{" "}
            <Link href="/configuracoes#historico" className="font-semibold text-lilac underline-offset-4 hover:underline">
              Mande aqui
            </Link>{" "}
            e o modelo aprende com anos de música, não só com as últimas.
          </p>
        </div>
      )}

      {error && (
        <div role="alert" className="panel mt-10 w-full max-w-xl !border-coral/40 p-5 text-left text-sm">
          <strong className="text-coral">Algo deu errado:</strong> {error}
          <div className="mt-4">
            <button className="btn btn-ghost !py-2" onClick={() => (me?.user.importedAt || summary ? analyze() : runImport())}>
              Tentar de novo
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div>
      <CountUp to={value} className="display-num block text-lilac text-[clamp(3.4rem,8vw,5.6rem)]" />
      <div className="kicker mt-1 text-lilac text-[1rem]">{label}</div>
    </div>
  );
}
