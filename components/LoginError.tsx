"use client";

import { useSyncExternalStore } from "react";

const noop = () => () => {};

/** Mostra o erro do login (vem em ?erro=...). */
export function LoginError() {
  const msg = useSyncExternalStore(
    noop,
    () => new URLSearchParams(window.location.search).get("erro"),
    () => null,
  );
  if (!msg) return null;
  return (
    <div role="alert" className="card border-div-neg/50 p-4 mb-10 text-sm">
      <strong className="text-div-neg">Não deu para entrar:</strong> {msg}
    </div>
  );
}
