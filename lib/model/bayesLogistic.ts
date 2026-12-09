// Regressão logística bayesiana com posterior Gaussiano diagonal
// (aproximação de Laplace, como em Chapelle & Li, 2011).
// Cada usuário tem a sua: média = "o que pesa pra você", precisão = "quanta certeza".

import { gaussian, type Rng } from "@/lib/util/random";

export type Posterior = {
  mean: number[];
  precision: number[]; // 1 / variância, por dimensão
};

export type Observation = {
  x: ArrayLike<number>;
  /** Sinal em [-1, 1]: o sinal dá o rótulo, o módulo dá o peso. */
  signal: number;
};

const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));

export function createPrior(dim: number, precision = 1, mean?: number[]): Posterior {
  return { mean: mean ? mean.slice() : new Array(dim).fill(0), precision: new Array(dim).fill(precision) };
}

export function clonePosterior(p: Posterior): Posterior {
  return { mean: p.mean.slice(), precision: p.precision.slice() };
}

function dotArr(w: ArrayLike<number>, x: ArrayLike<number>): number {
  let s = 0;
  for (let i = 0; i < x.length; i++) s += w[i] * x[i];
  return s;
}

/** Probabilidade prevista de gostar, integrando a incerteza (aprox. probit). */
export function predictProb(post: Posterior, x: ArrayLike<number>): number {
  const mu = dotArr(post.mean, x);
  let s2 = 0;
  for (let i = 0; i < x.length; i++) if (x[i] !== 0) s2 += (x[i] * x[i]) / post.precision[i];
  return sigmoid(mu / Math.sqrt(1 + (Math.PI * s2) / 8));
}

/** Incerteza (desvio-padrão do logit) para uma faixa: alta = o modelo ainda não sabe. */
export function uncertainty(post: Posterior, x: ArrayLike<number>): number {
  let s2 = 0;
  for (let i = 0; i < x.length; i++) if (x[i] !== 0) s2 += (x[i] * x[i]) / post.precision[i];
  return Math.sqrt(s2);
}

function nonZero(x: ArrayLike<number>): number[] {
  const idx: number[] = [];
  for (let i = 0; i < x.length; i++) if (x[i] !== 0) idx.push(i);
  return idx;
}

/** Decomposição de Cholesky in-place (matriz simétrica positiva definida n×n). */
function cholesky(a: Float64Array, n: number): boolean {
  for (let j = 0; j < n; j++) {
    let sum = a[j * n + j];
    for (let k = 0; k < j; k++) sum -= a[j * n + k] * a[j * n + k];
    if (sum <= 0) return false;
    const d = Math.sqrt(sum);
    a[j * n + j] = d;
    for (let i = j + 1; i < n; i++) {
      let s = a[i * n + j];
      for (let k = 0; k < j; k++) s -= a[i * n + k] * a[j * n + k];
      a[i * n + j] = s / d;
    }
  }
  return true;
}

/** Resolve L Lᵀ x = b, com L vindo de `cholesky`. */
function cholSolve(l: Float64Array, n: number, b: ArrayLike<number>): number[] {
  const y = new Array(n);
  for (let i = 0; i < n; i++) {
    let s = b[i];
    for (let k = 0; k < i; k++) s -= l[i * n + k] * y[k];
    y[i] = s / l[i * n + i];
  }
  const x = new Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let s = y[i];
    for (let k = i + 1; k < n; k++) s -= l[k * n + i] * x[k];
    x[i] = s / l[i * n + i];
  }
  return x;
}

function logLoss(prior: Posterior, w: number[], obs: { x: ArrayLike<number>; y: number; c: number }[]): number {
  let l = 0;
  for (let i = 0; i < w.length; i++) l += 0.5 * prior.precision[i] * (w[i] - prior.mean[i]) ** 2;
  for (const o of obs) {
    const z = o.y * dotArr(w, o.x);
    l += o.c * (z > 0 ? Math.log1p(Math.exp(-z)) : -z + Math.log1p(Math.exp(z)));
  }
  return l;
}

