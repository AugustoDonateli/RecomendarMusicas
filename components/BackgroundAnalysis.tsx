"use client";

// A análise das músicas continua enquanto a pessoa usa o site (antes só andava com a página de
// importação aberta). Quando termina, o modelo é refeito com tudo o que foi descoberto.

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { heavyWorkRunning, sendJson } from "@/components/client";

type Tick = { processed: number; pending: Record<string, number>; batchesInFlight: number; done: boolean };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let running = false; // um laço por aba, mesmo trocando de página

export function BackgroundAnalysis({ active }: { active: boolean }) {
  const path = usePathname();
  const pathRef = useRef(path);
  useEffect(() => {
    pathRef.current = path;
  }, [path]);

  useEffect(() => {
    if (!active || running) return;
    running = true;
    let stop = false;
    (async () => {
      let failures = 0;
      let worked = false;
      while (!stop) {
        // A página de importação conduz a própria análise; recomendação em andamento tem prioridade.
        if (pathRef.current === "/importar" || heavyWorkRunning() || document.hidden) {
          await sleep(3000);
          continue;
        }
        try {
          const r = await sendJson<Tick>("/api/enrich/tick", {});
          failures = 0;
          worked ||= r.processed > 0;
          if (r.done) {
            if (worked) await sendJson("/api/model?dossier=skip", {}).catch(() => {});
            break;
          }
          const onlyAi = Object.entries(r.pending).every(([k, v]) => k === "ai" || v === 0);
          // Só faltam os lotes da IA (terminam sozinhos) ou nada andou: confere de novo daqui a pouco.
          if (onlyAi && r.batchesInFlight > 0) await sleep(30000);
          else if (r.processed === 0) await sleep(15000);
        } catch {
          if (++failures >= 5) break;
          await sleep(5000 * failures);
        }
      }
      running = false;
    })();
    return () => {
      stop = true;
    };
  }, [active]);

  return null;
}
