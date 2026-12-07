// Vocabulário controlado de tags: transforma as tags livres da comunidade
// (Last.fm, gêneros do Spotify, "cena" descrita pela IA) em dimensões fixas.

import { stripAccents } from "@/lib/util/text";
import type { TagCount } from "@/lib/types";

export type VocabEntry = {
  id: string;
  label: string; // rótulo em português, usado nas explicações
  aliases: string[]; // termos que casam (palavras inteiras, já normalizados)
};

export const VOCAB: VocabEntry[] = [
  // ── Gêneros amplos ──
  { id: "pop", label: "pop", aliases: ["pop", "dance pop", "electropop", "teen pop"] },
  { id: "indie_pop", label: "indie pop", aliases: ["indie pop", "indiepop", "twee pop", "alt pop", "alternative pop"] },
  { id: "indie_rock", label: "indie rock", aliases: ["indie rock", "indie", "indie alternative"] },
  { id: "alt_rock", label: "rock alternativo", aliases: ["alternative rock", "alternative", "alt rock", "modern rock"] },
  { id: "rock", label: "rock", aliases: ["rock", "pop rock", "soft rock"] },
  { id: "classic_rock", label: "rock clássico", aliases: ["classic rock", "album rock", "70s rock"] },
  { id: "metal", label: "metal", aliases: ["metal", "heavy metal", "metalcore", "nu metal", "hard rock", "thrash metal", "death metal"] },
  { id: "punk", label: "punk", aliases: ["punk", "punk rock", "hardcore punk", "post hardcore"] },
  { id: "pop_punk", label: "pop punk", aliases: ["pop punk", "pop-punk", "skate punk"] },
  { id: "emo", label: "emo", aliases: ["emo", "midwest emo", "emo rap", "emocore"] },
  { id: "grunge", label: "grunge", aliases: ["grunge", "post grunge"] },
  { id: "post_punk", label: "post-punk", aliases: ["post punk", "post-punk", "darkwave", "coldwave", "new wave"] },
  { id: "shoegaze", label: "shoegaze", aliases: ["shoegaze", "shoegazing", "nu gaze"] },
  { id: "dream_pop", label: "dream pop", aliases: ["dream pop", "dreampop", "ethereal"] },
  { id: "bedroom_pop", label: "bedroom pop", aliases: ["bedroom pop", "bedroom"] },
  { id: "lofi", label: "lo-fi", aliases: ["lo fi", "lofi", "lo-fi", "lofi hip hop", "chillhop"] },
  { id: "psychedelic", label: "psicodélico", aliases: ["psychedelic", "psychedelic rock", "neo psychedelia", "psych"] },
  { id: "garage", label: "garage rock", aliases: ["garage rock", "garage", "garage punk"] },
  { id: "britpop", label: "britpop", aliases: ["britpop", "brit pop", "madchester"] },
  { id: "progressive", label: "progressivo", aliases: ["progressive rock", "progressive", "prog", "math rock", "post rock"] },
  { id: "experimental", label: "experimental", aliases: ["experimental", "avant garde", "noise", "glitch"] },
  { id: "art_pop", label: "art pop", aliases: ["art pop", "chamber pop", "baroque pop", "art rock"] },
  { id: "synthpop", label: "synthpop", aliases: ["synthpop", "synth pop", "synthwave", "retrowave", "electroclash"] },
  { id: "hyperpop", label: "hyperpop", aliases: ["hyperpop", "pc music", "digicore", "glitchcore"] },
  { id: "electronic", label: "eletrônica", aliases: ["electronic", "electronica", "electro", "idm"] },
  { id: "house", label: "house", aliases: ["house", "deep house", "tech house", "progressive house", "future house"] },
  { id: "techno", label: "techno", aliases: ["techno", "minimal techno", "hard techno"] },
  { id: "edm", label: "EDM", aliases: ["edm", "trance", "big room", "electro house", "future bass", "dance"] },
  { id: "bass", label: "bass/dubstep", aliases: ["dubstep", "bass music", "riddim", "brostep", "uk garage", "2 step"] },
  { id: "dnb", label: "drum and bass", aliases: ["drum and bass", "dnb", "jungle", "liquid funk"] },
  { id: "ambient", label: "ambient", aliases: ["ambient", "drone", "dark ambient", "new age"] },
  { id: "downtempo", label: "downtempo", aliases: ["downtempo", "chillout", "chill out", "trip hop", "trip-hop"] },
  { id: "hip_hop", label: "hip-hop", aliases: ["hip hop", "hip-hop", "hiphop", "rap", "east coast hip hop", "west coast hip hop", "boom bap"] },
  { id: "trap", label: "trap", aliases: ["trap", "trap music", "melodic trap", "rage", "plugg"] },
  { id: "drill", label: "drill", aliases: ["drill", "uk drill", "brooklyn drill", "chicago drill"] },
  { id: "phonk", label: "phonk", aliases: ["phonk", "drift phonk", "brazilian phonk"] },
  { id: "rnb", label: "R&B", aliases: ["rnb", "r and b", "r b", "contemporary r b", "alternative r b", "alternative rnb"] },
  { id: "neo_soul", label: "neo soul", aliases: ["neo soul", "neo-soul"] },
  { id: "soul", label: "soul", aliases: ["soul", "motown", "northern soul", "classic soul"] },
  { id: "funk_us", label: "funk", aliases: ["funk", "p funk", "g funk"] },
  { id: "disco", label: "disco", aliases: ["disco", "nu disco", "italo disco"] },
  { id: "jazz", label: "jazz", aliases: ["jazz", "smooth jazz", "jazz fusion", "vocal jazz", "nu jazz"] },
  { id: "blues", label: "blues", aliases: ["blues", "blues rock", "delta blues"] },
  { id: "classical", label: "clássica", aliases: ["classical", "orchestral", "baroque", "romantic era", "contemporary classical", "modern classical", "neoclassical"] },
  { id: "soundtrack", label: "trilha sonora", aliases: ["soundtrack", "score", "film score", "ost", "original soundtrack", "musical"] },
  { id: "folk", label: "folk", aliases: ["folk", "folk rock", "americana", "contemporary folk"] },
  { id: "indie_folk", label: "indie folk", aliases: ["indie folk", "folk pop", "chamber folk", "stomp and holler"] },
  { id: "singer_songwriter", label: "cantor-compositor", aliases: ["singer songwriter", "singer-songwriter", "songwriter"] },
  { id: "country", label: "country", aliases: ["country", "country pop", "bluegrass", "alt country"] },
  { id: "reggae", label: "reggae", aliases: ["reggae", "dub", "dancehall", "ska", "roots reggae"] },
  { id: "latin", label: "latina", aliases: ["latin", "latin pop", "salsa", "bachata", "cumbia", "bolero"] },
  { id: "reggaeton", label: "reggaeton", aliases: ["reggaeton", "reggaetón", "urbano latino", "latin trap", "dembow"] },
  { id: "kpop", label: "k-pop", aliases: ["k pop", "kpop", "k-pop", "korean", "k rap", "k indie"] },
  { id: "jpop", label: "j-pop", aliases: ["j pop", "jpop", "j-pop", "j rock", "japanese", "vocaloid"] },
  { id: "anime", label: "anime", aliases: ["anime", "anisong", "anime opening", "anime ost"] },
  { id: "city_pop", label: "city pop", aliases: ["city pop", "japanese city pop"] },
  { id: "afrobeats", label: "afrobeats", aliases: ["afrobeats", "afrobeat", "afropop", "amapiano", "afro house"] },
  { id: "gospel", label: "gospel", aliases: ["gospel", "christian", "worship", "ccm", "louvor"] },
  { id: "game_music", label: "música de games", aliases: ["video game music", "vgm", "game soundtrack", "chiptune", "8 bit"] },
  // ── Brasil ──
  { id: "mpb", label: "MPB", aliases: ["mpb", "musica popular brasileira", "nova mpb", "brazilian", "brasil", "brazil"] },
  { id: "bossa_nova", label: "bossa nova", aliases: ["bossa nova", "bossa"] },
  { id: "samba", label: "samba", aliases: ["samba", "samba rock", "samba enredo"] },
  { id: "pagode", label: "pagode", aliases: ["pagode", "pagode baiano"] },
  { id: "sertanejo", label: "sertanejo", aliases: ["sertanejo", "sertanejo universitario", "sertanejo pop", "agronejo", "modao"] },
  { id: "forro", label: "forró", aliases: ["forro", "xote", "baiao", "forro universitario"] },
  { id: "funk_br", label: "funk brasileiro", aliases: ["funk carioca", "baile funk", "funk brasileiro", "funk paulista", "funk mandelao", "funk ostentacao", "brazilian funk", "funk consciente", "funk melody"] },
  { id: "brega_funk", label: "brega funk", aliases: ["brega funk", "brega", "tecnobrega"] },
  { id: "axe", label: "axé", aliases: ["axe", "axé", "arrocha", "piseiro", "pisadinha"] },
  { id: "rap_br", label: "rap nacional", aliases: ["rap nacional", "rap brasileiro", "trap brasileiro", "brazilian hip hop", "brazilian trap", "trap br", "hip hop brasileiro"] },
  { id: "rock_br", label: "rock nacional", aliases: ["rock nacional", "rock brasileiro", "brazilian rock", "manguebeat"] },
  // ── Clima / estilo ──
  { id: "sad", label: "triste", aliases: ["sad", "melancholic", "melancholy", "depressing", "heartbreak", "sad songs", "melancolia", "triste"] },
  { id: "happy", label: "alegre", aliases: ["happy", "feel good", "upbeat", "cheerful", "fun"] },
  { id: "chill", label: "chill", aliases: ["chill", "chillout vibes", "relaxing", "mellow", "calm", "relax"] },
  { id: "energetic", label: "enérgico", aliases: ["energetic", "hype", "pump up", "intense"] },
  { id: "romantic", label: "romântico", aliases: ["romantic", "love", "love songs", "romance", "sensual", "sexy"] },
  { id: "dark", label: "sombrio", aliases: ["dark", "gothic", "goth", "haunting", "atmospheric"] },
  { id: "dreamy", label: "etéreo", aliases: ["dreamy", "beautiful", "ethereal vibes", "spacey", "hazy"] },
  { id: "nostalgic", label: "nostálgico", aliases: ["nostalgic", "nostalgia", "throwback", "oldies"] },
  { id: "party", label: "festa", aliases: ["party", "club", "banger", "bangers", "summer hit"] },
  { id: "summer", label: "verão", aliases: ["summer", "beach", "tropical", "sunny"] },
  { id: "night", label: "madrugada", aliases: ["night", "late night", "nighttime", "midnight", "night drive"] },
  { id: "acoustic", label: "acústico", aliases: ["acoustic", "unplugged", "acustico", "voz e violao"] },
  { id: "piano", label: "piano", aliases: ["piano", "piano ballad", "solo piano"] },
  { id: "instrumental", label: "instrumental", aliases: ["instrumental", "instrumentals", "no vocals"] },
  { id: "female_vocals", label: "vocal feminino", aliases: ["female vocalists", "female vocalist", "female vocals", "female", "girl power"] },
  { id: "male_vocals", label: "vocal masculino", aliases: ["male vocalists", "male vocalist", "male vocals"] },
  { id: "viral", label: "viral", aliases: ["tiktok", "tik tok", "viral", "tiktok viral", "reels", "trending", "meme"] },
  { id: "cover", label: "cover/versão", aliases: ["cover", "covers", "cover song", "remake"] },
  // ── Uso (para que a comunidade diz que a música serve) ──
  { id: "workout", label: "academia", aliases: ["workout", "gym", "training", "running", "run", "fitness", "academia", "treino", "motivation", "beast mode"] },
  { id: "gaming", label: "gamer", aliases: ["gaming", "gaming music", "music for gaming", "gamer", "games", "game", "jogos"] },
  { id: "study", label: "estudo/foco", aliases: ["study", "studying", "study music", "focus", "concentration", "work music", "estudar", "estudo", "reading"] },
  { id: "sleep", label: "sono", aliases: ["sleep", "sleeping", "sleep music", "lullaby", "dormir", "bedtime"] },
  { id: "driving", label: "estrada", aliases: ["driving", "road trip", "driving music", "car music", "night drive", "cruising"] },
  { id: "sports", label: "esporte/torcida", aliases: ["sports", "stadium", "anthem", "football", "soccer", "world cup", "copa do mundo", "torcida"] },
  { id: "holiday", label: "datas festivas", aliases: ["christmas", "xmas", "natal", "carnaval", "carnival", "festa junina", "halloween", "new year"] },
];