/**
 * Ajusta o posterior a um conjunto de observações, partindo do posterior atual
 * como prior. Usa Newton completo (convexo, converge em poucas iterações) e
 * guarda a variância MARGINAL de cada peso (diag da inversa da Hessiana).
 */
export function fit(prior: Posterior, data: Observation[], iterations = 25, opts: { init?: number[]; skipVariance?: boolean } = {}): Posterior {
  const n = prior.mean.length;
  const obs = data
    .filter((d) => d.signal !== 0)
    .map((d) => ({ x: d.x, y: d.signal > 0 ? 1 : -1, c: Math.abs(d.signal), nz: nonZero(d.x) }));
  if (obs.length === 0) return clonePosterior(prior);

  const hessian = (w: number[]) => {
    const h = new Float64Array(n * n);
    for (let i = 0; i < n; i++) h[i * n + i] = prior.precision[i];
    for (const o of obs) {
      const p = sigmoid(dotArr(w, o.x));
      const coef = o.c * p * (1 - p);
      if (coef < 1e-12) continue;
      for (const i of o.nz) {
        const xi = o.x[i] * coef;
        for (const j of o.nz) if (j <= i) h[i * n + j] += xi * o.x[j];
      }
    }
    for (let i = 0; i < n; i++) for (let j = 0; j < i; j++) h[j * n + i] = h[i * n + j];
    return h;
  };

  // Partir de uma solução parecida (ex.: o mesmo modelo com outro freio) poupa iterações; o ótimo é o mesmo.
  let w = (opts.init && opts.init.length === n ? opts.init : prior.mean).slice();
  let loss = logLoss(prior, w, obs);
  for (let it = 0; it < iterations; it++) {
    const g = new Array(n);
    for (let i = 0; i < n; i++) g[i] = prior.precision[i] * (w[i] - prior.mean[i]);
    for (const o of obs) {
      const z = dotArr(w, o.x);
      const gz = -o.y * sigmoid(-o.y * z) * o.c;
      for (const i of o.nz) g[i] += gz * o.x[i];
    }
    const h = hessian(w);
    if (!cholesky(h, n)) break;
    const step = cholSolve(h, n, g);
    // Busca linear simples (garante que a perda diminui).
    let t = 1;
    let next = w;
    let nextLoss = loss;
    for (let k = 0; k < 12; k++) {
      const cand = w.map((wi, i) => wi - t * step[i]);
      const l = logLoss(prior, cand, obs);
      if (l <= loss) {
        next = cand;
        nextLoss = l;
        break;
      }
      t /= 2;
    }
    const maxStep = Math.max(...step.map((s) => Math.abs(s * t)));
    w = next;
    const improved = loss - nextLoss;
    loss = nextLoss;
    if (maxStep < 1e-6 || improved < 1e-9) break;
  }

  const precision = prior.precision.slice();
  if (opts.skipVariance) return { mean: w, precision };
  const h = hessian(w);
  if (cholesky(h, n)) {
    for (let i = 0; i < n; i++) {
      const e = new Array(n).fill(0);
      e[i] = 1;
      const col = cholSolve(h, n, e);
      precision[i] = 1 / Math.max(col[i], 1e-9);
    }
  }
  return { mean: w, precision };
}

/**
 * Atualização online com uma única observação (usada a cada sinal novo).
 *
 * Mesmo resultado de `fit(post, [obs])`, mas exato e barato: com uma observação só, o ótimo fica
 * na reta w = média + α·Σx (Σ = variâncias), então basta achar o número α (Newton em 1 dimensão),
 * e a nova precisão sai da fórmula de Sherman–Morrison para "diagonal + posto 1". Custo
 * proporcional às casas não nulas do vetor, em vez de n³.
 */
