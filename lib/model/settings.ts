// Configurações do perfil que o site aprende sozinho, aos poucos.
// Cada controle escalar tem três modos:
//  - auto:   o site ajusta o valor a partir do que você ouve (deriva limitada por dia);
//  - manual: você mexeu — vira um "prior forte", que ainda se move bem devagar;
//  - locked: cadeado — ninguém mexe.

import { SCALAR_KEYS, type ScalarKey, type Scalars } from "@/lib/types";
import { clamp } from "@/lib/util/text";

export type ScalarMode = "auto" | "manual" | "locked";

export type ScalarSetting = {
  mode: ScalarMode;
  value: number; // valor escolhido pelo usuário (manual/locked)
  learned: number; // o que o site acredita
  driftDay: string; // AAAA-MM-DD da última deriva
  driftToday: number; // quanto já mudou hoje
  evidence: number; // quantos sinais já moveram este controle
};

export type SourceToggles = {
  top_short: boolean;
  top_medium: boolean;
  top_long: boolean;
  saved: boolean;
  recent: boolean;
  playlists: boolean;
  history: boolean;
  excludedPlaylists: string[];
};

export type UserSettings = {
  scalars: Record<ScalarKey, ScalarSetting>;
  excludedArtists: string[];
  excludedTags: string[];
  languages: string[]; // vazio = qualquer idioma
  aiFilter: boolean; // esconder música provavelmente gerada por IA
  maxPerArtist: number;
  sources: SourceToggles;
};

export const SCALAR_INFO: Record<ScalarKey, { label: string; left: string; right: string; tolerance: number }> = {
  niche: { label: "Nicho ↔ popular", left: "mais popular", right: "mais nichado", tolerance: 0.2 },
  energy: { label: "Energia", left: "calma", right: "agitada", tolerance: 0.2 },
  era: { label: "Época", left: "antigas", right: "recentes", tolerance: 0.12 },
  discovery: { label: "Familiar ↔ descoberta", left: "parecido com o que já ouço", right: "longe da minha bolha", tolerance: 0.25 },
  instrumental: { label: "Vocal ↔ instrumental", left: "com vocal", right: "instrumental", tolerance: 0.25 },
};

/** Deriva máxima por dia em cada modo — é isso que deixa o aprendizado sutil. */
const MAX_DAILY_DRIFT: Record<ScalarMode, number> = { auto: 0.06, manual: 0.015, locked: 0 };
const BASE_RATE = 0.08;

const DEFAULT_LEARNED: Record<ScalarKey, number> = { niche: 0.5, energy: 0.5, era: 0.8, discovery: 0.35, instrumental: 0.1 };

