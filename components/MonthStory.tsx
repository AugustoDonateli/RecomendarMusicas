"use client";

// Retrospectiva mensal em story: o mês em música e como o gosto mudou desde o mês anterior.

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { getJson } from "@/components/client";
import { useBackdrop } from "@/components/fx/Backdrop";
import { HoloDefs, HoloShape, TradingCard } from "@/components/fx/Objects";
import { Mark } from "@/components/Mark";
import { CountUp, RankList, Story, type Slide } from "@/components/story/Story";
import type { MonthData } from "@/lib/pipeline/monthly";

const SCALARS: { key: keyof MonthData["taste"]; label: string; left: string; right: string }[] = [
  { key: "niche", label: "Nicho", left: "mais popular", right: "mais nichado" },
  { key: "energy", label: "Energia", left: "mais calmo", right: "mais agitado" },
  { key: "era", label: "Época", left: "mais antigo", right: "mais recente" },
  { key: "discovery", label: "Descoberta", left: "mais familiar", right: "mais longe da bolha" },
  { key: "instrumental", label: "Instrumental", left: "mais cantado", right: "mais instrumental" },
];

const monthName = (m: string) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString("pt-BR", { month: "long", timeZone: "UTC" });
const monthYear = (m: string) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString("pt-BR", { month: "long", year: "numeric", timeZone: "UTC" });

function Center({ children, wide = false }: { children: ReactNode; wide?: boolean }) {
  return (
    <div className="flex h-full w-full flex-col items-center justify-center px-6 pb-36 pt-24 text-center md:pt-28">
      <div className={`w-full ${wide ? "max-w-5xl" : "max-w-[760px]"}`}>{children}</div>
    </div>
  );
}
const H = "display text-lilac text-[clamp(2rem,4.4vw,3.9rem)]";
const K = "kicker text-lilac text-[clamp(1.05rem,1.7vw,1.45rem)]";
const SUB = "kicker mx-auto mt-5 max-w-[34rem] text-[clamp(.98rem,1.4vw,1.15rem)] leading-snug text-white/90";
const BIG = "display-num text-lilac text-[clamp(6rem,17vw,13.5rem)]";

