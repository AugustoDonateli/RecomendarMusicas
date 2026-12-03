"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { getJson, sendJson, streamNdjson, type Me } from "@/components/client";

const KIND_PT: Record<string, string> = {
  lastfm_track: "Tags e popularidade (Last.fm)",
  lastfm_artist: "Perfil dos artistas",
  audio: "Áudio: energia, clima, dançabilidade",
  deezer: "BPM e data de lançamento",
  musicbrainz: "Ano do primeiro lançamento",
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

  const addLog = (s: string) => setLog((l) => (l[l.length - 1] === s ? l : [...l.slice(-7), s]));

  const analyze = useCallback(async () => {
    setPhase("analyzing");
    let modelBuilt = false;
    let failures = 0;
    let ticks = 0;
    for (;;) {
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

  return (
    <div className="py-12 max-w-3xl">
      <h1 className="text-3xl font-bold tracking-tight">{phase === "ready" ? "Pronto para recomendar." : "Lendo seu gosto musical"}</h1>
      <p className="text-muted mt-2">
        {phase === "idle" && me?.user.importedAt && "Sua biblioteca já foi importada. Você pode atualizar com o que ouviu desde então."}
        {phase === "importing" && "Lendo suas mais ouvidas, curtidas e playlists no Spotify…"}
        {phase === "analyzing" && "Analisando cada música: tags, áudio, época, popularidade e o olhar da IA. Na primeira vez leva alguns minutos."}
        {phase === "modeling" && "Montando o seu modelo pessoal e encontrando seus diferentes lados musicais…"}
        {phase === "ready" && (done ? "Análise completa." : "Seu modelo já está pronto. A análise fina continua aqui enquanto a página estiver aberta.")}
      </p>

      {phase === "idle" && me?.user.importedAt && (
        <div className="mt-8 flex gap-3">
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

      {summary && (
        <div className="mt-8 grid grid-cols-2 gap-4">
          <Stat label="músicas na sua biblioteca" value={summary.tracks} />
          <Stat label="playlists suas" value={summary.playlists} />
        </div>
      )}

      {phase === "importing" && (
        <ul className="mt-8 space-y-1 text-sm text-muted font-mono">
          {log.map((l, i) => (
            <li key={i} className={i === log.length - 1 ? "text-foreground" : ""}>
              {i === log.length - 1 ? "› " : "  "}
              {l}
            </li>
          ))}
        </ul>
      )}

      {(phase === "analyzing" || phase === "modeling" || phase === "ready") && Object.keys(pending).length > 0 && (
        <div className="card p-6 mt-8 space-y-4">
          {kinds.map((k) => {
            const max = maxRef.current[k] ?? 0;
            const left = pending[k] ?? 0;
            const pct = max ? Math.round(100 * (1 - left / max)) : 100;
            return (
              <div key={k}>
                <div className="flex justify-between text-sm mb-1.5">
                  <span>{KIND_PT[k]}</span>
                  <span className="text-muted tabular-nums">{left ? `faltam ${left}` : "✓"}</span>
                </div>
                <div className="h-2 rounded-full bg-surface-2 overflow-hidden" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={KIND_PT[k]}>
                  <div className="h-full bg-accent transition-all duration-700" style={{ width: `${pct}%` }} />
                </div>
              </div>
            );
          })}
        </div>
      )}

      {phase === "ready" && (
        <div className="mt-8">
          {clusters.length > 0 && (
            <>
              <h2 className="font-semibold mb-3">Encontramos {clusters.length} lados no seu gosto</h2>
              <div className="flex flex-wrap gap-2 mb-8">
                {clusters.map((c) => (
                  <span key={c.id} className="chip">
                    {c.name} <span className="text-muted">· {c.size}</span>
                  </span>
                ))}
              </div>
            </>
          )}
          <div className="flex gap-3">
            <Link href="/descobrir" className="btn btn-primary">
              Ver recomendações
            </Link>
            <Link href="/dna" className="btn btn-ghost">
              Ver meu DNA musical
            </Link>
          </div>
        </div>
      )}

      {error && (
        <div role="alert" className="card border-div-neg/50 p-4 mt-8 text-sm">
          <strong className="text-div-neg">Algo deu errado:</strong> {error}
          <div className="mt-3">
            <button className="btn btn-ghost !py-1.5" onClick={() => (me?.user.importedAt || summary ? analyze() : runImport())}>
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
    <div className="card p-5">
      <div className="text-3xl font-bold tabular-nums">{value.toLocaleString("pt-BR")}</div>
      <div className="text-sm text-muted mt-1">{label}</div>
    </div>
  );
}
