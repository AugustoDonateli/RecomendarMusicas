"use client";

// "Sua retrospectiva": o DNA musical contado como story, com os dados reais da pessoa.

import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";
import { HoloDefs, HoloShape, TradingCard } from "@/components/fx/Objects";
import { Mark } from "@/components/Mark";
import { CountUp, RankList, Story, type Slide } from "@/components/story/Story";
import type { DnaData } from "./types";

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
const pct = (v: number) => `${Math.round(v)}%`;

export function DnaStory({ data, name, onExit }: { data: DnaData; name?: string | null; onExit: () => void }) {
  const { dna, dossier, clusters } = data;
  const first = name?.split(" ")[0];
  const topDecade = [...dna.decades].sort((a, b) => b.pct - a.pct)[0];
  const otherDecades = [...dna.decades].sort((a, b) => b.pct - a.pct).slice(1, 3);
  const examples = clusters.flatMap((c) => c.examples);
  const covers = [...new Set(examples.map((e) => e.image).filter((x): x is string => !!x))].slice(0, 8);
  const topArtist = dna.topArtists[0];
  const artistImg = topArtist ? examples.find((e) => e.artist === topArtist.label && e.image)?.image : null;
  const pattern = dossier?.patterns[0];
  const nichePct = dna.niche.avg != null ? Math.round(dna.niche.avg * 100) : null;

  const slides: (Slide | false | undefined | null)[] = [
    {
      id: "oi",
      backdrop: { mix: [0, 1, 0], energy: 0.85 },
      duration: 5000,
      content: () => (
        <Center>
          <p className={`${K} rise`}>Sua retrospectiva</p>
          <h2 className={`${H} rise d1 mt-3 !text-[clamp(2.4rem,6vw,5.4rem)]`}>{first ? `Bora se conhecer, ${first}?` : "Bora se conhecer?"}</h2>
          <p className={`${SUB} rise d2`}>Tudo o que o site aprendeu sobre o seu gosto, em poucas telas.</p>
        </Center>
      ),
    },
    {
      id: "leitura",
      backdrop: { mix: [0.9, 0, 0], seed: 2, energy: 0.7 },
      duration: 9000,
      content: ({ active, stage }) => (
        <Center>
          <p className={`${K} rise`}>A gente leu</p>
          <p className={`${BIG} pop d1 mt-2`}>
            <CountUp to={dna.tracks} delay={stage + 450} instant={!active} />
          </p>
          <p className={`${H} rise after mt-2 !text-[clamp(1.6rem,3vw,2.6rem)]`}>músicas suas</p>
          <p className={`${SUB} rise after d1`}>
            {dna.enriched.toLocaleString("pt-BR")} com análise completa. O modelo já aprendeu com {data.modelUpdates.toLocaleString("pt-BR")} {data.modelUpdates === 1 ? "sinal seu" : "sinais seus"}.
          </p>
        </Center>
      ),
    },
    dna.topTags.length > 0 && {
      id: "generos",
      backdrop: { mix: [0.85, 0, 0], seed: 3, energy: 0.65 },
      duration: 8000,
      content: () => (
        <Center>
          <p className={`${K} rise mb-6`}>Seus gêneros principais</p>
          <RankList items={dna.topTags.slice(0, 5).map((t) => ({ title: t.label, sub: `${pct(t.pct)} das suas músicas` }))} />
        </Center>
      ),
    },
    topArtist && {
      id: "artistas",
      backdrop: { mix: [0, 0, 0], wash: 1, energy: 0.8, seed: 4 },
      duration: 8000,
      content: () => (
        <Center wide>
          <div className="flex flex-col items-center gap-7 md:flex-row md:gap-16">
            <div className="pop mx-auto w-[min(290px,46vw,27vh)] shrink-0 md:mx-0 md:w-[min(320px,42vh)]">
              <div className="tilt">
                <TradingCard
                  rank="#1"
                  title={topArtist.label}
                  art={
                    artistImg ? (
                      <img src={artistImg} alt="" className="h-full w-full rounded-full object-cover" />
                    ) : (
                      <HoloShape kind="note" className="block" style={{ width: "62%", height: "auto", aspectRatio: "1" }} />
                    )
                  }
                  stats={[
                    { label: "Peso no seu gosto", value: pct(topArtist.pct) },
                    { label: "Ranking", value: "#1" },
                  ]}
                  edge="Seu artista central"
                />
              </div>
            </div>
            <div className="w-full max-w-md text-center md:text-left">
              <p className="kicker rise text-white/80">Seu artista central</p>
              <h2 className={`${H} rise d1 mt-2`}>{topArtist.label}</h2>
              {dna.topArtists.length > 1 && (
                <ol className="rise d2 mt-6 text-left">
                  {dna.topArtists.slice(1, 5).map((a, i) => (
                    <li key={a.label} className={`flex items-center gap-4 border-t border-white/70 py-2.5 ${i === Math.min(3, dna.topArtists.length - 2) ? "border-b" : ""}`}>
                      <span className="w-5 text-right font-bold text-white/80">{i + 2}</span>
                      <span className="kicker flex-1 truncate text-lg">{a.label}</span>
                      <span className="text-sm font-semibold text-white/60">{pct(a.pct)}</span>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </div>
        </Center>
      ),
    },
    topDecade && {
      id: "decada",
      backdrop: { mix: [0, 1, 0], energy: 0.7 },
      content: () => (
        <Center>
          <p className={`${K} rise`}>Sua época favorita</p>
          <p className={`${BIG} pop d1 mt-2 !text-[clamp(5rem,15vw,12rem)]`}>{topDecade.label.replace(/s$/, "")}</p>
          <p className={`${H} rise d2 mt-2 !text-[clamp(1.5rem,2.8vw,2.4rem)]`}>{pct(topDecade.pct)} das suas músicas são dessa década</p>
          {otherDecades.length > 0 && <p className={`${SUB} rise d3`}>Depois vêm {otherDecades.map((d) => `os anos ${d.label.replace(/s$/, "")} (${pct(d.pct)})`).join(" e ")}.</p>}
        </Center>
      ),
    },
    nichePct != null && {
      id: "nicho",
      backdrop: { mix: [0.9, 0, 0], seed: 5, energy: 0.75 },
      duration: 9000,
      content: ({ active, stage }) => (
        <Center>
          <p className={`${K} rise`}>No espectro nicho ↔ popular</p>
          <p className={`${BIG} pop d1 mt-2`}>
            <CountUp to={nichePct} suffix="%" delay={stage + 450} instant={!active} />
          </p>
          <p className={`${H} rise after mt-2 !text-[clamp(1.6rem,3vw,2.6rem)]`}>nichado</p>
          <p className={`${SUB} rise after d1`}>
            {nichePct > 66
              ? "Você garimpa longe do mainstream. Lado B é com você."
              : nichePct > 33
                ? "Você transita bem entre o hit do momento e o lado B."
                : "Você curte o que o mundo está ouvindo, e tudo bem."}
          </p>
        </Center>
      ),
    },
    clusters.length > 0 && {
      id: "lados",
      backdrop: { mix: [0, 0, 0], wash: 1, energy: 0.75, seed: 6 },
      duration: 7500,
      content: () => (
        <Center>
          {covers.length > 0 && (
            <div className="mx-auto mb-8 grid w-[min(440px,80vw)] grid-cols-4 gap-2.5">
              {covers.slice(0, 8).map((src, i) => (
                <img
                  key={src}
                  src={src}
                  alt=""
                  className={`pop aspect-square w-full rounded-md object-cover shadow-[0_18px_40px_-12px_#000] ${i >= 4 ? "hidden sm:block" : ""}`}
                  style={{ "--i": i, "--step": "0.07s", transform: `rotate(${((i * 37) % 9) - 4}deg)` } as CSSProperties}
                />
              ))}
            </div>
          )}
          <p className={`${K} rise d2`}>Você não tem um gosto só</p>
          <h2 className={`${H} rise d3 mt-2`}>
            Você tem {clusters.length} {clusters.length === 1 ? "lado musical" : "lados musicais"}
          </h2>
          <p className={`${SUB} rise d4`}>{clusters.map((c) => c.name).join(" · ")}</p>
        </Center>
      ),
    },
    (dna.uses?.length ?? 0) > 0 && {
      id: "motivos",
      backdrop: { mix: [0.8, 0, 0], seed: 7, energy: 0.6 },
      duration: 7500,
      content: () => (
        <Center>
          <p className={`${K} rise mb-6`}>Seus motivos pra dar play</p>
          <RankList items={dna.uses!.slice(0, 5).map((u) => ({ title: u.label, sub: `${pct(u.pct)} das músicas analisadas` }))} />
        </Center>
      ),
    },
    dna.audio.energy != null && {
      id: "som",
      backdrop: { mix: [0.4, 0.8, 0], seed: 8, energy: 0.75 },
      duration: 8000,
      content: ({ active, stage }) => (
        <Center wide>
          <p className={`${K} rise`}>O seu som, em números</p>
          <div className="mt-8 mx-auto grid max-w-4xl grid-cols-1 gap-8 sm:grid-cols-3 sm:gap-10">
            {[
              { v: Math.round((dna.audio.energy ?? 0) * 100), suffix: "%", l: "de energia" },
              { v: Math.round((dna.audio.valence ?? 0) * 100), suffix: "%", l: "de positividade" },
              ...(dna.bpmMedian ? [{ v: Math.round(dna.bpmMedian), suffix: "", l: "BPM mediano" }] : [{ v: Math.round((dna.audio.danceability ?? 0) * 100), suffix: "%", l: "dançante" }]),
            ].map((x, i) => (
              <div key={x.l} className={`pop d${i + 1}`}>
                <CountUp to={x.v} suffix={x.suffix} delay={stage + 450 + i * 300} instant={!active} className="display-num block text-lilac text-[clamp(3.4rem,7vw,5.6rem)]" />
                <span className="kicker mt-1 block text-lilac text-lg">{x.l}</span>
              </div>
            ))}
          </div>
        </Center>
      ),
    },
    dossier && {
      id: "dossie",
      backdrop: { mix: [0, 0, 1], energy: 0.8 },
      duration: 10000,
      content: () => (
        <Center>
          <div className="mx-auto max-w-[min(26rem,66vw)]">
            <p className="kicker rise text-white/80">O que a IA percebeu</p>
            <blockquote className="display rise d1 mt-4 line-clamp-[8] text-lilac text-[clamp(1.05rem,1.9vw,1.6rem)] !leading-[1.2]">“{dossier.summary}”</blockquote>
          </div>
        </Center>
      ),
    },
    pattern && {
      id: "padrao",
      backdrop: { mix: [0, 0, 0], wash: 1, energy: 0.85, seed: 9 },
      duration: 8500,
      content: () => (
        <Center wide>
          <div className="flex flex-col items-center gap-7 md:flex-row md:gap-16">
            <div className="pop mx-auto w-[min(290px,46vw,27vh)] shrink-0 md:mx-0 md:w-[min(320px,42vh)]">
              <div className="tilt">
                <TradingCard
                  rank="#1"
                  title={pct(pattern.coverage_pct)}
                  art={<HoloShape kind="spark" className="block" style={{ width: "62%", height: "auto", aspectRatio: "1" }} />}
                  stats={[
                    { label: "Confiança", value: pct(pattern.confidence * 100) },
                    { label: "Padrão", value: "#1" },
                  ]}
                  edge="Seu padrão mais forte"
                  footer="das suas músicas seguem esse padrão"
                />
              </div>
            </div>
            <div className="w-full max-w-md text-center md:text-left">
              <p className="kicker rise text-white/80">Seu padrão mais forte</p>
              <h2 className={`${H} rise d1 mt-2 !text-[clamp(1.7rem,3.2vw,2.8rem)]`}>{pattern.title}</h2>
              <p className={`${SUB} rise d2 line-clamp-5 md:mx-0`}>{pattern.evidence}</p>
            </div>
          </div>
        </Center>
      ),
    },
    {
      id: "resumo",
      backdrop: { mix: [0.55, 0.65, 0], seed: 10, energy: 0.9 },
      duration: 0,
      cta: null,
      content: () => (
        <Center>
          <div className="pop d1 relative mx-auto w-full max-w-[560px] rounded-[26px] p-[1.5px]">
            <div className="holo absolute inset-0 rounded-[26px] opacity-90" aria-hidden />
            <div className="relative rounded-[25px] bg-[#141414] p-5 text-left md:p-7">
              <div className="flex items-center gap-3">
                <Mark size={30} />
                <span className="kicker text-[15px]">Seu DNA musical</span>
              </div>
              <div className="mt-5 grid grid-cols-2 gap-5">
                <SummaryList title="Artistas" items={dna.topArtists.slice(0, 5).map((a) => a.label)} />
                <SummaryList title="Gêneros" items={dna.topTags.slice(0, 5).map((t) => t.label)} />
              </div>
              <div className="mt-5 grid grid-cols-4 gap-3 border-t border-white/20 pt-4">
                <SummaryStat label="Músicas" value={dna.tracks.toLocaleString("pt-BR")} />
                <SummaryStat label="Década" value={topDecade ? topDecade.label.replace(/s$/, "") : "—"} />
                <SummaryStat label="Nicho" value={nichePct != null ? `${nichePct}%` : "—"} />
                <SummaryStat label="Lados" value={String(clusters.length)} />
              </div>
            </div>
          </div>
          <div className="rise d2 mt-7 flex flex-wrap justify-center gap-3">
            <Link href="/descobrir" className="btn btn-primary !px-7 !py-4">
              Ver recomendações
            </Link>
            <button className="btn btn-ghost !px-7 !py-4" onClick={onExit}>
              Ver o painel completo
            </button>
          </div>
        </Center>
      ),
    },
  ];

  return (
    <>
      <HoloDefs />
      <Story slides={slides.filter((s): s is Slide => !!s)} onExit={onExit} exitLabel="Fechar retrospectiva" />
    </>
  );
}

function SummaryList({ title, items }: { title: string; items: string[] }) {
  return (
    <div className="min-w-0">
      <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-white/50">{title}</div>
      <ol className="mt-2 space-y-1.5">
        {items.map((it, i) => (
          <li key={it} className="flex gap-2 text-[15px] font-bold">
            <span className="w-3 shrink-0 text-right text-white/50">{i + 1}</span>
            <span className="truncate">{it}</span>
          </li>
        ))}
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
