// "Ouvido": a impressão digital do SOM de uma faixa, medida na prévia de 30 s (de graça, sem IA).
// Timbre (MFCC), brilho, peso dos graves, dinâmica, ritmo (BPM e quão marcado é o pulso),
// percussividade e tonalidade (maior/menor). Tudo normalizado em 0..1.

import { bpmFromSound, SOUND_DIM, SOUND_LABELS, TIMBRE_DIM } from "@/lib/features/soundLabels";

export { bpmFromSound, SOUND_DIM, SOUND_LABELS, TIMBRE_DIM };

const SR = 22050; // analisa em 22 kHz (sobra pra música e é 2x mais rápido)
const N = 2048;
const HOP = 1024;
const MELS = 40;
const MFCC_KEEP = 10; // coeficientes 2..11 (o 1º é só volume)

const clamp01 = (x: number) => (Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 0.5);
const mean = (xs: ArrayLike<number>) => {
  let s = 0;
  for (let i = 0; i < xs.length; i++) s += xs[i];
  return xs.length ? s / xs.length : 0;
};
const std = (xs: ArrayLike<number>) => {
  const m = mean(xs);
  let s = 0;
  for (let i = 0; i < xs.length; i++) s += (xs[i] - m) ** 2;
  return xs.length ? Math.sqrt(s / xs.length) : 0;
};
const logScale = (x: number, lo: number, hi: number) => clamp01((Math.log2(Math.max(x, 1)) - Math.log2(lo)) / (Math.log2(hi) - Math.log2(lo)));

/** FFT radix-2 in-place (re, im de tamanho potência de 2). */
function fft(re: Float64Array, im: Float64Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci;
        const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
}

let melBank: Float64Array[] | null = null;
function mels(): Float64Array[] {
  if (melBank) return melBank;
  const toMel = (f: number) => 2595 * Math.log10(1 + f / 700);
  const toHz = (m: number) => 700 * (10 ** (m / 2595) - 1);
  const lo = toMel(30);
  const hi = toMel(SR / 2);
  const pts = Array.from({ length: MELS + 2 }, (_, i) => toHz(lo + ((hi - lo) * i) / (MELS + 1)));
  const bin = (f: number) => (f * N) / SR;
  melBank = Array.from({ length: MELS }, (_, m) => {
    const w = new Float64Array(N / 2 + 1);
    const [a, b, c] = [bin(pts[m]), bin(pts[m + 1]), bin(pts[m + 2])];
    for (let k = 0; k <= N / 2; k++) {
      if (k > a && k <= b) w[k] = (k - a) / (b - a);
      else if (k > b && k < c) w[k] = (c - k) / (c - b);
    }
    return w;
  });
  return melBank;
}

// Perfis de Krumhansl-Kessler (quanto cada nota "pertence" a uma tonalidade maior/menor).
const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
function corr(a: number[], b: number[]) {
  const ma = mean(a);
  const mb = mean(b);
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < a.length; i++) {
    num += (a[i] - ma) * (b[i] - mb);
    da += (a[i] - ma) ** 2;
    db += (b[i] - mb) ** 2;
  }
  return da && db ? num / Math.sqrt(da * db) : 0;
}

/** Converte para mono 22 kHz (média dos canais + reamostragem linear). */
export function toMono22k(channels: Float32Array[], sampleRate: number): Float32Array {
  const len = channels[0]?.length ?? 0;
  const ratio = sampleRate / SR;
  const out = new Float32Array(Math.floor(len / ratio));
  for (let i = 0; i < out.length; i++) {
    const p = i * ratio;
    const j = Math.floor(p);
    const f = p - j;
    let s = 0;
    for (const ch of channels) s += (ch[j] ?? 0) * (1 - f) + (ch[j + 1] ?? ch[j] ?? 0) * f;
    out[i] = s / channels.length;
  }
  return out;
}

