"use client";

// Prévias de 30 s (Deezer), uma tocando por vez. Usadas no modo deslizar e no pacote do dia.

import { useCallback, useEffect, useRef, useState } from "react";
import { getJson } from "@/components/client";

const urls = new Map<string, Promise<string | null>>();

/** Busca (e guarda) o link da prévia. Dá pra chamar antes, pra próxima carta já estar pronta. */
export function previewUrl(trackId: string): Promise<string | null> {
  let p = urls.get(trackId);
  if (!p) {
    p = getJson<{ url: string | null }>(`/api/preview?trackId=${trackId}`)
      .then((r) => r.url)
      .catch(() => null);
    urls.set(trackId, p);
  }
  return p;
}

export type PreviewState = { trackId: string | null; playing: boolean; progress: number; missing: boolean };

export function usePreview() {
  const audio = useRef<HTMLAudioElement | null>(null);
  const heard = useRef(0);
  const want = useRef<string | null>(null);
  const [state, setState] = useState<PreviewState>({ trackId: null, playing: false, progress: 0, missing: false });

  const el = useCallback(() => {
    if (!audio.current) {
      const a = new Audio();
      a.preload = "auto";
      a.addEventListener("timeupdate", () => {
        heard.current = Math.max(heard.current, a.currentTime * 1000);
        setState((s) => ({ ...s, progress: a.duration ? a.currentTime / a.duration : 0 }));
      });
      a.addEventListener("play", () => setState((s) => ({ ...s, playing: true })));
      a.addEventListener("pause", () => setState((s) => ({ ...s, playing: false })));
      a.addEventListener("ended", () => setState((s) => ({ ...s, playing: false, progress: 1 })));
      audio.current = a;
    }
    return audio.current;
  }, []);

  /** Chame dentro de um clique: libera o áudio no celular. */
  const unlock = useCallback(() => {
    el()
      .play()
      .catch(() => {});
  }, [el]);

  const play = useCallback(
    async (trackId: string) => {
      want.current = trackId;
      heard.current = 0;
      const a = el();
      a.pause();
      setState({ trackId, playing: false, progress: 0, missing: false });
      const url = await previewUrl(trackId);
      if (want.current !== trackId) return; // já trocou de música
      if (!url) {
        setState((s) => ({ ...s, missing: true }));
        return;
      }
      a.src = url;
      a.currentTime = 0;
      a.play().catch(() => setState((s) => ({ ...s, playing: false })));
    },
    [el],
  );

  const stop = useCallback(() => {
    want.current = null;
    audio.current?.pause();
  }, []);

  const toggle = useCallback(() => {
    const a = audio.current;
    if (!a || !a.src) return;
    if (a.paused) a.play().catch(() => {});
    else a.pause();
  }, []);

  /** Quanto da prévia atual foi ouvido (ms). */
  const heardMs = useCallback(() => Math.round(heard.current), []);

  useEffect(
    () => () => {
      audio.current?.pause();
      audio.current = null;
    },
    [],
  );

  return { state, play, stop, toggle, unlock, heardMs };
}
