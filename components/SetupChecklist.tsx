"use client";

import { useEffect, useState } from "react";
import type { SetupItem } from "@/lib/setup";

/** Aparece só quando falta configurar algo (some sozinho quando está tudo certo). */
export function SetupChecklist({ className = "" }: { className?: string }) {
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
    <div role="status" data-interactive className={`panel p-5 text-left text-sm ${blocking ? "!border-coral/40" : "!border-lilac/30"} ${className}`}>
      <strong className={`kicker block text-[15px] ${blocking ? "text-coral" : "text-lilac"}`}>
        {blocking ? "Falta configurar o site antes de entrar:" : "Quase tudo pronto. Para a experiência completa:"}
      </strong>
      <ul className="mt-3">
        {missing.map((i) => (
          <li key={i.id} className="rule-soft flex gap-3 py-2.5">
            <span className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full text-[10px] font-black ${i.level === "required" ? "bg-coral text-[#2a0f10]" : "bg-lilac text-accent-ink"}`}>
              {i.level === "required" ? "✗" : "○"}
            </span>
            <span>
              <span className="font-semibold">{i.label}</span>
              <span className="text-muted">: {i.hint}</span>
            </span>
          </li>
        ))}
      </ul>
      <p className="rule-soft pt-3 text-muted">As variáveis ficam em Vercel → Settings → Environment Variables (ou no .env.local). Depois de mudar, faça um novo deploy.</p>
    </div>
  );
}
