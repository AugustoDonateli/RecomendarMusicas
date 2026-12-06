"use client";

import { useEffect, useState } from "react";
import type { SetupItem } from "@/lib/setup";

/** Aparece só quando falta configurar algo (some sozinho quando está tudo certo). */
export function SetupChecklist() {
  const [items, setItems] = useState<SetupItem[] | null>(null);
  useEffect(() => {
    let alive = true;
    fetch("/api/health", { cache: "no-store" })
      .then((r) => r.json())
      .then((d: { items?: SetupItem[] }) => alive && setItems(d.items ?? null))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  const missing = items?.filter((i) => !i.ok && i.level !== "optional") ?? [];
  if (!missing.length) return null;
  const blocking = missing.some((i) => i.level === "required");
  return (
    <div role="status" className={`card p-5 mb-10 text-sm ${blocking ? "border-div-neg/50" : "border-accent/40"}`}>
      <strong className={blocking ? "text-div-neg" : "text-accent"}>{blocking ? "Falta configurar o site antes de entrar:" : "Quase tudo pronto. Para a experiência completa:"}</strong>
      <ul className="mt-3 space-y-2">
        {missing.map((i) => (
          <li key={i.id}>
            <span className="font-medium">{i.level === "required" ? "✗" : "○"} {i.label}</span>
            <span className="text-muted">: {i.hint}</span>
          </li>
        ))}
      </ul>
      <p className="text-muted mt-3">As variáveis ficam em Vercel → Settings → Environment Variables (ou no .env.local). Depois de mudar, faça um novo deploy.</p>
    </div>
  );
}
