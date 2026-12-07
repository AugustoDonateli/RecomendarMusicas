"use client";

// A página inicial é uma story em tela cheia: uma ideia por tela, fundo vivo, números grandes.

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { CardPack, HoloDefs, HoloShape, TradingCard } from "@/components/fx/Objects";
import { LoginError } from "@/components/LoginError";
import { SetupChecklist } from "@/components/SetupChecklist";
import { CountUp, RankList, Story, type Slide } from "@/components/story/Story";

/** Conteúdo centralizado entre a barra de cima e o rodapé. */
function Center({ children, wide = false }: { children: ReactNode; wide?: boolean }) {
  return (
    <div className="flex h-full w-full flex-col items-center justify-center px-6 pb-36 pt-24 text-center md:pt-28">
      <div className={`w-full ${wide ? "max-w-5xl" : "max-w-[760px]"}`}>{children}</div>
    </div>
  );
}

const H = "display text-lilac text-[clamp(2.1rem,4.6vw,4.1rem)]";
const SUB = "kicker mx-auto mt-5 max-w-[34rem] text-[clamp(1rem,1.45vw,1.2rem)] leading-snug text-white/90";
const NOTE = "mt-4 text-xs font-semibold text-white/45";

function SpotifyCta({ big = false }: { big?: boolean }) {
  return (
    <a href="/api/auth/login" className={`btn btn-primary ${big ? "!px-9 !py-5 !text-lg" : ""}`}>
      Entrar com Spotify
      <svg width={big ? 20 : 16} height={big ? 20 : 16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M5 12h14M13 6l6 6-6 6" />
      </svg>
    </a>
  );
}

export function Landing() {
  const [me, setMe] = useState<{ name: string } | null>(null);
  useEffect(() => {
    fetch("/api/session", { cache: "no-store" })
      .then((r) => r.json())
      .then((s: { signedIn?: boolean }) => (s.signedIn ? fetch("/api/me", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)) : null))
      .then((d) => d?.user && setMe({ name: d.user.name }))
      .catch(() => {});
  }, []);

  const cta = me ? (
    <Link href="/descobrir" className="btn btn-primary">
      Abrir minhas recomendações
    </Link>
  ) : (
    <SpotifyCta />
  );

  const slides: Slide[] = [
    {
      id: "intro",
      backdrop: { mix: [0, 1, 0], energy: 0.85 },
      duration: 5200,
      content: () => (
        <Center wide>
          <h2>
            <span className={`${H} rise block whitespace-nowrap !text-[clamp(2.3rem,9.4vw,6.6rem)]`}>{me ? `Oi, ${me.name.split(" ")[0]}.` : "Prepare-se."}</span>
            <span className={`${SUB} rise d2 block`}>Recomendações que entendem exatamente o que você curte.</span>
          </h2>
          <p className="fade-in d5 mt-14 inline-flex flex-col items-center gap-2 text-sm font-semibold text-white/80">
            Toque, role ou deslize pra continuar
            <svg className="bob" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M6 15l6-6 6 6" />
            </svg>
          </p>
        </Center>
      ),
    },
    {
      id: "numeros",
      backdrop: { mix: [0.9, 0, 0], seed: 2, energy: 0.7 },
      content: ({ active }) => (
        <Center>
          <p className="kicker rise text-lilac text-[clamp(1.1rem,1.8vw,1.5rem)]">Pra cada música,</p>
          <p className="display-num pop d1 mt-2 text-lilac text-[clamp(7rem,19vw,15rem)]">
            <CountUp to={150} suffix="+" instant={!active} />
          </p>
          <p className={`${H} rise d3 mt-3 !text-[clamp(1.6rem,3vw,2.6rem)]`}>características medidas</p>
          <p className={`${SUB} rise d4`}>Energia, época, BPM, quão nichada ela é, tipo de vocal, humor, cena… e até se viralizou no TikTok em 2020.</p>
        </Center>
      ),
    },
    {
      id: "generico",
      backdrop: { mix: [0.95, 0, 0], seed: 3, energy: 0.75 },
      content: () => (
        <>
          <HoloShape kind="heart" size={170} className="floaty absolute left-[7%] top-[16%] hidden md:block" style={{ ["--r" as string]: "-14deg" }} />
          <HoloShape kind="note" size={150} className="floaty absolute right-[9%] top-[20%] hidden md:block" style={{ ["--r" as string]: "10deg", animationDelay: "-2s" }} />
          <HoloShape kind="spark" size={90} className="floaty absolute bottom-[24%] left-[16%] hidden md:block" style={{ animationDelay: "-4s" }} />
          <HoloShape kind="vinyl" size={190} spin className="floaty absolute bottom-[18%] right-[8%] hidden md:block" style={{ animationDelay: "-1s" }} />
          <HoloShape kind="note" size={84} className="floaty absolute right-[7%] top-[13%] block md:hidden" style={{ ["--r" as string]: "12deg" }} />
          <HoloShape kind="heart" size={92} className="floaty absolute bottom-[20%] left-[7%] block md:hidden" style={{ ["--r" as string]: "-12deg" }} />
          <Center>
            <h2 className={`${H} rise !text-coral`}>Chega de recomendação genérica.</h2>
            <p className={`${SUB} rise d2`}>Aqui não tem algoritmo feito pra milhões. Tem um modelo só seu, que aprende com cada play, cada pulo e cada música que você salva.</p>
          </Center>
        </>
      ),
    },
    {
      id: "jeitos",
      backdrop: { mix: [0.85, 0, 0], seed: 4, energy: 0.6 },
      duration: 8500,
      content: () => (
        <Center>
          <p className="kicker rise mb-6 text-lilac text-[clamp(1.1rem,1.8vw,1.5rem)]">Seus jeitos de descobrir</p>
          <RankList
            items={[
              { title: "Pelo meu estilo", sub: "Uma lista pra cada lado do seu gosto" },
              { title: "Tipo essa", sub: "Escolha uma música e ele acha as parecidas" },
              { title: "Completar playlist", sub: "Entende o clima e continua no mesmo fio" },
              { title: "Aleatório controlado", sub: "Você decide a distância do seu gosto" },
              { title: "Surpreenda-me", sub: "Só as apostas que ele quer testar com você" },
            ]}
          />
        </Center>
      ),
    },
    {
      id: "pacote",
      backdrop: { mix: [0, 0, 0], wash: 1, energy: 0.7 },
      duration: 5200,
      content: () => (
        <Center>
          <div className="pop mx-auto w-[min(300px,62vw,38vh)]">
            <div className="tilt">
              <CardPack lines={["Seus", "padrões", "de gosto"]} edge="RecomendarMúsicas" foot={["Pacote de cartas", "#1–5"]} />
            </div>
          </div>
          <p className="kicker rise d3 mt-10 text-[clamp(1rem,1.4vw,1.15rem)] text-white">Ele lê suas playlists inteiras</p>
          <p className="rise d4 mt-1 text-sm font-semibold text-white/65">Toque pra abrir</p>
        </Center>
      ),
    },
    {
      id: "carta",
      backdrop: { mix: [0, 0, 0], wash: 1, energy: 0.85, seed: 5 },
      duration: 8000,
      content: () => (
        <Center wide>
          <div className="flex flex-col items-center gap-6 md:flex-row md:gap-16">
            <div className="pop mx-auto w-[min(300px,46vw,27vh)] shrink-0 md:mx-0 md:w-[min(330px,44vh)]">
              <div className="tilt">
                <TradingCard
                  rank="#1"
                  title="Pra jogar"
                  art={<HoloShape kind="pad" className="block" style={{ width: "70%", height: "auto", aspectRatio: "1" }} />}
                  stats={[
                    { label: "Na playlist", value: "100%" },
                    { label: "Ao acaso", value: "52%" },
                  ]}
                  edge="O padrão que encontrei"
                  footer="Energia alta · instrumental · trilhas de games"
                />
              </div>
            </div>
            <div className="text-center md:text-left">
              <p className="kicker rise text-white/80 text-[clamp(.95rem,1.3vw,1.1rem)]">O padrão que encontrei</p>
              <h2 className={`${H} rise d1 mt-2`}>Ele acha o fio condutor.</h2>
              <p className={`${SUB} rise d3 md:mx-0`}>Jogo, treino, estudo, chorar no ônibus: ele percebe o que liga as músicas e garimpa outras com o mesmo padrão.</p>
              <p className={`${NOTE} rise d4`}>Exemplo ilustrativo.</p>
            </div>
          </div>
        </Center>
      ),
    },
    {
      id: "chance",
      backdrop: { mix: [0, 1, 0], energy: 0.7 },
      content: ({ active }) => (
        <Center>
          <p className="kicker rise text-lilac text-[clamp(1.1rem,1.8vw,1.5rem)]">Antes mesmo do play</p>
          <p className="display-num pop d1 mt-2 text-lilac text-[clamp(7rem,19vw,15rem)]">
            <CountUp to={87} suffix="%" instant={!active} />
          </p>
          <p className={`${H} rise d3 mt-3 !text-[clamp(1.6rem,3vw,2.6rem)]`}>de chance de você curtir</p>
          <p className={`${SUB} rise d4`}>Cada sugestão vem com a chance prevista e o porquê. E a precisão é medida semana a semana, não prometida.</p>
          <p className={`${NOTE} rise d5`}>Número de exemplo.</p>
        </Center>
      ),
    },
    {
      id: "portal",
      backdrop: { mix: [0, 0, 1], energy: 0.85 },
      content: () => (
        <Center>
          <div className="mx-auto max-w-[min(20rem,62vw)]">
            <h2 className={`${H} rise !text-[clamp(1.8rem,3.3vw,2.9rem)]`}>Seu bilhete pra fora da bolha.</h2>
            <p className={`${SUB} rise d2 !text-[clamp(.95rem,1.25vw,1.05rem)]`}>Música nova de verdade. Nada do que você já ouviu.</p>
          </div>
        </Center>
      ),
    },
    {
      id: "aprende",
      backdrop: { mix: [0, 0, 0], warp: 1, wash: 0.45, energy: 0.8, speed: 1.3 },
      content: () => (
        <Center>
          <h2 className={`${H} rise`}>Ah, e mais uma coisa.</h2>
          <p className={`${SUB} rise d2`}>Ele continua aprendendo quando você ouve no próprio app do Spotify. Sem você precisar avaliar nada.</p>
        </Center>
      ),
    },
    {
      id: "pronto",
      backdrop: { mix: [0.55, 0.7, 0], seed: 6, energy: 0.95 },
      duration: 0,
      cta: null,
      content: () => (
        <Center>
          <HoloShape kind="vinyl" size={132} spin className="pop mx-auto mb-6 block" />
          <h2 className={`${H} rise !text-[clamp(3rem,7.5vw,6.4rem)]`}>{me ? "Bora?" : "Pronto?"}</h2>
          <p className={`${SUB} rise d2`}>{me ? "Sua próxima lista está a um clique." : "Conecte seu Spotify. Ele leva uns minutos pra ler seu gosto e já começa a acertar."}</p>
          <div className="rise d3 mt-9 flex justify-center">
            {me ? (
              <Link href="/descobrir" className="btn btn-primary !px-9 !py-5 !text-lg">
                Abrir minhas recomendações
              </Link>
            ) : (
              <SpotifyCta big />
            )}
          </div>
          <p className="rise d4 mt-4 text-xs font-semibold text-white/55">Só leitura do seu histórico. Playlists são criadas quando você pede.</p>
          <SetupChecklist className="rise d5 mx-auto mt-8 max-w-xl" />
        </Center>
      ),
    },
  ];

  return (
    <>
      <HoloDefs />
      <h1 className="sr-only">RecomendarMúsicas</h1>
      <Story slides={slides} cta={cta} />
      <LoginError />
    </>
  );
}