export const VOCAB_SIZE = VOCAB.length;
export const VOCAB_INDEX: Record<string, number> = Object.fromEntries(VOCAB.map((v, i) => [v.id, i]));

/** Normaliza uma tag livre: minúsculas, sem acento, sem pontuação. */
export function normalizeTag(tag: string): string {
  return stripAccents(tag.toLowerCase())
    .replace(/[_\-\/]+/g, " ")
    .replace(/[^a-z0-9& ]+/g, "")
    .replace(/&/g, " and ")
    .replace(/\s+/g, " ")
    .trim();
}

// Índice de aliases → entradas. Aliases com várias palavras são buscados como sequência.
const aliasIndex = new Map<string, number[]>();
VOCAB.forEach((entry, i) => {
  for (const alias of entry.aliases) {
    const key = normalizeTag(alias);
    const list = aliasIndex.get(key) ?? [];
    if (!list.includes(i)) list.push(i);
    aliasIndex.set(key, list);
  }
});
const MAX_ALIAS_WORDS = Math.max(...[...aliasIndex.keys()].map((k) => k.split(" ").length));

/** Quais entradas do vocabulário uma tag livre representa. */
export function matchTag(tag: string): number[] {
  const norm = normalizeTag(tag);
  if (!norm) return [];
  const exact = aliasIndex.get(norm);
  if (exact) return exact;
  // Procura sequências de palavras dentro da tag ("dark synthpop" → dark + synthpop).
  const words = norm.split(" ");
  const found = new Set<number>();
  for (let n = Math.min(MAX_ALIAS_WORDS, words.length); n >= 1; n--) {
    for (let i = 0; i + n <= words.length; i++) {
      const hit = aliasIndex.get(words.slice(i, i + n).join(" "));
      if (hit) hit.forEach((h) => found.add(h));
    }
  }
  return [...found];
}

/**
 * Converte listas de tags com contagem em pesos [0..1] por entrada do vocabulário.
 * Cada lista é normalizada pela maior contagem; `weight` multiplica a lista toda.
 */
export function tagsToVocab(lists: { tags: TagCount[] | null | undefined; weight: number }[]): number[] {
  const out = new Array(VOCAB_SIZE).fill(0);
  for (const { tags, weight } of lists) {
    if (!tags || tags.length === 0) continue;
    const max = Math.max(...tags.map((t) => t.count), 1);
    for (const t of tags.slice(0, 40)) {
      const w = weight * Math.sqrt(Math.max(t.count, 0) / max);
      if (w < 0.05) continue;
      for (const idx of matchTag(t.name)) out[idx] = Math.max(out[idx], w);
    }
  }
  return out;
}
