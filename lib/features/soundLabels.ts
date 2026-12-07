// Nomes e tamanho da impressão digital do som (separado de sound.ts, que traz o decodificador de MP3).

/** As 14 primeiras dimensões têm nome; as 10 últimas são o timbre (MFCC), sem nome legível. */
export const SOUND_LABELS = [
  "som alto/comprimido",
  "dinâmica (varia de volume)",
  "som brilhante",
  "agudos abertos",
  "som ruidoso/distorcido",
  "som áspero",
  "percussivo",
  "andamento rápido",
  "pulso bem marcado",
  "graves pesados",
  "médios cheios",
  "agudos fortes",
  "tom maior (alegre)",
  "tonalidade clara",
] as const;
export const TIMBRE_DIM = 10;
export const SOUND_DIM = SOUND_LABELS.length + TIMBRE_DIM;

/** BPM estimado a partir da impressão digital (só vale quando há batida). */
export const bpmFromSound = (s: number[]) => 60 + s[7] * 120;
