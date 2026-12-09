// Pesos dos sinais (explícitos e implícitos). Positivo = gostou, negativo = não gostou.

export const SIGNAL_WEIGHTS = {
  complete: 0.6, // ouviu até o fim no site
  preview_complete: 0.3, // ouviu a prévia de 30 s inteira: bom sinal, mas mais fraco que a faixa toda
  partial: 0.2, // ouviu 30–80%
  brief: 0, // ouviu um pouco (entre 15 s e 30%) — neutro
  skip: -0.5, // pulou antes de 15 s
  save: 1.0, // salvou/exportou para o Spotify
  listen_later: 0.8, // ouviu depois, no próprio Spotify
  listen_repeat: 0.3, // ouviu de novo no Spotify
  like_later: 1.0, // curtiu depois no Spotify
  remove_export: -0.8, // tirou da playlist exportada
  thumb_up: 1.0,
  thumb_down: -1.0,
  known: 0.3, // "já conheço": conta para o gosto, mas sai das novidades
  ignored: -0.05, // viu no topo e não deu play
  swipe_right: 0.7, // modo deslizar: curtiu pela prévia
  swipe_left: -0.6, // modo deslizar: não curtiu pela prévia
  outgrown: -0.7, // "não curto mais": estava na biblioteca, mas o gosto mudou (sai dos positivos)
} as const;

export type SignalType = keyof typeof SIGNAL_WEIGHTS;

export const SIGNAL_LABELS: Record<SignalType, string> = {
  complete: "ouviu até o fim",
  preview_complete: "ouviu a prévia inteira",
  partial: "ouviu boa parte",
  brief: "ouviu um pouco",
  skip: "pulou",
  save: "salvou no Spotify",
  listen_later: "ouviu depois no Spotify",
  listen_repeat: "ouviu de novo no Spotify",
  like_later: "curtiu no Spotify",
  remove_export: "tirou da playlist",
  thumb_up: "gostei",
  thumb_down: "não gostei",
  known: "já conhecia",
  ignored: "ignorou",
  swipe_right: "curtiu pela prévia",
  swipe_left: "dispensou pela prévia",
  outgrown: "não curte mais",
};

/** Uma "faixa" de até 31 s no player é a prévia, não a música inteira. */
export const isPreviewLength = (durationMs: number) => durationMs > 0 && durationMs <= 31000;

/** Converte o progresso de escuta no player num sinal. */
export function listenSignal(listenedMs: number, durationMs: number): SignalType {
  const frac = durationMs > 0 ? listenedMs / durationMs : 0;
  if (frac >= 0.8) return isPreviewLength(durationMs) ? "preview_complete" : "complete";
  if (frac >= 0.3) return "partial";
  if (listenedMs < 15000) return "skip";
  return "brief";
}

export function isSignalType(t: string): t is SignalType {
  return t in SIGNAL_WEIGHTS;
}

/** Sinais que contam como "tocou" (para as taxas do painel e da retrospectiva). */
export const PLAYED_SIGNALS: SignalType[] = ["complete", "preview_complete", "partial", "brief", "skip"];

/** "Mais disso / menos disso" sobre uma característica (sem faixa): guardado em events com este tipo. */
export const STEER_EVENT = "steer";
