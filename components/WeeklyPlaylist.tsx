"use client";

import { useEffect, useState } from "react";
import { getJson, sendJson, streamNdjson } from "@/components/client";

type Weekly = { enabled: boolean; playlistId: string | null; updatedAt: string | null; url: string | null };

const DAY_MS = 86_400_000;

function nextIn(updatedAt: string | null) {
  if (!updatedAt) return null;
  const days = Math.max(0, Math.ceil((new Date(updatedAt).getTime() + 7 * DAY_MS - Date.now()) / DAY_MS));
  return days <= 1 ? "amanhã" : `em ${days} dias`;
}

export function WeeklyPlaylist() {
  const [w, setW] = useState<Weekly | null>(null);
  const [busy, setBusy] = useState<{ msg: string; pct: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getJson<Weekly>("/api/weekly")
      .then(setW)
      .catch((e) => setError(e.message));
  }, []);

  const generate = async () => {
    setError(null);
    setBusy({ msg: "Começando…", pct: 2 });
    try {
      await streamNdjson("/api/weekly", {}, (m) => {
        if (m.type === "progress") setBusy({ msg: String(m.message), pct: Number(m.pct) });
        if (m.type === "result") setW((cur) => ({ ...(cur ?? { enabled: true }), playlistId: String(m.playlistId), updatedAt: String(m.updatedAt), url: String(m.url) }) as Weekly);
      });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const toggle = async (enabled: boolean) => {
    setError(null);
    try {
      const r = await sendJson<Weekly>("/api/weekly", { enabled }, "PUT");
      setW(r);
      if (enabled && !r.updatedAt) await generate();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  if (!w) return <div className="panel h-[92px] animate-pulse p-5" />;
  return (
    <div className="panel p-0">
      <label className="flex items-center justify-between gap-4 px-5 py-4">
        <span>
          <span className="block font-semibold">Renovar toda semana no meu Spotify</span>
          <span className="mt-0.5 block text-sm text-white/55">Uma playlist privada “garimpo da semana” com 30 novidades. Tirar uma música dela ensina o que você não curte.</span>
        </span>
        <input type="checkbox" role="switch" checked={w.enabled} disabled={!!busy} onChange={(e) => toggle(e.target.checked)} className="switch" />
      </label>

      {(w.updatedAt || busy) && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 px-5 py-4 text-sm">
          {busy ? (
            <div className="w-full">
              <div aria-live="polite" className="text-white/70">
                {busy.msg}
              </div>
              <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/10">
                <div className="h-full rounded-full bg-lilac transition-[width] duration-700" style={{ width: `${Math.max(4, busy.pct)}%` }} />
              </div>
            </div>
          ) : (
            <>
              <span className="text-white/60">
                Atualizada em {new Date(w.updatedAt!).toLocaleDateString("pt-BR", { day: "numeric", month: "long" })}
                {w.enabled && <> · próxima {nextIn(w.updatedAt)}</>}
              </span>
              <span className="flex gap-2">
                <button className="chip !py-1.5 !text-xs" onClick={generate}>
                  Renovar agora
                </button>
                {w.url && (
                  <a href={w.url} target="_blank" rel="noreferrer" className="btn btn-lilac !px-4 !py-1.5 !text-xs">
                    Abrir no Spotify
                  </a>
                )}
              </span>
            </>
          )}
        </div>
      )}

      {error && (
        <p role="alert" className="border-t border-white/10 px-5 py-3 text-sm text-coral">
          {error}
        </p>
      )}
    </div>
  );
}
