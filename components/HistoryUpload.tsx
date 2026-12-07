"use client";

// Upload do "Histórico de streaming estendido" do Spotify.
// O arquivo é aberto e resumido aqui no navegador (pode ter dezenas de MB); só o resumo por música vai pro servidor.

import { useRef, useState } from "react";
import { sendJson } from "@/components/client";
import { aggregateHistory, isHistoryFile, type HistorySummary } from "@/lib/history/parse";

type Phase =
  | { k: "idle" }
  | { k: "reading"; msg: string }
  | { k: "sending"; done: number; total: number }
  | { k: "analyzing"; left: number }
  | { k: "done"; s: HistorySummary; queued: number }
  | { k: "error"; msg: string };

const CHUNK = 1500;

async function readEntries(files: File[]): Promise<unknown[]> {
  const out: unknown[] = [];
  const pushJson = (name: string, text: string) => {
    try {
      const data = JSON.parse(text);
      if (Array.isArray(data)) out.push(...data);
    } catch {
      throw new Error(`Não consegui ler "${name}".`);
    }
  };
  for (const f of files) {
    if (/\.zip$/i.test(f.name)) {
      const { unzip, strFromU8 } = await import("fflate");
      const buf = new Uint8Array(await f.arrayBuffer());
      const files = await new Promise<Record<string, Uint8Array>>((res, rej) => unzip(buf, { filter: (x) => isHistoryFile(x.name) }, (err, data) => (err ? rej(err) : res(data))));
      for (const [name, bytes] of Object.entries(files)) pushJson(name, strFromU8(bytes));
    } else if (/\.json$/i.test(f.name)) {
      pushJson(f.name, await f.text());
    }
  }
  return out;
}

const fmtDate = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("pt-BR", { month: "short", year: "numeric" }) : "?");

export function HistoryUpload() {
  const [phase, setPhase] = useState<Phase>({ k: "idle" });
  const input = useRef<HTMLInputElement>(null);
  const busy = phase.k === "reading" || phase.k === "sending" || phase.k === "analyzing";

  const run = async (list: FileList | null) => {
    const files = [...(list ?? [])];
    if (!files.length) return;
    try {
      setPhase({ k: "reading", msg: "Abrindo o arquivo…" });
      const entries = await readEntries(files);
      setPhase({ k: "reading", msg: `Resumindo ${entries.length.toLocaleString("pt-BR")} reproduções…` });
      await new Promise((r) => setTimeout(r, 30));
      const s = aggregateHistory(entries);
      // Só manda o que ensina algo: ouvidas de verdade, ou puladas várias vezes.
      const items = s.items.filter((it) => it.streams > 0 || it.skips >= 2).sort((a, b) => b.streams - a.streams);
      if (!items.length) throw new Error("Não achei músicas nesse arquivo. Mande o zip (ou os arquivos Streaming_History_Audio_*.json) do histórico estendido.");
      const total = Math.ceil(items.length / CHUNK);
      let queued = 0;
      for (let i = 0; i < total; i++) {
        setPhase({ k: "sending", done: i, total });
        const r = await sendJson<{ queued?: number }>("/api/history", { items: items.slice(i * CHUNK, (i + 1) * CHUNK), final: i === total - 1 });
        queued = r.queued ?? queued;
      }
      // Analisa já um pouco das mais ouvidas (o resto continua sozinho todo dia).
      for (let t = 0; t < 6; t++) {
        const r = await sendJson<{ pending: Record<string, number>; done: boolean }>("/api/enrich/tick", {}).catch(() => null);
        if (!r) break;
        const left = Object.values(r.pending).reduce((a, b) => a + b, 0);
        setPhase({ k: "analyzing", left });
        if (r.done) break;
      }
      await sendJson("/api/model?dossier=skip", {}).catch(() => {});
      setPhase({ k: "done", s, queued });
    } catch (e) {
      setPhase({ k: "error", msg: (e as Error).message });
    } finally {
      if (input.current) input.current.value = "";
    }
  };

  return (
    <div className="panel p-5">
      <ol className="space-y-1.5 text-sm text-white/70">
        <li>
          <span className="font-bold text-white">1.</span> No Spotify: Conta → Privacidade → <em>Baixar seus dados</em>.
        </li>
        <li>
          <span className="font-bold text-white">2.</span> Marque <strong className="text-white">Histórico de streaming estendido</strong> (chega por e-mail, pode levar alguns dias).
        </li>
        <li>
          <span className="font-bold text-white">3.</span> Mande aqui o <strong className="text-white">.zip</strong> inteiro. Ele é aberto no seu navegador; só vai pro site o resumo por música.
        </li>
      </ol>

      <div className="mt-5 flex flex-wrap items-center gap-3">
        <button className="btn btn-lilac" disabled={busy} onClick={() => input.current?.click()}>
          {busy ? "Enviando…" : phase.k === "done" ? "Mandar outro arquivo" : "Escolher arquivo"}
        </button>
        <input ref={input} type="file" accept=".zip,.json,application/zip,application/json" multiple hidden onChange={(e) => run(e.target.files)} />
        <span aria-live="polite" className="text-sm text-white/60">
          {phase.k === "reading" && phase.msg}
          {phase.k === "sending" && `Enviando ${phase.done + 1} de ${phase.total}…`}
          {phase.k === "analyzing" && `Analisando as mais ouvidas… (${phase.left.toLocaleString("pt-BR")} na fila)`}
        </span>
      </div>

      {phase.k === "sending" && (
        <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-white/10">
          <div className="h-full rounded-full bg-lilac transition-[width] duration-500" style={{ width: `${((phase.done + 0.5) / phase.total) * 100}%` }} />
        </div>
      )}

      {phase.k === "done" && (
        <div className="rise mt-5 grid grid-cols-3 gap-3 border-t border-white/10 pt-5 text-center">
          <Stat n={phase.s.items.length.toLocaleString("pt-BR")} label="músicas" />
          <Stat n={Math.round(phase.s.hours).toLocaleString("pt-BR")} label="horas ouvidas" />
          <Stat n={`${fmtDate(phase.s.from)} – ${fmtDate(phase.s.to)}`} label="período" small />
          <p className="col-span-3 mt-1 text-sm text-white/60">
            Pronto: o modelo já reaprendeu com isso. Nada que você já ouviu volta como recomendação, e o que você só pulava conta contra.
            {phase.queued > 0 && ` As ${phase.queued.toLocaleString("pt-BR")} mais ouvidas continuam sendo analisadas sozinhas.`}
          </p>
        </div>
      )}

      {phase.k === "error" && (
        <p role="alert" className="mt-4 text-sm text-coral">
          {phase.msg}
        </p>
      )}
    </div>
  );
}

function Stat({ n, label, small }: { n: string; label: string; small?: boolean }) {
  return (
    <div>
      <div className={`display-num text-lilac ${small ? "text-lg leading-tight md:text-xl" : "text-3xl"}`}>{n}</div>
      <div className="mt-1 text-xs text-white/55">{label}</div>
    </div>
  );
}
