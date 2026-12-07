"use client";

import { useState, useSyncExternalStore } from "react";

const noop = () => () => {};

/** Mostra o erro do login (vem em ?erro=...) como um aviso no topo. */
export function LoginError() {
  const msg = useSyncExternalStore(
    noop,
    () => new URLSearchParams(window.location.search).get("erro"),
    () => null,
  );
  const [closed, setClosed] = useState(false);
  if (!msg || closed) return null;
  return (
    <div
      role="alert"
      className="pop fixed left-1/2 top-24 z-50 flex w-[min(560px,92vw)] -translate-x-1/2 items-start gap-3 rounded-2xl border border-coral/40 bg-[#1d1414e6] p-4 text-sm shadow-2xl backdrop-blur-xl"
    >
      <span className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full bg-coral text-xs font-black text-[#2a0f10]">!</span>
      <p className="flex-1 leading-relaxed">
        <strong className="text-coral">Não deu para entrar:</strong> {msg}
      </p>
      <button onClick={() => setClosed(true)} aria-label="Fechar aviso" className="-m-1 rounded-full p-1 text-white/60 hover:text-white">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden>
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      </button>
    </div>
  );
}
