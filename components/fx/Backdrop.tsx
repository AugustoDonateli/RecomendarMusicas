"use client";

// O fundo vivo do site: um canvas WebGL em baixa resolução (o brilho é desfocado mesmo),
// atrás de tudo. Cada tela pede o seu "clima" com useBackdrop() e o fundo muda suavemente.
// Nas stories, slide() troca de clima "de página": o fundo atual sobe e o próximo entra por baixo.

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { FRAG, VERT } from "./thermalShader";

export type BackdropTarget = {
  /** Pesos dos motivos: manchas, ondas, portal (0..1). */
  mix?: [number, number, number];
  /** Muda a posição das manchas (troca com um "apagar e acender" rápido). */
  seed?: number;
  /** Intensidade do brilho (0..1). */
  energy?: number;
  /** Velocidade do movimento (1 = normal). */
  speed?: number;
  /** Banho roxo de baixo pra cima (0..1). */
  wash?: number;
  /** Riscos de hiperespaço (0..1). */
  warp?: number;
};

type State = Required<BackdropTarget>;
const DEFAULT: State = { mix: [0.7, 0, 0], seed: 1, energy: 0.55, speed: 1, wash: 0, warp: 0 };

/** Curva das trocas de tela (a mesma do CSS: --ease-slide). */
export const SLIDE_MS = 650;
const SLIDE_EASE = cubicBezier(0.76, 0, 0.24, 1);

type Api = {
  set: (t: BackdropTarget) => void;
  /** Troca de clima deslizando: dir 1 = a tela sobe (avançar), -1 = desce (voltar). */
  slide: (t: BackdropTarget, dir: 1 | -1, ms?: number) => void;
};
const Ctx = createContext<Api | null>(null);

/** Acesso direto ao fundo (as stories usam pra deslizar junto com a tela). */
export function useBackdropApi() {
  return useContext(Ctx);
}

/** A tela pede um clima de fundo (ex.: ondas na abertura, manchas nos números). null = não mexe (outra tela manda). */
export function useBackdrop(target: BackdropTarget | null) {
  const ctx = useContext(Ctx);
  const key = target ? JSON.stringify(target) : null;
  useEffect(() => {
    if (key) ctx?.set(JSON.parse(key) as BackdropTarget);
  }, [ctx, key]);
}

