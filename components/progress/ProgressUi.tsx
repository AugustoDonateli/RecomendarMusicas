"use client";

// A cápsula de progresso na barra de cima e os avisos (toasts). Aparecem em qualquer página:
// dá pra explorar o site enquanto a biblioteca é lida, a análise roda ou a lista é garimpada.

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { dismiss, getState, headline, useProgress } from "@/components/progress/store";

/** Anel de progresso (ou girando, quando ainda não dá pra medir). */
export function Ring({ pct, size = 22, stroke = 2.6, className = "" }: { pct: number | null; size?: number; stroke?: number; className?: string }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className={`${pct === null ? "animate-spin" : ""} -rotate-90 ${className}`} aria-hidden>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#ffffff26" strokeWidth={stroke} />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke="currentColor"
        strokeWidth={stroke}
        strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={pct === null ? c * 0.72 : c * (1 - Math.max(0.03, pct / 100))}
        style={{ transition: "stroke-dashoffset 700ms var(--ease-out)" }}
      />
    </svg>
  );
}

export function ProgressPill() {
  const h = useProgress(headline);
  const offline = useProgress((s) => s.offline);
  if (!h) return null;
  return (
    <Link
      href={h.href}
      className="fade-in group flex items-center gap-2 rounded-full border border-white/12 bg-white/[0.07] py-1.5 pl-1.5 pr-3 text-[0.8rem] font-semibold text-white/90 transition-colors hover:bg-white/[0.12]"
      title={offline ? "Sem conexão: tentando de novo" : `${h.label}${h.pct !== null ? ` · ${h.pct}%` : ""}`}
      aria-label={`${h.label}${h.pct !== null ? `, ${h.pct}%` : ""}`}
    >
      <span className="relative grid place-items-center text-lilac">
        <Ring pct={h.busy ? h.pct : 100} />
        {h.pct !== null && <span className="absolute text-[0.55rem] font-bold tabular-nums text-white">{h.pct}</span>}
      </span>
      <span className="hidden max-w-[16rem] truncate sm:inline">{offline ? "Reconectando…" : h.label}</span>
    </Link>
  );
}

export function Toaster() {
  const toasts = useProgress((s) => s.toasts);
  const path = usePathname();
  // Chegou aonde o aviso apontava (por qualquer caminho): ele já cumpriu o papel.
  useEffect(() => {
    for (const t of getState().toasts) if (t.href === path) dismiss(t.id);
  }, [path]);
  if (!toasts.length) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[max(1rem,env(safe-area-inset-bottom))] z-50 flex flex-col-reverse items-center gap-2 px-3 md:inset-x-auto md:bottom-auto md:right-5 md:top-[5.75rem] md:flex-col md:items-end" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className="pop pointer-events-auto panel flex w-full max-w-sm items-start gap-3 !rounded-2xl p-4 shadow-[0_20px_60px_-20px_#000]">
          <span className={`mt-1 h-2.5 w-2.5 shrink-0 rounded-full ${t.tone === "bad" ? "bg-coral" : "bg-lilac"}`} aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="font-bold leading-snug">{t.title}</p>
            {t.body && <p className="mt-0.5 text-sm text-white/65">{t.body}</p>}
            {t.href && (
              <Link href={t.href} onClick={() => dismiss(t.id)} className="mt-2.5 inline-flex text-sm font-bold text-lilac underline-offset-4 hover:underline">
                {t.action ?? "Ver"} →
              </Link>
            )}
          </div>
          <button onClick={() => dismiss(t.id)} className="-m-1 rounded-full p-1 text-white/50 hover:text-white" aria-label="Fechar aviso">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden>
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
      ))}
    </div>
  );
}
