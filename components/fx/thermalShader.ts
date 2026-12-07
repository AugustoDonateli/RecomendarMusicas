// O "brilho térmico" do fundo: campos suaves mapeados numa paleta iridescente
// (vermelho → laranja → verde → ciano → azul → violeta), que sobem das bordas e se mexem devagar.
// Três motivos, misturáveis: manchas (blobs), ondas concêntricas (ripples) e um portal oval.

export const VERT = /* glsl */ `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

export const FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform vec2 uRes;
uniform float uTime;
uniform vec3 uMix;       // pesos: manchas, ondas, portal
uniform float uSeed;     // muda a posição das manchas
uniform float uEnergy;   // 0..1: intensidade/brilho
uniform vec3 uTint;      // tom geral do fundo (quase preto)
uniform float uWash;     // 0..1: banho roxo que sobe de baixo
uniform float uWarp;     // 0..1: riscos de luz saindo do centro (hiperespaço)
// Troca de tela: o segundo conjunto de parâmetros (a tela que entra) e o andamento.
uniform vec3 uMixB;
uniform float uSeedB;
uniform float uEnergyB;
uniform float uWashB;
uniform float uWarpB;
uniform float uTrans;    // 1 durante a troca
uniform float uSplit;    // 0..1: andamento da troca
uniform float uDir;      // 1 = avança (sobe), -1 = volta (desce)
uniform float uK;        // altura da janela no espaço do canvas

// Ruído simplex 2D (Ashima Arts / Stefan Gustavson, domínio público).
vec3 permute(vec3 x) { return mod(((x * 34.0) + 1.0) * x, 289.0); }
float snoise(vec2 v) {
  const vec4 C = vec4(0.211324865405187, 0.366025403784439, -0.577350269189626, 0.024390243902439);
  vec2 i = floor(v + dot(v, C.yy));
  vec2 x0 = v - i + dot(i, C.xx);
  vec2 i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec4 x12 = x0.xyxy + C.xxzz;
  x12.xy -= i1;
  i = mod(i, 289.0);
  vec3 p = permute(permute(i.y + vec3(0.0, i1.y, 1.0)) + i.x + vec3(0.0, i1.x, 1.0));
  vec3 m = max(0.5 - vec3(dot(x0, x0), dot(x12.xy, x12.xy), dot(x12.zw, x12.zw)), 0.0);
  m = m * m; m = m * m;
  vec3 x = 2.0 * fract(p * C.www) - 1.0;
  vec3 h = abs(x) - 0.5;
  vec3 ox = floor(x + 0.5);
  vec3 a0 = x - ox;
  m *= 1.79284291400159 - 0.85373472095314 * (a0 * a0 + h * h);
  vec3 g;
  g.x = a0.x * x0.x + h.x * x0.y;
  g.yz = a0.yz * x12.xz + h.yz * x12.yw;
  return 130.0 * dot(m, g);
}

mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }

// Paleta das manchas, como câmera térmica (igual à referência): da borda pro miolo,
// um verde apagado que some no fundo, fio vermelho, violeta, azul, ciano e quase branco no miolo.
// Sem laranja nem amarelo (eram eles que deixavam a mancha com cara de arco-íris).
vec3 thermal(float x) {
  vec3 dim = vec3(0.07, 0.26, 0.09);
  vec3 green = vec3(0.20, 0.60, 0.20);
  vec3 red = vec3(0.95, 0.25, 0.27);
  vec3 violet = vec3(0.56, 0.30, 0.97);
  vec3 blue = vec3(0.26, 0.40, 1.00);
  vec3 cyan = vec3(0.36, 0.84, 0.98);
  vec3 pale = vec3(0.80, 0.97, 1.00);
  x = clamp(x, 0.0, 1.0);
  if (x < 0.16) return mix(dim, green, x / 0.16);
  if (x < 0.28) return mix(green, red, (x - 0.16) / 0.12);
  if (x < 0.42) return mix(red, violet, (x - 0.28) / 0.14);
  if (x < 0.58) return mix(violet, blue, (x - 0.42) / 0.16);
  if (x < 0.80) return mix(blue, cyan, (x - 0.58) / 0.22);
  return mix(cyan, pale, (x - 0.80) / 0.20);
}

// Paleta das ondas: anéis alternando violeta, azul, verde-limão e ciano.
vec3 rippleColor(float k) {
  float i = mod(floor(k), 4.0);
  if (i < 1.0) return vec3(0.40, 0.30, 0.95);
  if (i < 2.0) return vec3(0.22, 0.48, 1.00);
  if (i < 3.0) return vec3(0.55, 0.80, 0.22);
  return vec3(0.28, 0.82, 0.95);
}

float hash(float n) { return fract(sin(n) * 43758.5453123); }

// Uma tela de fundo inteira, com os parâmetros dela (durante a troca de tela são desenhadas duas).
vec3 scene(vec2 p, vec3 M, float S, float E, float W, float WP) {
  float aspect = uRes.x / uRes.y;
  float t = uTime;
  vec3 bg = uTint;
  vec3 col = bg;
  float glow = 0.0;

  // ── Banho roxo: degradê violeta subindo de baixo, com uma ondulação lenta ──
  if (W > 0.001) {
    float n = snoise(vec2(p.x * 1.2 + t * 0.05, p.y * 1.4 - t * 0.04));
    float g = smoothstep(0.62, -0.55, p.y + 0.10 * n);
    vec3 deep = vec3(0.13, 0.08, 0.34);
    vec3 vio = vec3(0.40, 0.25, 0.92);
    vec3 w = mix(deep, vio, smoothstep(0.25, 1.0, g));
    col = mix(col, w, g * W * (0.75 + 0.25 * E));
    glow += g * W;
  }

  // ── Manchas: faixas alongadas que entram pelas bordas (metade fora da tela), contorno vivo ──
  if (M.x > 0.001) {
    vec2 q = p + 0.05 * vec2(snoise(p * 2.2 + vec2(t * 0.06, S)), snoise(p * 2.2 + vec2(S * 1.7, -t * 0.06)));
    float f = 0.0;
    float hole = 0.0;
    for (int i = 0; i < 3; i++) {
      float fi = float(i);
      float s = S * 13.1 + fi * 7.3;
      // 0: canto de cima, 1: canto de baixo (oposto), 2: borda lateral
      float sx = mod(S + fi, 2.0) < 1.0 ? -1.0 : 1.0;
      vec2 c;
      if (i == 0) c = vec2(sx * (0.12 + 0.30 * hash(s)) * aspect, 0.46 + 0.05 * hash(s + 1.0));
      else if (i == 1) c = vec2(-sx * (0.08 + 0.30 * hash(s)) * aspect, -0.46 - 0.05 * hash(s + 1.0));
      else c = vec2(sx * 0.62 * aspect, (hash(s + 5.0) - 0.5) * 0.5);
      c += 0.035 * vec2(sin(t * 0.21 + s), cos(t * 0.17 + s * 1.3));
      float ang = (hash(s + 2.0) - 0.5) * 0.9 + 0.12 * sin(t * 0.09 + s);
      vec2 d = rot(ang) * (q - c);
      float narrow = mix(0.62, 1.0, clamp((aspect - 0.46) / 1.1, 0.0, 1.0)); // celular: manchas mais curtas
      // Intensidade menor = manchas menores (mais pra fora da tela), nunca transparentes.
      float sz = mix(0.55, 1.0, clamp(M.x, 0.0, 1.0));
      float rx = (0.30 + 0.16 * hash(s + 3.0)) * (i == 2 ? 0.55 : 1.0) * narrow * sz;
      float ry = (0.085 + 0.05 * hash(s + 4.0)) * (i == 2 ? 2.2 : 1.0) * sz;
      float e = length(d / vec2(rx, ry));
      float w = i == 2 ? step(0.55, hash(s + 6.0)) : 1.0; // a lateral só aparece às vezes
      float g = exp(-e * e * 1.6) * w;
      if (g > f) { f = g; hole = step(0.8, hash(s + 8.0)); }
    }
    float a = smoothstep(0.05, 0.24, f) * smoothstep(0.0, 0.3, M.x); // opaca a partir de 0,3 (só some na transição)
    vec3 c = thermal(smoothstep(0.12, 1.0, f));
    c = mix(c, bg, hole * smoothstep(0.86, 1.0, f) * 0.85); // algumas têm o miolo escuro (anel)
    col = mix(col, c, a * (0.9 + 0.1 * E)); // cor cheia: na referência a mancha nunca fica lavada
    glow += a;
  }

  // ── Ondas: anéis elípticos concêntricos; o miolo fica escuro e os arcos aparecem em cima e embaixo ──
  if (M.y > 0.001) {
    vec2 d = p * vec2(mix(1.0, 0.5, clamp((aspect - 0.5) / 1.2, 0.0, 1.0)), 1.0); // celular: círculos; tela larga: elipses
    float r = length(d);
    float warp = 0.005 * snoise(vec2(atan(d.y, d.x) * 2.0, t * 0.2));
    float k = (r + warp) * 13.0 - t * 0.45;
    float ring = smoothstep(0.1, 0.9, 0.5 + 0.5 * cos(6.2831853 * k));
    float vis = smoothstep(0.20, 0.34, abs(p.y));            // só em cima e embaixo; o meio fica escuro
    float below = p.y < 0.0 ? 1.0 : 0.62;                    // embaixo mais forte
    float edge = smoothstep(0.24, 0.5, abs(p.y));            // mais vivo perto das bordas
    float band = ring * vis * below * (0.35 + 0.65 * edge) * smoothstep(0.0, 0.35, M.y);
    col = mix(col, rippleColor(k + 0.5), clamp(band, 0.0, 1.0) * (0.7 + 0.3 * E));
    glow += band;
  }

  // ── Portal: cápsula vertical escura com a borda iridescente (o "bilhete" da referência) ──
  if (M.z > 0.001) {
    float Mz = smoothstep(0.0, 0.4, M.z); // meio portal vira uma cápsula cinza: ou inteiro, ou nada
    vec2 d = p / vec2(min(0.27, aspect * 0.36), 0.40); // no celular, mais estreito que a tela
    float e = length(vec2(d.x, max(abs(d.y) - 0.35, 0.0) * sign(d.y) * 1.0 + (abs(d.y) <= 0.35 ? 0.0 : 0.0)));
    e = length(vec2(d.x, sign(d.y) * max(abs(d.y) - 0.38, 0.0))) ;
    float wob = 0.03 * snoise(vec2(atan(d.y, d.x) * 1.5, t * 0.25));
    float halo = exp(-max(e - 1.0 - wob, 0.0) * 2.4);           // brilho pra fora
    float x = clamp((e - 1.0 - wob) * 0.85, 0.0, 1.0);
    vec3 rim = thermal(0.95 - x * 0.95 + 0.05 * sin(atan(d.y, d.x) * 2.0 + t * 0.3));
    float outside = smoothstep(0.985, 1.02, e + wob * 0.0);
    col = mix(col, rim, halo * outside * Mz);
    col = mix(col, bg * 0.9, (1.0 - outside) * Mz);         // miolo escuro
    float line = smoothstep(0.02, 0.0, abs(e - 1.0 - wob));     // fio vermelho no contorno
    col = mix(col, vec3(0.75, 0.16, 0.22), line * 0.7 * Mz);
    glow += halo * Mz;
  }

  // ── Hiperespaço: riscos de luz que saem do centro e aceleram ──
  if (WP > 0.001) {
    float a = atan(p.y, p.x);
    float r = length(p);
    float N = 64.0;
    float u = (a + 3.14159265) / 6.2831853 * N;
    float sec = floor(u);
    float fa = fract(u) - 0.5;
    float h1 = hash(sec * 1.37 + 0.1);
    float h2 = hash(sec * 2.11 + 3.0);
    float on = step(0.42, h1);
    float s = fract(h2 + t * (0.10 + 0.16 * h1));
    float head = 0.06 + s * s * 1.15;
    float len = 0.05 + 0.32 * s;
    float along = smoothstep(head - len, head, r) * (1.0 - smoothstep(head, head + 0.015, r));
    float across = smoothstep(0.012 + 0.03 * s, 0.0, abs(fa) * (6.2831853 / N) * r);
    float streak = on * along * across * smoothstep(0.04, 0.2, r);
    vec3 sc = mix(vec3(0.32, 0.30, 0.98), vec3(0.62, 0.96, 0.42), smoothstep(head - len * 0.45, head, r));
    col = mix(col, sc, clamp(streak * 1.6, 0.0, 1.0) * WP);
    col += vec3(0.10, 0.07, 0.30) * smoothstep(0.9, 0.0, r) * 0.35 * WP; // brilho roxo no fundo
    glow += streak * WP;
  }

  return col;
}

void main() {
  float aspect = uRes.x / uRes.y;
  vec2 p = vec2((vUv.x - 0.5) * aspect, vUv.y - 0.5); // centro = 0, altura = 1
  vec3 col;
  if (uTrans > 0.5) {
    // Troca de tela: a tela que sai sobe (ou desce, ao voltar) e a próxima entra pelo outro lado.
    // uK = altura da janela em unidades do canvas (o canvas é um pouco maior que a janela).
    float seam = uDir * (uSplit * uK - 0.5 * uK);
    bool old = uDir > 0.0 ? p.y > seam : p.y < seam;
    if (old) col = scene(p - vec2(0.0, uDir * uSplit * uK), uMix, uSeed, uEnergy, uWash, uWarp);
    else col = scene(p + vec2(0.0, uDir * (1.0 - uSplit) * uK), uMixB, uSeedB, uEnergyB, uWashB, uWarpB);
  } else {
    col = scene(p, uMix, uSeed, uEnergy, uWash, uWarp);
  }
  vec3 bg = uTint;

  // vinheta bem leve (a referência quase não tem; uma forte apaga as manchas, que ficam nas bordas)
  float v = smoothstep(1.25, 0.35, length(p * vec2(0.8, 1.0)));
  col = mix(bg * 0.9, col, 0.85 + 0.15 * v);
  gl_FragColor = vec4(col, 1.0);
}
`;
