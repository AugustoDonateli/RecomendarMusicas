"use client";

// Pacote do dia: rasga o pacote, revela 5 cartas uma por uma (a última é a especial), ouve as prévias.

import { useEffect, useState, type CSSProperties } from "react";
import { getJson, sendJson, streamNdjson } from "@/components/client";
import { DiscoverTabs } from "@/components/DiscoverTabs";
import { useBackdrop } from "@/components/fx/Backdrop";
import { CardPack } from "@/components/fx/Objects";
import { Wordmark } from "@/components/Mark";
import { usePreview } from "@/components/preview";
import { RARITIES, RARITY_LABEL, type Rarity } from "@/lib/pack/rarity";

type Card = {
  recommendationId: string;
  trackId: string;
  name: string;
  artists: string[];
  albumImageUrl: string | null;
  releaseYear: number | null;
  predictedPct: number;
  reason: string;
  rarity: Rarity;
};
type Pack = { day: string; cards: Card[] | null; openedAt: string | null; streak: number; best: number; collection: Record<Rarity, number> };
type Phase = "loading" | "closed" | "making" | "tearing" | "reveal" | "summary";

const RARITY_STYLE: Record<Rarity, { edge: string; ink: string; glow: string; ring: string }> = {
  comum: { edge: "bg-[#2c2c2c]", ink: "text-white/80", glow: "", ring: "ring-white/10" },
  rara: { edge: "bg-lilac", ink: "text-[#15142e]", glow: "shadow-[0_0_70px_-10px_#9894f0]", ring: "ring-lilac/50" },
  epica: { edge: "bg-coral", ink: "text-[#2a1012]", glow: "shadow-[0_0_80px_-8px_#e8888a]", ring: "ring-coral/60" },
  lendaria: { edge: "edge-holo", ink: "text-[#15142e]", glow: "shadow-[0_0_110px_-6px_#b7a4ff]", ring: "ring-white/70" },
};

const send = (type: string, c: Card) => sendJson("/api/events", { type, trackId: c.trackId, recommendationId: c.recommendationId, meta: { via: "pack" } }).catch(() => {});

function untilTomorrow(day: string) {
  // Brasília é UTC−3: o próximo pacote sai à meia-noite daqui (03:00 em UTC).
  const ms = Date.parse(`${day}T03:00:00Z`) + 86_400_000 - Date.now();
  const h = Math.max(0, Math.floor(ms / 3_600_000));
  const m = Math.max(0, Math.floor((ms % 3_600_000) / 60_000));
  return h > 0 ? `${h} h ${m} min` : `${m} min`;
}