export function MonthStory() {
  const router = useRouter();
  const params = useSearchParams();
  const m = params.get("m");
  const [resp, setResp] = useState<{ data: MonthData | null; months: string[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useBackdrop(resp?.data ? null : { mix: [0, 0.6, 0], energy: 0.5 });

  useEffect(() => {
    getJson<{ data: MonthData | null; months: string[] }>(`/api/month${m ? `?m=${m}` : ""}`)
      .then(setResp)
      .catch((e) => setError(e.message));
  }, [m]);

  if (error)
    return (
      <div className="mx-auto max-w-3xl px-6 py-16">
        <div role="alert" className="panel !border-coral/40 p-5 text-sm">
          <strong className="text-coral">Não deu pra montar a retrospectiva:</strong> {error}
        </div>
      </div>
    );
  if (!resp)
    return (
      <div className="mx-auto grid min-h-[60vh] max-w-3xl place-items-center px-6">
        <p className="kicker animate-pulse text-xl text-lilac">Juntando o seu mês…</p>
      </div>
    );
  if (!resp.data)
    return (
      <div className="mx-auto max-w-3xl px-6 py-16">
        <p className="panel p-6 text-white/70">
          Não tem retrospectiva guardada pra esse mês.{" "}
          <Link href="/dna/mes" className="font-semibold text-lilac">
            Ver o mês atual
          </Link>
        </p>
      </div>
    );
  return <MonthSlides key={resp.data.month} d={resp.data} months={resp.months} onExit={() => router.push("/dna")} />;
}

function MonthSlides({ d, months, onExit }: { d: MonthData; months: string[]; onExit: () => void }) {
  const name = monthName(d.month);
  const s = d.stats;
  const older = months.filter((x) => x < d.month).slice(0, 3);
  const deltas = d.prevTaste ? SCALARS.map((x) => ({ ...x, now: d.taste[x.key], before: d.prevTaste![x.key], delta: Math.round((d.taste[x.key] - d.prevTaste![x.key]) * 100) })) : null;
  const biggest = deltas ? [...deltas].sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))[0] : null;
  const topArtist = d.topArtists[0];

  const slides: (Slide | false | null | undefined)[] = [
    {
      id: "oi",
      backdrop: { mix: [0, 0.4, 0.8], energy: 0.85, seed: 41 },
      duration: 5000,
      content: () => (
        <Center>
          <p className={`${K} rise`}>Retrospectiva do mês</p>
          <h2 className={`${H} rise d1 mt-3 !text-[clamp(2.6rem,7vw,6rem)]`}>Seu {name}</h2>
          <p className={`${SUB} rise d2`}>{d.partial ? "Até agora. " : ""}O que tocou, o que você garimpou e como o seu gosto mudou.</p>
        </Center>
      ),
    },
    s.recs > 0 && {
      id: "numeros",
      backdrop: { mix: [0.9, 0, 0], seed: 42, energy: 0.7 },
      duration: 9000,
      content: ({ active, stage }) => (
        <Center>
          <p className={`${K} rise`}>Garimpadas que você curtiu</p>
          <p className={`${BIG} pop d1 mt-2`}>
            <CountUp to={s.liked} delay={stage + 450} instant={!active} />
          </p>
          <p className={`${H} rise after mt-2 !text-[clamp(1.5rem,2.8vw,2.4rem)]`}>{s.liked === 1 ? "música nova" : "músicas novas"} no seu gosto</p>
          <p className={`${SUB} rise after d1`}>
            De {s.recs.toLocaleString("pt-BR")} recomendadas, você ouviu {s.played.toLocaleString("pt-BR")}
            {s.later > 0 && ` e voltou pra ${s.later} lá no Spotify`}.{s.hitRate != null && ` Acerto de ${Math.round(s.hitRate * 100)}%.`}
          </p>
        </Center>
      ),
    },
    d.topTracks.length > 0 && {
      id: "mais-ouvidas",
      backdrop: { mix: [0.85, 0, 0], seed: 43, energy: 0.65 },
      duration: 8000,
      content: () => (
        <Center>
          <p className={`${K} rise mb-6`}>As que mais tocaram no seu {name}</p>
          <RankList items={d.topTracks.map((t) => ({ title: t.name, sub: t.artists.join(", ") }))} />
        </Center>
      ),
    },
    topArtist && {
      id: "artistas",
      backdrop: { mix: [0, 0, 0], wash: 1, energy: 0.8, seed: 44 },
      duration: 8000,
      content: () => (
        <Center wide>
          <div className="flex flex-col items-center gap-7 md:flex-row md:gap-16">
            <div className="pop mx-auto w-[min(290px,46vw,27vh)] shrink-0 md:mx-0 md:w-[min(320px,42vh)]">
              <div className="tilt">
                <TradingCard
                  rank="#1"
                  title={topArtist.name}
                  art={
                    topArtist.image ? (
                      <img src={topArtist.image} alt="" className="h-full w-full rounded-full object-cover" />
                    ) : (
                      <HoloShape kind="note" className="block" style={{ width: "62%", height: "auto", aspectRatio: "1" }} />
                    )
                  }
                  stats={[
                    { label: "Mês", value: name.slice(0, 3) },
                    { label: "Ranking", value: "#1" },
                  ]}
                  edge={`Artista de ${name}`}
                />
              </div>
            </div>
            <div className="w-full max-w-md text-center md:text-left">
              <p className="kicker rise text-white/80">O artista do seu mês</p>
              <h2 className={`${H} rise d1 mt-2`}>{topArtist.name}</h2>
              {d.topArtists.length > 1 && (
                <ol className="rise d2 mt-6 text-left">
                  {d.topArtists.slice(1, 5).map((a, i, arr) => (
                    <li key={a.name} className={`flex items-center gap-4 border-t border-white/70 py-2.5 ${i === arr.length - 1 ? "border-b" : ""}`}>
                      <span className="w-5 text-right font-bold text-white/80">{i + 2}</span>
                      <span className="kicker flex-1 truncate text-lg">{a.name}</span>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </div>
        </Center>
      ),
    },
    d.best && {
      id: "achado",
      backdrop: { mix: [0.2, 0.3, 0.6], seed: 45, energy: 0.85 },
      duration: 9000,
      content: () => (
        <Center wide>
          <div className="flex flex-col items-center gap-7 md:flex-row md:gap-16">
            <div className="pop mx-auto w-[min(290px,46vw,27vh)] shrink-0 md:mx-0 md:w-[min(320px,42vh)]">
              <div className="tilt">
                <TradingCard
                  rank="#1"
                  title={d.best!.name}
                  art={
                    d.best!.image ? (
                      <img src={d.best!.image} alt="" className="h-full w-full rounded-full object-cover" />
                    ) : (
                      <HoloShape kind="spark" className="block" style={{ width: "62%", height: "auto", aspectRatio: "1" }} />
                    )
                  }
                  stats={[
                    { label: "Chance prevista", value: `${d.best!.predictedPct}%` },
                    { label: "Ano", value: d.best!.year ? String(d.best!.year) : "—" },
                  ]}
                  edge="O achado do mês"
                  footer={d.best!.artists.join(", ")}
                />
              </div>
            </div>
            <div className="w-full max-w-md text-center md:text-left">
              <p className="kicker rise text-white/80">O melhor achado do mês</p>
              <h2 className={`${H} rise d1 mt-2 !text-[clamp(1.8rem,3.6vw,3.2rem)]`}>{d.best!.name}</h2>
              <p className="kicker rise d2 mt-2 text-white/80">{d.best!.artists.join(", ")}</p>
              {d.best!.reason && <p className={`${SUB} rise d3 line-clamp-4 md:mx-0`}>{d.best!.reason}</p>}
            </div>
          </div>
        </Center>
      ),
    },
    d.discoveries.length >= 3 && {
      id: "entraram",
      backdrop: { mix: [0, 0, 0], wash: 1, energy: 0.75, seed: 46 },
      duration: 7500,
      content: () => (
        <Center>
          <div className="mx-auto mb-8 grid w-[min(440px,80vw)] grid-cols-4 gap-2.5">
            {d.discoveries
              .filter((t) => t.image)
              .slice(0, 8)
              .map((t, i) => (
                <img
                  key={t.trackId ?? t.name}
                  src={t.image!}
                  alt=""
                  className={`pop aspect-square w-full rounded-md object-cover shadow-[0_18px_40px_-12px_#000] ${i >= 4 ? "hidden sm:block" : ""}`}
                  style={{ "--i": i, "--step": "0.07s", transform: `rotate(${((i * 37) % 9) - 4}deg)` } as CSSProperties}
                />
              ))}
          </div>
          <p className={`${K} rise d2`}>Entraram pro seu gosto</p>
          <h2 className={`${H} rise d3 mt-2 !text-[clamp(1.6rem,3.2vw,2.8rem)]`}>
            {d.discoveries
              .slice(0, 3)
              .map((t) => t.artists[0])
              .join(", ")}
          </h2>
          {d.discoveries.length > 3 && <p className={`${SUB} rise d4`}>e mais {d.discoveries.length - 3} que você curtiu por aqui.</p>}
        </Center>
      ),
    },
    {
      id: "gosto",
      backdrop: { mix: [0.4, 0.8, 0], seed: 47, energy: 0.75 },
      duration: 10000,
      content: () => (
        <Center>
          <p className={`${K} rise`}>{deltas ? "Como seu gosto mudou" : `Seu gosto em ${name}`}</p>
          <h2 className={`${H} rise d1 mt-2 !text-[clamp(1.6rem,3.2vw,2.8rem)]`}>
            {biggest && Math.abs(biggest.delta) >= 3 ? `Você ficou ${biggest.delta > 0 ? biggest.right : biggest.left}` : deltas ? "Firme no seu estilo" : "A foto de agora"}
          </h2>
          <ol className="rise d2 mx-auto mt-8 max-w-lg space-y-4 text-left">
            {SCALARS.map((x) => {
              const now = Math.round(d.taste[x.key] * 100);
              const before = d.prevTaste ? Math.round(d.prevTaste[x.key] * 100) : null;
              const delta = before != null ? now - before : null;
              return (
                <li key={x.key}>
                  <div className="flex items-baseline justify-between text-sm">
                    <span className="kicker text-base">{x.label}</span>
                    <span className="font-semibold tabular-nums text-white/70">
                      {now}
                      {delta != null && delta !== 0 && <span className={delta > 0 ? "text-lilac" : "text-coral"}> {delta > 0 ? `+${delta}` : delta}</span>}
                    </span>
                  </div>
                  <div className="relative mt-1.5 h-2 rounded-full bg-white/10">
                    {before != null && <span className="absolute top-1/2 h-4 w-0.5 -translate-y-1/2 rounded bg-white/60" style={{ left: `${before}%` }} aria-hidden />}
                    <span className="grow-bar absolute inset-y-0 left-0 rounded-full bg-lilac" style={{ width: `${now}%` }} />
                  </div>
                  <div className="mt-1 flex justify-between text-[11px] text-white/40">
                    <span>{x.left}</span>
                    <span>{x.right}</span>
                  </div>
                </li>
              );
            })}
          </ol>
          <p className="rise d3 mt-5 text-xs text-white/50">{deltas ? "O tracinho é como você estava no mês anterior." : "No mês que vem dá pra comparar com este."}</p>
        </Center>
      ),
    },
    s.packs > 0 && {
      id: "pacotes",
      backdrop: { mix: [0.5, 0.1, 0.15], seed: 48, energy: 0.7 },
      duration: 7000,
      content: ({ active, stage }) => (
        <Center>
          <p className={`${K} rise`}>Pacotes do dia abertos</p>
          <p className={`${BIG} pop d1 mt-2`}>
            <CountUp to={s.packs} delay={stage + 450} instant={!active} />
          </p>
          <p className={`${SUB} rise after`}>
            {s.legendary > 0 ? `Com ${s.legendary} ${s.legendary === 1 ? "carta lendária" : "cartas lendárias"} na coleção.` : "Nenhuma lendária ainda. Quem sabe amanhã."}
            {s.swipes > 0 && ` E ${s.swipes} decisões no modo deslizar.`}
          </p>
        </Center>
      ),
    },
    {
      id: "fim",
      backdrop: { mix: [0.55, 0.65, 0], seed: 49, energy: 0.9 },
      duration: 0,
      cta: null,
      content: () => (
        <Center>
          <div className="pop d1 relative mx-auto w-full max-w-[560px] rounded-[26px] p-[1.5px]">
            <div className="holo absolute inset-0 rounded-[26px] opacity-90" aria-hidden />
            <div className="relative rounded-[25px] bg-[#141414] p-5 text-left md:p-7">
              <div className="flex items-center gap-3">
                <Mark size={30} />
                <span className="kicker text-[15px] capitalize">{monthYear(d.month)}</span>
                {d.partial && <span className="ml-auto text-xs font-bold uppercase tracking-[0.12em] text-white/45">até agora</span>}
              </div>
              <div className="mt-5 grid grid-cols-2 gap-5">
                <SummaryList title="Mais tocadas" items={d.topTracks.slice(0, 5).map((t) => t.name)} empty="—" />
                <SummaryList title="Achados" items={d.discoveries.slice(0, 5).map((t) => t.name)} empty="Ainda nenhum" />
              </div>
              <div className="mt-5 grid grid-cols-3 gap-3 border-t border-white/20 pt-4">
                <SummaryStat label="Curtidas" value={String(s.liked)} />
                <SummaryStat label="Acerto" value={s.hitRate != null ? `${Math.round(s.hitRate * 100)}%` : "—"} />
                <SummaryStat label="Pacotes" value={String(s.packs)} />
              </div>
            </div>
          </div>
          <div className="rise d2 mt-7 flex flex-wrap justify-center gap-3">
            <Link href="/descobrir" className="btn btn-primary !px-7 !py-4">
              Garimpar mais
            </Link>
            {older.map((o) => (
              <Link key={o} href={`/dna/mes?m=${o}`} className="btn btn-ghost !px-6 !py-4 capitalize">
                Ver {monthName(o)}
              </Link>
            ))}
            <button className="btn btn-ghost !px-6 !py-4" onClick={onExit}>
              Fechar
            </button>
          </div>
        </Center>
      ),
    },
  ];

  return (
    <>
      <HoloDefs />
      <Story slides={slides.filter((x): x is Slide => !!x)} onExit={onExit} exitLabel="Fechar retrospectiva" />
    </>
  );
}

function SummaryList({ title, items, empty }: { title: string; items: string[]; empty: string }) {
  return (
    <div className="min-w-0">
      <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-white/50">{title}</div>
      <ol className="mt-2 space-y-1.5">
        {items.length ? (
          items.map((it, i) => (
            <li key={`${it}-${i}`} className="flex gap-2 text-[15px] font-bold">
              <span className="w-3 shrink-0 text-right text-white/50">{i + 1}</span>
              <span className="truncate">{it}</span>
            </li>
          ))
        ) : (
          <li className="text-sm text-white/45">{empty}</li>
        )}
      </ol>
    </div>
  );
}

function SummaryStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-white/50">{label}</div>
      <div className="display-num mt-1 truncate text-lilac text-[clamp(1.4rem,3vw,2rem)]">{value}</div>
    </div>
  );
}
