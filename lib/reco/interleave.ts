// Medir antes de mexer: "interleaving" (intercalação).
//
// Em vez de dar uma versão do motor para uma pessoa e outra versão para outra (com 5 usuários isso
// nunca chegaria a uma conclusão), cada lista mistura as escolhas de duas políticas — por exemplo,
// a IA e o modelo — no estilo "escolha de times" (team draft). Quem escolheu cada faixa fica gravado.
// Depois, ganha a lista a política cujas faixas foram mais ouvidas, salvas e curtidas.

import type { Rng } from "@/lib/util/random";

export type Drafted<T> = { item: T; team: 0 | 1 };

/**
 * Team-draft interleaving: a cada rodada, o time com menos escolhas (no empate, quem ganhar a
 * moeda) pega a sua melhor faixa que ainda não foi escolhida. Cada faixa fica com quem a escolheu.
 */
export function teamDraft<T>(a: T[], b: T[], k: number, key: (t: T) => string, rng: Rng): Drafted<T>[] {
  const out: Drafted<T>[] = [];
  const taken = new Set<string>();
  const next = [0, 0];
  const lists = [a, b];
  const count = [0, 0];
  const pick = (team: 0 | 1): boolean => {
    const list = lists[team];
    while (next[team] < list.length && taken.has(key(list[next[team]]))) next[team]++;
    if (next[team] >= list.length) return false;
    const item = list[next[team]++];
    taken.add(key(item));
    out.push({ item, team });
    count[team]++;
    return true;
  };
  while (out.length < k) {
    const first: 0 | 1 = count[0] < count[1] ? 0 : count[1] < count[0] ? 1 : rng() < 0.5 ? 0 : 1;
    if (!pick(first) && !pick(first === 0 ? 1 : 0)) break;
  }
  return out;
}

/** Quanto uma faixa "pontuou" para o time que a escolheu (pelo resultado gravado). */
export function credit(outcome: number): number {
  if (outcome >= 0.25) return 1; // ouviu de verdade, salvou, curtiu, ouviu depois no Spotify…
  if (outcome <= -0.25) return -1; // pulou, não gostou, dispensou
  return 0;
}

export type ExperimentBatch = { arms: [string, string]; items: { arm: string | null; outcome: number }[] };

export type ExperimentResult = {
  name: string;
  arms: [string, string];
  /** Listas em que cada braço ganhou, e empates. Só contam listas com alguma reação. */
  wins: [number, number];
  ties: number;
  /** Teste do sinal (bicaudal): chance de uma diferença assim aparecer por acaso. */
  pValue: number | null;
  verdict: "poucos_dados" | "empate" | "a" | "b";
};

/** Probabilidade bicaudal de k ou menos sucessos em n com p = 1/2 (teste do sinal). */
export function signTest(k: number, n: number): number {
  if (n === 0) return 1;
  const lo = Math.min(k, n - k);
  let sum = 0;
  let c = 1; // C(n, 0)
  for (let i = 0; i <= lo; i++) {
    sum += c;
    c = (c * (n - i)) / (i + 1);
  }
  return Math.min(1, (2 * sum) / Math.pow(2, n));
}

export function experimentResult(name: string, batches: ExperimentBatch[], minLists = 6): ExperimentResult | null {
  if (!batches.length) return null;
  const arms = batches[0].arms;
  const wins: [number, number] = [0, 0];
  let ties = 0;
  for (const b of batches) {
    const s = [0, 0];
    let reacted = false;
    for (const it of b.items) {
      const team = it.arm === b.arms[0] ? 0 : it.arm === b.arms[1] ? 1 : -1;
      if (team < 0) continue;
      const c = credit(it.outcome);
      if (c !== 0) reacted = true;
      s[team] += c;
    }
    if (!reacted) continue;
    if (s[0] > s[1]) wins[0]++;
    else if (s[1] > s[0]) wins[1]++;
    else ties++;
  }
  const n = wins[0] + wins[1];
  const pValue = n ? signTest(Math.min(...wins), n) : null;
  const verdict = n + ties < minLists ? "poucos_dados" : pValue !== null && pValue < 0.1 ? (wins[0] > wins[1] ? "a" : "b") : "empate";
  return { name, arms, wins, ties, pValue, verdict };
}