/** A impressão digital do som (SOUND_DIM valores entre 0 e 1). null se o áudio for curto ou mudo. */
export function analyzeSound(x: Float32Array): number[] | null {
  // Pula o começo e o fim da prévia (costumam ter fade).
  const start = Math.min(Math.floor(SR * 1.5), Math.max(0, x.length - SR * 8));
  const end = Math.max(start, x.length - Math.floor(SR * 1));
  const frames = Math.floor((end - start - N) / HOP);
  if (frames < 60) return null;

  const win = new Float64Array(N).map((_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1)));
  const bank = mels();
  const half = N / 2 + 1;
  const hz = (k: number) => (k * SR) / N;
  const rmsDb = new Float64Array(frames);
  const centroid = new Float64Array(frames);
  const rolloff = new Float64Array(frames);
  const flatness = new Float64Array(frames);
  const zcr = new Float64Array(frames);
  const flux = new Float64Array(frames);
  const lowFlux = new Float64Array(frames); // ataques nos graves (bumbo/baixo): o que marca o pulso
  const mfccSum = new Float64Array(MFCC_KEEP);
  const chroma = new Array(12).fill(0);
  let bass = 0;
  let lowMid = 0;
  let high = 0;
  let total = 0;
  let prev: Float64Array | null = null;
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  const mag = new Float64Array(half);
  const melE = new Float64Array(MELS);

  for (let f = 0; f < frames; f++) {
    const o = start + f * HOP;
    let sq = 0;
    let zc = 0;
    for (let i = 0; i < N; i++) {
      const s = x[o + i];
      sq += s * s;
      if (i && s >= 0 !== x[o + i - 1] >= 0) zc++;
      re[i] = s * win[i];
      im[i] = 0;
    }
    rmsDb[f] = 10 * Math.log10(sq / N + 1e-10);
    zcr[f] = zc / N;
    fft(re, im);
    let sum = 0;
    let wsum = 0;
    let logSum = 0;
    let fl = 0;
    let lfl = 0;
    for (let k = 0; k < half; k++) {
      const m = Math.hypot(re[k], im[k]);
      mag[k] = m;
      sum += m;
      wsum += m * hz(k);
      logSum += Math.log(m + 1e-10);
      if (prev) {
        const d = Math.max(0, m - prev[k]);
        fl += d;
        if (k * SR < 400 * N) lfl += d;
      }
      const p = m * m;
      const h = hz(k);
      total += p;
      if (h < 150) bass += p;
      else if (h < 800) lowMid += p;
      else if (h > 4000) high += p;
      if (h >= 55 && h <= 2000) chroma[(Math.round(12 * Math.log2(h / 440)) + 9 + 1200) % 12] += p;
    }
    centroid[f] = sum ? wsum / sum : 0;
    flatness[f] = sum ? Math.exp(logSum / half) / (sum / half) : 0;
    let acc = 0;
    let k85 = 0;
    for (; k85 < half; k85++) {
      acc += mag[k85];
      if (acc >= 0.85 * sum) break;
    }
    rolloff[f] = hz(k85);
    flux[f] = prev ? fl / (sum + 1e-9) : 0;
    lowFlux[f] = lfl;
    prev = Float64Array.from(mag);

    // MFCC: energia em bandas mel → log → DCT.
    for (let b = 0; b < MELS; b++) {
      let e = 0;
      const w = bank[b];
      for (let k = 0; k < half; k++) if (w[k]) e += w[k] * mag[k] * mag[k];
      melE[b] = Math.log(e + 1e-10);
    }
    for (let c = 0; c < MFCC_KEEP; c++) {
      const n = c + 1; // pula o coeficiente 0 (volume)
      let s = 0;
      for (let b = 0; b < MELS; b++) s += melE[b] * Math.cos((Math.PI * n * (b + 0.5)) / MELS);
      mfccSum[c] += s;
    }
  }
  if (mean(rmsDb) < -60) return null; // mudo

  // Ritmo: autocorrelação da curva de ataques (60–180 BPM), com os graves pesando mais.
  const lfMax = Math.max(...lowFlux) || 1;
  const fMax = Math.max(...flux) || 1;
  const env = Array.from(flux, (v, i) => lowFlux[i] / lfMax + (0.35 * v) / fMax);
  const em = mean(env);
  const e0 = env.map((v) => v - em);
  const fps = SR / HOP;
  let bestLag = 0;
  let best = -Infinity;
  let zeroLag = 0;
  for (let i = 0; i < e0.length; i++) zeroLag += e0[i] * e0[i];
  for (let lag = Math.round((fps * 60) / 180); lag <= Math.round((fps * 60) / 60); lag++) {
    let s = 0;
    for (let i = lag; i < e0.length; i++) s += e0[i] * e0[i - lag];
    // leve preferência por andamentos perto de 120 (evita escolher a metade/dobro)
    const bpm = (60 * fps) / lag;
    const score = s * Math.exp(-(Math.log2(bpm / 120) ** 2) / 2);
    if (score > best) {
      best = score;
      bestLag = lag;
    }
  }
  let peak = 0;
  for (let i = bestLag; i < e0.length; i++) peak += e0[i] * e0[i - bestLag];
  const bpm = bestLag ? (60 * fps) / bestLag : 120;
  const pulse = zeroLag ? peak / zeroLag : 0;

  const chromaN = chroma.map((c) => c / (Math.max(...chroma) || 1));
  let bestMaj = -1;
  let bestMin = -1;
  for (let r = 0; r < 12; r++) {
    const rot = chromaN.map((_, i) => chromaN[(i + r) % 12]);
    bestMaj = Math.max(bestMaj, corr(rot, MAJOR));
    bestMin = Math.max(bestMin, corr(rot, MINOR));
  }

  const mfcc = Array.from(mfccSum, (s) => s / frames);
  // Forma do espectro pesada pelo volume de cada trecho (trechos quase mudos só têm chiado).
  const amp = Array.from(rmsDb, (db) => 10 ** (db / 20));
  const ampSum = amp.reduce((a, b) => a + b, 0) || 1;
  const wmean = (xs: Float64Array) => xs.reduce((s, v, i) => s + v * amp[i], 0) / ampSum;
  const perc = clamp01(mean(flux) * 2.5);
  // Sem batida, andamento e pulso não querem dizer muito: ficam no meio / baixos.
  const beatiness = Math.min(1, perc * 4);
  return [
    clamp01((mean(rmsDb) + 40) / 34), // volume médio (−40 dB .. −6 dB)
    clamp01(std(rmsDb) / 9),
    logScale(wmean(centroid), 400, 5000),
    logScale(wmean(rolloff), 1000, 11000),
    clamp01(Math.sqrt(wmean(flatness)) * 2.2),
    clamp01(wmean(zcr) / 0.18),
    perc,
    clamp01(0.5 + ((bpm - 60) / 120 - 0.5) * beatiness),
    clamp01(pulse * 1.6 * beatiness),
    clamp01((bass / (total || 1)) * 1.6),
    clamp01((lowMid / (total || 1)) * 1.4),
    clamp01((high / (total || 1)) * 8),
    clamp01(0.5 + (bestMaj - bestMin) * 2.5),
    clamp01(Math.max(bestMaj, bestMin)),
    ...mfcc.map((c, i) => clamp01(0.5 + Math.tanh(c / (i < 2 ? 60 : 25)) / 2)),
  ].map((v) => Math.round(v * 1000) / 1000);
}

/** BPM estimado (para conferir o analisador). */

/** Baixa a prévia (MP3), decodifica e analisa. null se não deu (sem prévia, erro, mudo). */
export async function soundFromPreview(url: string): Promise<number[] | null> {
  const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) return null;
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length < 20_000) return null;
  const { MPEGDecoder } = await import("mpg123-decoder");
  const dec = new MPEGDecoder();
  await dec.ready;
  try {
    const out = dec.decode(bytes);
    if (!out.samplesDecoded) return null;
    return analyzeSound(toMono22k(out.channelData, out.sampleRate));
  } finally {
    dec.free();
  }
}
