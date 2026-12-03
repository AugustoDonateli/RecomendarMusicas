// Normalização de nomes para comparar faixas/artistas de fontes diferentes.

export function stripAccents(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "");
}

/** "Blinding Lights - 2020 Remaster (feat. X)" → "blinding lights" */
export function normalizeTitle(title: string): string {
  let s = stripAccents(title.toLowerCase());
  s = s.replace(/\s*[\(\[][^)\]]*(feat|ft\.|with|remaster|version|live|edit|mix|mono|stereo|deluxe|bonus)[^)\]]*[\)\]]/g, "");
  s = s.replace(/\s+-\s+.*(remaster|version|live|edit|mix|mono|stereo|ao vivo|acustic|acoustic).*$/g, "");
  s = s.replace(/&/g, " and ");
  s = s.replace(/[^a-z0-9 ]+/g, " ");
  return s.replace(/\s+/g, " ").trim();
}

export function normalizeArtist(name: string): string {
  let s = stripAccents(name.toLowerCase());
  s = s.replace(/^the\s+/, "");
  s = s.replace(/&/g, " and ");
  s = s.replace(/[^a-z0-9 ]+/g, " ");
  return s.replace(/\s+/g, " ").trim();
}

export function trackKey(artist: string, title: string): string {
  return `${normalizeArtist(artist)}|${normalizeTitle(title)}`;
}

/** Similaridade simples entre strings (Dice sobre bigramas), 0..1. */
export function similarity(a: string, b: string): number {
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const grams = new Map<string, number>();
  for (let i = 0; i < a.length - 1; i++) {
    const g = a.slice(i, i + 2);
    grams.set(g, (grams.get(g) ?? 0) + 1);
  }
  let hits = 0;
  for (let i = 0; i < b.length - 1; i++) {
    const g = b.slice(i, i + 2);
    const n = grams.get(g) ?? 0;
    if (n > 0) {
      grams.set(g, n - 1);
      hits++;
    }
  }
  return (2 * hits) / (a.length + b.length - 2);
}

export function clamp(x: number, lo = 0, hi = 1): number {
  return Math.min(hi, Math.max(lo, x));
}