export function BackdropProvider({ children }: { children: ReactNode }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const target = useRef<State>({ ...DEFAULT });
  const trans = useRef<{ b: State; dir: 1 | -1; ms: number; t0: number; prev?: State } | null>(null);
  const [api] = useState<Api>(() => ({
    set: (t: BackdropTarget) => {
      // Motivos que a tela não citou voltam a zero (cada tela descreve o clima inteiro).
      target.current = { ...DEFAULT, seed: target.current.seed, ...t };
    },
    slide: (t: BackdropTarget, dir: 1 | -1, ms = SLIDE_MS) => {
      const b = { ...DEFAULT, seed: target.current.seed, ...t };
      target.current = b;
      // Se a troca anterior ainda estava no meio, ela termina na hora (a nova parte da tela de destino dela).
      trans.current = { b, dir, ms, t0: -1, prev: trans.current?.b };
    },
  }));

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const gl = canvas.getContext("webgl", { antialias: false, alpha: false, premultipliedAlpha: false, powerPreference: "low-power" });
    if (!gl) {
      canvas.dataset.fallback = "1";
      return;
    }
    const compile = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? "shader");
      return s;
    };
    let prog: WebGLProgram;
    try {
      prog = gl.createProgram()!;
      gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERT));
      gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FRAG));
      gl.linkProgram(prog);
      gl.useProgram(prog);
    } catch {
      canvas.dataset.fallback = "1";
      return;
    }
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const aPos = gl.getAttribLocation(prog, "aPos");
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
    const u = (n: string) => gl.getUniformLocation(prog, n);
    const uRes = u("uRes"),
      uTime = u("uTime"),
      uMix = u("uMix"),
      uSeed = u("uSeed"),
      uEnergy = u("uEnergy"),
      uTint = u("uTint"),
      uWash = u("uWash"),
      uWarp = u("uWarp");
    const uMixB = u("uMixB"),
      uSeedB = u("uSeedB"),
      uEnergyB = u("uEnergyB"),
      uWashB = u("uWashB"),
      uWarpB = u("uWarpB");
    const uTrans = u("uTrans"),
      uSplit = u("uSplit"),
      uDir = u("uDir"),
      uK = u("uK");

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const cur = { mix: [...DEFAULT.mix] as number[], energy: DEFAULT.energy, seed: DEFAULT.seed, speed: 1, fade: 1, wash: 0, warp: 0 };
    let time = 7 + Math.random() * 20;
    let last = performance.now();
    let raf = 0;
    let w = 0,
      h = 0;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5); // o brilho é desfocado: resolução alta não aparece
      const scale = window.innerWidth < 768 ? 0.34 : 0.42; // celular: menos pixels (é tudo desfocado mesmo)
      w = Math.max(2, Math.round(window.innerWidth * dpr * scale));
      h = Math.max(2, Math.round(window.innerHeight * dpr * scale));
      canvas.width = w;
      canvas.height = h;
      gl.viewport(0, 0, w, h);
    };
    resize();
    window.addEventListener("resize", resize);

    const draw = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const tg = target.current;
      // Troca de tela deslizando: a tela atual fica parada no clima dela enquanto sobe; no fim, vira a nova.
      const tr = reduced ? null : trans.current;
      let split = 0;
      if (tr) {
        if (tr.t0 < 0) {
          tr.t0 = now;
          const p = tr.prev;
          if (p) Object.assign(cur, { mix: [...p.mix], energy: p.energy, seed: p.seed, speed: p.speed, wash: p.wash, warp: p.warp, fade: 1 });
        }
        split = SLIDE_EASE(Math.min(1, (now - tr.t0) / tr.ms));
        if (now - tr.t0 >= tr.ms) {
          Object.assign(cur, { mix: [...tr.b.mix], energy: tr.b.energy, seed: tr.b.seed, speed: tr.b.speed, wash: tr.b.wash, warp: tr.b.warp, fade: 1 });
          trans.current = null;
        }
      }
      const sliding = !!trans.current && !reduced;
      if (!sliding) {
        const k = 1 - Math.exp(-dt * 2.2); // suavização
        // Troca de "semente": apaga as manchas, troca, acende de novo.
        const swapping = tg.seed !== cur.seed;
        cur.fade += ((swapping ? 0 : 1) - cur.fade) * (1 - Math.exp(-dt * 6));
        if (swapping && cur.fade < 0.03) cur.seed = tg.seed;
        for (let i = 0; i < 3; i++) cur.mix[i] += (tg.mix[i] - cur.mix[i]) * k;
        cur.energy += (tg.energy - cur.energy) * k;
        cur.speed += (tg.speed - cur.speed) * k;
        cur.wash += (tg.wash - cur.wash) * k;
        cur.warp += (tg.warp - cur.warp) * k;
      }
      time += dt * cur.speed;

      gl.uniform2f(uRes, w, h);
      gl.uniform1f(uTime, time);
      gl.uniform3f(uMix, cur.mix[0] * cur.fade, cur.mix[1], cur.mix[2]);
      gl.uniform1f(uSeed, cur.seed);
      gl.uniform1f(uEnergy, cur.energy);
      gl.uniform3f(uTint, 0.11, 0.11, 0.11); // #1c1c1c, o cinza-carvão da referência
      gl.uniform1f(uWash, cur.wash);
      gl.uniform1f(uWarp, cur.warp);
      gl.uniform1f(uTrans, sliding ? 1 : 0);
      if (sliding && tr) {
        const b = tr.b;
        gl.uniform3f(uMixB, b.mix[0], b.mix[1], b.mix[2]);
        gl.uniform1f(uSeedB, b.seed);
        gl.uniform1f(uEnergyB, b.energy);
        gl.uniform1f(uWashB, b.wash);
        gl.uniform1f(uWarpB, b.warp);
        gl.uniform1f(uSplit, split);
        gl.uniform1f(uDir, tr.dir);
        gl.uniform1f(uK, 1 / 1.06); // o canvas é 6% maior que a janela (scale-[1.06])
      }
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      if (!reduced) raf = requestAnimationFrame(draw);
    };

    const onVis = () => {
      cancelAnimationFrame(raf);
      if (!document.hidden) {
        last = performance.now();
        raf = requestAnimationFrame(draw);
      }
    };
    document.addEventListener("visibilitychange", onVis);
    if (reduced) {
      // Sem animação: um quadro, redesenhado quando a tela pede outro clima.
      const id = window.setInterval(() => {
        const tg = target.current;
        trans.current = null;
        cur.mix = [...tg.mix];
        cur.energy = tg.energy;
        cur.seed = tg.seed;
        cur.wash = tg.wash;
        cur.warp = tg.warp;
        draw(performance.now());
      }, 400);
      draw(performance.now());
      return () => {
        window.clearInterval(id);
        window.removeEventListener("resize", resize);
        document.removeEventListener("visibilitychange", onVis);
      };
    }
    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);

  return (
    <Ctx.Provider value={api}>
      <canvas
        ref={canvasRef}
        aria-hidden
        className="fixed inset-0 -z-10 h-full w-full scale-[1.06] blur-[5px] data-[fallback=1]:bg-[radial-gradient(60%_40%_at_10%_0%,#5b46d6aa,transparent),radial-gradient(50%_35%_at_95%_100%,#2fb6c4aa,transparent),radial-gradient(40%_30%_at_80%_0%,#ff6f8666,transparent)]"
      />
      {children}
      <div className="grain" aria-hidden />
    </Ctx.Provider>
  );
}

/** cubic-bezier(x1, y1, x2, y2) do CSS, como função 0..1 → 0..1. */
function cubicBezier(x1: number, y1: number, x2: number, y2: number) {
  const bez = (t: number, a: number, b: number) => 3 * a * t * (1 - t) ** 2 + 3 * b * t * t * (1 - t) + t ** 3;
  return (x: number) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let lo = 0,
      hi = 1,
      t = x;
    for (let i = 0; i < 24; i++) {
      t = (lo + hi) / 2;
      if (bez(t, x1, x2) < x) lo = t;
      else hi = t;
    }
    return bez(t, y1, y2);
  };
}