export function DailyPack() {
  const [pack, setPack] = useState<Pack | null>(null);
  const [phase, setPhase] = useState<Phase>("loading");
  const [progress, setProgress] = useState("");
  const [shown, setShown] = useState(0); // quantas já foram reveladas
  const [flipped, setFlipped] = useState(false);
  const [thumbs, setThumbs] = useState<Record<string, 1 | -1>>({});
  const [saved, setSaved] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { state: pv, play, stop, toggle, unlock } = usePreview();

  const cards = pack?.cards ?? [];
  const current = cards[shown];
  const special = phase === "reveal" && flipped && shown === cards.length - 1;

  useBackdrop(
    phase === "making" ? { mix: [0, 0.85, 0], energy: 0.75, speed: 1.5 } : special ? { mix: [0.2, 0.3, 0.6], seed: 33, energy: 0.8, speed: 1.2 } : { mix: [0.5, 0.1, 0.15], seed: 31, energy: 0.45 },
  );

  useEffect(() => {
    getJson<Pack>("/api/pack")
      .then((p) => {
        setPack(p);
        setPhase(p.openedAt && p.cards ? "summary" : "closed");
      })
      .catch((e) => setError(e.message));
  }, []);

  useEffect(() => {
    if (phase !== "reveal" && phase !== "summary") stop();
  }, [phase, stop]);

  const tear = async (p: Pack) => {
    setPhase("tearing");
    await new Promise((r) => setTimeout(r, window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 50 : 1250));
    const opened = await sendJson<Pack>("/api/pack", {}, "PUT").catch(() => p);
    setPack({ ...opened, cards: opened.cards ?? p.cards });
    setShown(0);
    setFlipped(false);
    setPhase("reveal");
  };

  const open = async () => {
    unlock();
    setError(null);
    if (pack?.cards) return tear(pack);
    setPhase("making");
    setProgress("Escolhendo as cartas de hoje…");
    try {
      let got: Pack | null = null;
      await streamNdjson("/api/pack", {}, (m) => {
        if (m.type === "progress") setProgress(String(m.message));
        if (m.type === "result") got = m as unknown as Pack;
      });
      if (!got) throw new Error("Não deu pra montar o pacote.");
      setPack(got);
      await tear(got);
    } catch (e) {
      setError((e as Error).message);
      setPhase("closed");
    }
  };

  const flip = () => {
    if (!current) return;
    if (!flipped) {
      setFlipped(true);
      play(current.trackId);
      return;
    }
    if (shown + 1 >= cards.length) {
      setPhase("summary");
      return;
    }
    setFlipped(false);
    setShown((n) => n + 1);
  };

  const thumb = (c: Card, v: 1 | -1) => {
    if (thumbs[c.recommendationId] === v) return;
    setThumbs((t) => ({ ...t, [c.recommendationId]: v }));
    send(v === 1 ? "thumb_up" : "thumb_down", c);
  };

  const save = async () => {
    const keep = cards.filter((c) => thumbs[c.recommendationId] !== -1);
    if (!keep.length || !pack) return;
    setSaving(true);
    try {
      const [y, m, d] = pack.day.split("-");
      const r = await sendJson<{ url: string }>("/api/playlist", { name: `Pacote do dia · ${d}/${m}/${y}`, tracks: keep.map((c) => ({ trackId: c.trackId, recommendationId: c.recommendationId })) });
      setSaved(r.url);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const dateLabel = pack ? new Date(`${pack.day}T12:00:00Z`).toLocaleDateString("pt-BR", { day: "numeric", month: "short", timeZone: "UTC" }) : "";

  return (
    <div className="mx-auto w-full max-w-6xl px-6 pb-24 pt-6">
      <DiscoverTabs current="/descobrir/pacote" />

      {error && phase !== "closed" && phase !== "summary" && (
        <div role="alert" className="panel mx-auto max-w-xl !border-coral/40 p-5 text-sm">
          <strong className="text-coral">Ops:</strong> {error}
        </div>
      )}

      {phase === "loading" && !error && (
        <div className="grid min-h-[60vh] place-items-center">
          <p className="kicker animate-pulse text-xl text-lilac">Carregando…</p>
        </div>
      )}

      {(phase === "closed" || phase === "making" || phase === "tearing") && pack && (
        <div className="grid min-h-[64vh] items-center gap-12 md:grid-cols-[1.1fr_1fr]">
          <header className="rise">
            <p className="kicker text-lg text-lilac">Pacote do dia · {dateLabel}</p>
            <h1 className="display mt-2 text-[clamp(2.4rem,5.4vw,4.6rem)]">5 cartas novas. Uma é especial.</h1>
            <p className="mt-4 max-w-xl text-white/70">
              Todo dia um pacote com músicas escolhidas pra você. Quanto mais escondida a música e maior a chance de você curtir, mais rara a carta. Abra em dias seguidos pra manter a sequência.
            </p>
            <div className="mt-6 flex flex-wrap items-center gap-3">
              <button className="btn btn-primary !px-8 !py-4 !text-base" disabled={phase !== "closed"} onClick={open}>
                {phase === "making" ? "Embalando…" : phase === "tearing" ? "Abrindo…" : "Abrir pacote"}
              </button>
              <StreakBadge streak={pack.streak} best={pack.best} />
            </div>
            <p aria-live="polite" className="mt-4 h-5 text-sm text-white/55">
              {phase === "making" && progress}
            </p>
            {error && (
              <p role="alert" className="mt-2 text-sm text-coral">
                {error}
              </p>
            )}
            <Collection c={pack.collection} />
          </header>
          <div className="rise d2 mx-auto w-[min(72vw,320px)]">
            <div className={phase === "making" ? "pack-wiggle" : phase === "closed" ? "tilt" : ""}>
              <CardPack
                lines={["pacote", "do dia"]}
                edge={`garimpo · ${dateLabel}`}
                foot={["5 cartas", pack.streak > 0 ? `${pack.streak} dia${pack.streak > 1 ? "s" : ""}` : "dia 1"]}
                open={phase === "tearing"}
              />
            </div>
          </div>
        </div>
      )}

      {phase === "reveal" && current && (
        <div className="flex min-h-[70vh] flex-col items-center justify-center">
          <p className="mb-5 text-sm tabular-nums text-white/55">
            Carta {shown + 1} de {cards.length}
            {shown === cards.length - 1 && " · a especial"}
          </p>
          <button
            key={current.recommendationId}
            className="card-deal relative aspect-[5/7] w-[min(76vw,330px)] focus-visible:outline-none"
            style={{ perspective: "1400px" }}
            onClick={flip}
            aria-label={flipped ? `${current.name}, ${RARITY_LABEL[current.rarity]}. Toque pra próxima` : "Revelar carta"}
          >
            <div
              className="relative h-full w-full transition-transform duration-700 ease-[cubic-bezier(.16,1,.3,1)]"
              style={{ transformStyle: "preserve-3d", transform: flipped ? "rotateY(180deg)" : "none" }}
            >
              <CardBack />
              <div className="absolute inset-0" style={{ transform: "rotateY(180deg)", backfaceVisibility: "hidden" }}>
                <CardFace card={current} />
              </div>
            </div>
          </button>
          <div className="mt-6 h-16 text-center">
            {flipped ? (
              <>
                <p
                  key={current.rarity + shown}
                  className={`kicker pop text-2xl ${current.rarity === "lendaria" ? "text-white" : current.rarity === "epica" ? "text-coral" : current.rarity === "rara" ? "text-lilac" : "text-white/70"}`}
                >
                  {RARITY_LABEL[current.rarity]}
                  {current.rarity === "lendaria" && "!"}
                </p>
                <p className="mt-1 text-xs text-white/50">{pv.missing ? "Sem prévia pra essa" : pv.playing ? "Tocando a prévia" : ""} · toque na carta pra continuar</p>
              </>
            ) : (
              <p className="text-sm text-white/55">Toque na carta pra revelar</p>
            )}
          </div>
          <button className="mt-2 text-xs font-semibold text-white/45 underline-offset-4 hover:text-white hover:underline" onClick={() => setPhase("summary")}>
            Pular pra ver todas
          </button>
        </div>
      )}

      {phase === "summary" && pack && (
        <div>
          <header className="rise flex flex-wrap items-end justify-between gap-6">
            <div>
              <p className="kicker text-lg text-lilac">Pacote do dia · {dateLabel}</p>
              <h1 className="display mt-2 text-[clamp(2.2rem,5vw,4rem)]">Suas cartas de hoje</h1>
              <p className="mt-3 text-white/70">Toque numa carta pra ouvir a prévia. Próximo pacote em {untilTomorrow(pack.day)}.</p>
            </div>
            <StreakBadge streak={pack.streak} best={pack.best} />
          </header>

          <ol className="mt-10 grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 lg:grid-cols-5">
            {cards.map((c, i) => {
              const on = pv.trackId === c.trackId && pv.playing;
              return (
                <li key={c.recommendationId} className="rise" style={{ "--i": i, "--step": "0.08s" } as CSSProperties}>
                  <button
                    className={`block w-full transition-transform duration-300 hover:-translate-y-1 ${on ? "-translate-y-1" : ""}`}
                    onClick={() => (pv.trackId === c.trackId ? toggle() : play(c.trackId))}
                    aria-label={`${on ? "Pausar" : "Ouvir"} ${c.name}`}
                  >
                    <CardFace card={c} small playing={on} />
                  </button>
                  <div className="mt-3 flex items-center justify-center gap-2">
                    <button className="chip !px-3 !py-1.5 !text-xs" aria-pressed={thumbs[c.recommendationId] === 1} onClick={() => thumb(c, 1)}>
                      Curti
                    </button>
                    <button className="chip !px-3 !py-1.5 !text-xs" aria-pressed={thumbs[c.recommendationId] === -1} onClick={() => thumb(c, -1)}>
                      Não
                    </button>
                  </div>
                </li>
              );
            })}
          </ol>

          <div className="mt-10 flex flex-wrap items-center gap-3">
            {saved ? (
              <a href={saved} target="_blank" rel="noreferrer" className="btn btn-lilac !px-6 !py-3.5">
                Abrir no Spotify
              </a>
            ) : (
              <button className="btn btn-primary !px-6 !py-3.5" disabled={saving} onClick={save}>
                {saving ? "Salvando…" : "Salvar o pacote no Spotify"}
              </button>
            )}
            {error && (
              <p role="alert" className="text-sm text-coral">
                {error}
              </p>
            )}
          </div>
          <Collection c={pack.collection} />
        </div>
      )}
    </div>
  );
}

function CardBack() {
  return (
    <div
      className="foil sheen absolute inset-0 flex items-center justify-center overflow-hidden rounded-[22px] shadow-[0_40px_90px_-30px_#000,inset_0_0_0_1px_#ffffff80]"
      style={{ backfaceVisibility: "hidden" }}
    >
      <div className="absolute inset-[6%] rounded-[16px] border-2 border-black/15" />
      <div className="text-[#0c0c0c]">
        <Wordmark height={34} />
      </div>
    </div>
  );
}

function CardFace({ card, small = false, playing = false }: { card: Card; small?: boolean; playing?: boolean }) {
  const st = RARITY_STYLE[card.rarity];
  return (
    <div
      className={`@container relative flex aspect-[5/7] w-full overflow-hidden rounded-[22px] border border-white/15 bg-[#121212] text-left ring-2 ${st.ring} ${small ? "" : st.glow} ${card.rarity === "lendaria" ? "sheen" : ""}`}
    >
      <div className="flex min-w-0 flex-1 flex-col p-[7%]">
        <div className={`relative mx-auto mt-[3%] aspect-square w-[80%] overflow-hidden rounded-full ring-1 ring-white/10 ${playing ? "animate-[spin_6s_linear_infinite]" : ""}`}>
          {card.albumImageUrl ? (
            <img src={card.albumImageUrl} alt="" draggable={false} className="h-full w-full object-cover" />
          ) : (
            <div className="h-full w-full bg-[radial-gradient(circle_at_50%_40%,#2b2550,#0f0f16_70%)]" />
          )}
          <span className="absolute left-1/2 top-1/2 h-[14%] w-[14%] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#121212] ring-1 ring-white/20" />
        </div>
        <div className="condensed mt-auto line-clamp-2 text-[12cqw] leading-[0.95] text-white">{card.name}</div>
        <div className="mt-1 truncate text-[max(9px,4.4cqw)] font-semibold text-white/65">{card.artists.join(", ")}</div>
        <div className="mt-[5%] grid grid-cols-2 gap-2 border-t border-white/15 pt-[5%]">
          <div>
            <div className="text-[max(7px,3cqw)] font-bold uppercase tracking-[0.06em] text-white/50">Chance</div>
            <div className="condensed text-[9cqw] text-white">{card.predictedPct}%</div>
          </div>
          <div>
            <div className="text-[max(7px,3cqw)] font-bold uppercase tracking-[0.06em] text-white/50">Ano</div>
            <div className="condensed text-[9cqw] text-white">{card.releaseYear ?? "—"}</div>
          </div>
        </div>
      </div>
      <div className={`${st.edge} ${st.ink} flex w-[12%] shrink-0 items-center justify-center`}>
        <span className="vertical kicker whitespace-nowrap text-[4.4cqw] uppercase tracking-[0.1em]">{RARITY_LABEL[card.rarity]}</span>
      </div>
    </div>
  );
}

function StreakBadge({ streak, best }: { streak: number; best: number }) {
  return (
    <span className="inline-flex items-center gap-3 rounded-full border border-white/15 bg-white/[0.04] px-4 py-2 text-sm">
      <span className="display-num text-2xl text-lilac">{streak}</span>
      <span className="leading-tight text-white/65">
        dia{streak === 1 ? "" : "s"} seguido{streak === 1 ? "" : "s"}
        {best > streak && <span className="block text-xs text-white/40">recorde: {best}</span>}
      </span>
    </span>
  );
}

function Collection({ c }: { c: Record<Rarity, number> }) {
  const total = RARITIES.reduce((s, r) => s + c[r], 0);
  if (!total) return null;
  return (
    <div className="mt-10 border-t border-white/10 pt-5">
      <p className="text-xs font-bold uppercase tracking-[0.14em] text-white/45">Sua coleção · {total} cartas</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {[...RARITIES].reverse().map((r) => (
          <span key={r} className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-bold ring-1 ${RARITY_STYLE[r].ring}`}>
            <span className={`h-2.5 w-2.5 rounded-full ${RARITY_STYLE[r].edge}`} />
            {RARITY_LABEL[r]}: {c[r]}
          </span>
        ))}
      </div>
    </div>
  );
}