export function today(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function defaultSettings(): UserSettings {
  const scalars = Object.fromEntries(
    SCALAR_KEYS.map((k) => [
      k,
      { mode: "auto", value: DEFAULT_LEARNED[k], learned: DEFAULT_LEARNED[k], driftDay: "", driftToday: 0, evidence: 0 },
    ]),
  ) as Record<ScalarKey, ScalarSetting>;
  return {
    scalars,
    excludedArtists: [],
    excludedTags: [],
    languages: [],
    aiFilter: true,
    maxPerArtist: 2,
    sources: { top_short: true, top_medium: true, top_long: true, saved: true, recent: true, playlists: true, history: true, excludedPlaylists: [] },
  };
}

/** Garante que configurações antigas/incompletas tenham todos os campos. */
export function normalizeSettings(raw: unknown): UserSettings {
  const base = defaultSettings();
  if (!raw || typeof raw !== "object") return base;
  const r = raw as Partial<UserSettings>;
  const scalars = { ...base.scalars };
  for (const k of SCALAR_KEYS) {
    const s = r.scalars?.[k];
    if (s) scalars[k] = { ...base.scalars[k], ...s, value: clamp(s.value ?? base.scalars[k].value), learned: clamp(s.learned ?? base.scalars[k].learned) };
  }
  return {
    ...base,
    ...r,
    scalars,
    sources: { ...base.sources, ...(r.sources ?? {}) },
    maxPerArtist: Math.max(1, Math.min(5, r.maxPerArtist ?? base.maxPerArtist)),
  };
}

/** Valor efetivo usado no ranking. */
export function effectiveValue(s: ScalarSetting): number {
  return s.mode === "auto" ? s.learned : s.value;
}

export function effectiveScalars(settings: UserSettings): Record<ScalarKey, number> {
  return Object.fromEntries(SCALAR_KEYS.map((k) => [k, effectiveValue(settings.scalars[k])])) as Record<ScalarKey, number>;
}

/** Ponto de partida: média (ponderada pela afinidade) das faixas da biblioteca. */
export function initFromLibrary(settings: UserSettings, library: { scalars: Scalars; weight: number }[]): UserSettings {
  const next = structuredClone(settings);
  for (const k of SCALAR_KEYS) {
    if (k === "discovery") continue; // não faz sentido medir na própria biblioteca
    let sum = 0;
    let wsum = 0;
    for (const item of library) {
      const v = item.scalars[k];
      if (v == null) continue;
      sum += v * item.weight;
      wsum += item.weight;
    }
    if (wsum > 0) {
      const s = next.scalars[k];
      s.learned = clamp(sum / wsum);
      if (s.mode === "auto") s.value = s.learned;
    }
  }
  return next;
}

/**
 * Aprende com um sinal: se você curtiu uma faixa nichada, o controle de nicho
 * anda um pouquinho na direção dela; se rejeitou, anda um pouquinho para longe.
 */
export function learnFromSignal(settings: UserSettings, scalars: Scalars, signal: number, now = new Date()): UserSettings {
  if (signal === 0) return settings;
  const next = structuredClone(settings);
  const day = today(now);
  for (const k of SCALAR_KEYS) {
    const v = scalars[k];
    if (v == null) continue;
    const s = next.scalars[k];
    if (s.driftDay !== day) {
      s.driftDay = day;
      s.driftToday = 0;
    }

    // Crença do site (sempre atualizada, exceto no cadeado).
    if (s.mode !== "locked") {
      const target = signal > 0 ? v : s.learned + (s.learned - v) * 0.5;
      const rate = BASE_RATE * Math.abs(signal) * (signal > 0 ? 1 : 0.5);
      const cap = Math.max(0, MAX_DAILY_DRIFT.auto - s.driftToday);
      const delta = Math.max(-cap, Math.min(cap, rate * (target - s.learned)));
      s.learned = clamp(s.learned + delta);
      if (s.mode === "auto") {
        s.value = s.learned;
        s.driftToday += Math.abs(delta);
      }
      s.evidence += 1;
    }

    // Manual: o valor escolhido se move bem devagar em direção ao aprendido.
    if (s.mode === "manual") {
      const cap = Math.max(0, MAX_DAILY_DRIFT.manual - s.driftToday);
      const delta = Math.max(-cap, Math.min(cap, BASE_RATE * 0.25 * Math.abs(signal) * (s.learned - s.value)));
      s.value = clamp(s.value + delta);
      s.driftToday += Math.abs(delta);
    }
  }
  return next;
}

/** O usuário mexeu num controle. */
export function setScalar(settings: UserSettings, key: ScalarKey, patch: { value?: number; mode?: ScalarMode }): UserSettings {
  const next = structuredClone(settings);
  const s = next.scalars[key];
  if (patch.value != null) {
    s.value = clamp(patch.value);
    if (s.mode === "auto" && patch.mode == null) s.mode = "manual";
  }
  if (patch.mode) {
    s.mode = patch.mode;
    if (patch.mode === "auto") s.value = s.learned;
  }
  return next;
}

/**
 * Penalidade de ranking por fugir dos controles. Cresce com o quadrado da
 * distância (em unidades de tolerância) e com a firmeza do modo.
 */
export function settingsPenalty(scalars: Scalars, settings: UserSettings): number {
  const strength: Record<ScalarMode, number> = { auto: 0.25, manual: 0.8, locked: 1.2 };
  let pen = 0;
  for (const k of SCALAR_KEYS) {
    const v = scalars[k];
    if (v == null) continue;
    const s = settings.scalars[k];
    const d = (v - effectiveValue(s)) / SCALAR_INFO[k].tolerance;
    pen += strength[s.mode] * Math.min(4, d * d) * 0.5;
  }
  return pen;
}

/**
 * Para modos com alvo explícito ("tipo essa música", "completar playlist"): os controles
 * em automático passam a mirar o alvo (ex.: a época da música escolhida), enquanto os que
 * você ajustou ou travou continuam valendo.
 */
export function withTargetScalars(settings: UserSettings, target: Scalars): UserSettings {
  const scalars = { ...settings.scalars };
  for (const key of SCALAR_KEYS) {
    const v = target[key];
    if (v == null || scalars[key].mode !== "auto") continue;
    scalars[key] = { ...scalars[key], learned: clamp(v) };
  }
  return { ...settings, scalars };
}
