"use client";

// Player único embutido (Spotify iFrame API) que mede quanto de cada música você ouviu.
// É daqui que saem os sinais "ouviu até o fim", "ouviu boa parte" e "pulou".

import { useEffect, useRef, useState } from "react";

type Controller = {
  loadUri: (uri: string) => void;
  play: () => void;
  togglePlay: () => void;
  destroy: () => void;
  addListener: (event: string, cb: (e: { data: { isPaused: boolean; isBuffering: boolean; duration: number; position: number } }) => void) => void;
};
type IFrameApi = { createController: (el: HTMLElement, opts: Record<string, unknown>, cb: (c: Controller) => void) => void };

declare global {
  interface Window {
    onSpotifyIframeApiReady?: (api: IFrameApi) => void;
    __spotifyIframeApi?: IFrameApi;
  }
}

export type NowPlaying = { trackId: string; recommendationId?: string | null; name: string; artists: string[] };
export type ListenResult = { trackId: string; recommendationId?: string | null; listenedMs: number; durationMs: number; ended: boolean };

function loadApi(): Promise<IFrameApi> {
  if (window.__spotifyIframeApi) return Promise.resolve(window.__spotifyIframeApi);
  return new Promise((resolve) => {
    const prev = window.onSpotifyIframeApiReady;
    window.onSpotifyIframeApiReady = (api) => {
      window.__spotifyIframeApi = api;
      prev?.(api);
      resolve(api);
    };
    if (!document.getElementById("spotify-iframe-api")) {
      const s = document.createElement("script");
      s.id = "spotify-iframe-api";
      s.src = "https://open.spotify.com/embed/iframe-api/v1";
      s.async = true;
      document.body.appendChild(s);
    }
  });
}

export function SpotifyPlayer({ current, onListen, onEnded }: { current: NowPlaying | null; onListen: (r: ListenResult) => void; onEnded?: () => void }) {
  const holder = useRef<HTMLDivElement>(null);
  const ctrl = useRef<Controller | null>(null);
  const track = useRef<{ np: NowPlaying; listened: number; duration: number; lastPos: number; ended: boolean } | null>(null);
  const onListenRef = useRef(onListen);
  const onEndedRef = useRef(onEnded);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    onListenRef.current = onListen;
    onEndedRef.current = onEnded;
  }, [onListen, onEnded]);

  const finalize = () => {
    const t = track.current;
    track.current = null;
    if (t && (t.listened > 0 || t.ended)) {
      onListenRef.current({ trackId: t.np.trackId, recommendationId: t.np.recommendationId, listenedMs: Math.round(t.listened), durationMs: t.duration, ended: t.ended });
    }
  };

  const attach = (c: Controller) => {
    c.addListener("playback_update", (e) => {
      const t = track.current;
      if (!t) return;
      const { position, duration, isPaused, isBuffering } = e.data;
      if (duration) t.duration = duration;
      const delta = position - t.lastPos;
      if (!isPaused && !isBuffering && delta > 0 && delta < 3000) t.listened += delta;
      t.lastPos = position;
      if (!t.ended && duration > 0 && position >= duration - 1200) {
        t.ended = true;
        finalize();
        onEndedRef.current?.();
      }
    });
  };

  useEffect(() => {
    const onHide = () => finalize();
    window.addEventListener("pagehide", onHide);
    loadApi().then(() => setReady(true));
    return () => {
      window.removeEventListener("pagehide", onHide);
      finalize();
      ctrl.current?.destroy();
      ctrl.current = null;
    };
  }, []);

  // Troca de música: fecha a anterior (gera o sinal) e toca a nova.
  useEffect(() => {
    if (!ready) return;
    if (track.current?.np.trackId === current?.trackId) return;
    finalize();
    if (!current) return;
    track.current = { np: current, listened: 0, duration: 0, lastPos: 0, ended: false };
    const uri = `spotify:track:${current.trackId}`;
    if (ctrl.current) {
      ctrl.current.loadUri(uri);
      ctrl.current.play();
    } else if (holder.current && window.__spotifyIframeApi) {
      const el = document.createElement("div");
      holder.current.appendChild(el);
      window.__spotifyIframeApi.createController(el, { uri, width: "100%", height: 80 }, (c) => {
        ctrl.current = c;
        attach(c);
        c.play();
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current, ready]);

  return (
    <div className="w-full">
      <div ref={holder} className={current ? "" : "hidden"} />
      {!current && (
        <div className="hidden h-[80px] items-center gap-3 px-2 text-sm text-white/60 md:flex">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-white/10" aria-hidden>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
              <path d="M7 4.5v15l13-7.5z" />
            </svg>
          </span>
          <span>Toque numa capa para ouvir aqui. Quanto você ouve ensina o site.</span>
        </div>
      )}
    </div>
  );
}