export function update(post: Posterior, obs: Observation): Posterior {
  if (obs.signal === 0) return clonePosterior(post);
  const y = obs.signal > 0 ? 1 : -1;
  const c = Math.abs(obs.signal);
  const x = obs.x;
  const nz = nonZero(x);
  let s = 0; // xᵀΣx
  let z0 = 0; // médiaᵀx
  for (const i of nz) {
    s += (x[i] * x[i]) / post.precision[i];
    z0 += post.mean[i] * x[i];
  }
  if (s === 0) return clonePosterior(post);

  // α resolve α = c·y·σ(−y(z0 + α·s)); a solução fica entre 0 e c·y.
  const lo = Math.min(0, c * y);
  const hi = Math.max(0, c * y);
  let a = 0;
  for (let it = 0; it < 60; it++) {
    const sg = sigmoid(-y * (z0 + a * s));
    const f = a - c * y * sg;
    const step = f / (1 + c * s * sg * (1 - sg));
    a = Math.min(hi, Math.max(lo, a - step));
    if (Math.abs(step) < 1e-12) break;
  }

  const mean = post.mean.slice();
  for (const i of nz) mean[i] += (a * x[i]) / post.precision[i];
  const p = sigmoid(z0 + a * s);
  const k = c * p * (1 - p);
  const precision = post.precision.slice();
  if (k > 1e-12) {
    for (const i of nz) {
      const vi = x[i] / post.precision[i];
      const inv = 1 / post.precision[i] - (k * vi * vi) / (1 + k * s);
      precision[i] = 1 / Math.max(inv, 1e-9);
    }
  }
  return { mean, precision };
}

/**
 * Esquece um pouco o passado: aproxima a precisão de volta ao prior.
 * Mantém o modelo capaz de acompanhar mudanças de fase do gosto.
 */
export function decay(post: Posterior, factor: number, floorPrecision = 1): Posterior {
  return {
    mean: post.mean.slice(),
    precision: post.precision.map((q) => Math.max(floorPrecision, q * factor)),
  };
}

/** Thompson sampling: sorteia um vetor de pesos do posterior. */
export function sampleWeights(post: Posterior, rng: Rng, explorationScale = 1): number[] {
  return post.mean.map((m, i) => m + gaussian(rng) * explorationScale * Math.sqrt(1 / post.precision[i]));
}

export function scoreWith(weights: ArrayLike<number>, x: ArrayLike<number>): number {
  return sigmoid(dotArr(weights, x));
}

/** As dimensões que mais pesam (positiva e negativamente) — "o que pesa pra você". */
/**
 * O que mais pesa NUM CONJUNTO (ex.: a sua biblioteca): peso × fração (ponderada) das faixas
 * que têm o traço. Sem isso, um traço raro com peso alto (8 faixas de metal numa playlist de
 * jogo) apareceria como "o que mais pesa no seu gosto".
 */
export function weightsByImpact(post: Posterior, labels: string[], items: { x: number[]; w: number }[], k = 8, skip: (i: number) => boolean = () => false) {
  const total = items.reduce((s, it) => s + it.w, 0) || 1;
  const share = post.mean.map((_, i) => items.reduce((s, it) => s + (it.x[i] > 0.3 ? it.w : 0), 0) / total);
  const base = topWeights(post, labels, post.mean.length, skip);
  return {
    positive: base.positive
      .map((d) => ({ ...d, share: share[d.i] }))
      .filter((d) => d.share >= 0.05)
      .sort((a, b) => b.weight * b.share - a.weight * a.share)
      .slice(0, k),
    negative: base.negative.slice(0, k),
  };
}

export function topWeights(post: Posterior, labels: string[], k = 8, skip: (i: number) => boolean = () => false) {
  const items = post.mean
    .map((m, i) => ({ i, label: labels[i], weight: m, certainty: Math.sqrt(post.precision[i]) }))
    .filter((d) => !skip(d.i));
  return {
    positive: items.filter((d) => d.weight > 0).sort((a, b) => b.weight - a.weight).slice(0, k),
    negative: items.filter((d) => d.weight < 0).sort((a, b) => a.weight - b.weight).slice(0, k),
  };
}
