"use client";

// A sala de espera (/importar). Só MOSTRA o que o motor de progresso está fazendo: recarregar a
// página, sair e voltar ou abrir em outra aba retoma do ponto em que está. E a espera vale a pena:
// dá pra afinar o gosto com músicas da própria biblioteca e ver o que o site já descobriu.

import Link from "next/link";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { getJson, sendJson } from "@/components/client";
import { useBackdrop } from "@/components/fx/Backdrop";
import { usePreview } from "@/components/preview";
import { enableNotify, reimport } from "@/components/progress/Engine";
import { Ring } from "@/components/progress/ProgressUi";
import { fmtEta, useProgress, type State } from "@/components/progress/store";
import { CountUp, RankList } from "@/components/story/Story";

const KIND_PT: Record<string, string> = {
  lastfm_track: "Tags e popularidade da comunidade",
  lastfm_artist: "Perfil dos artistas",
  audio: "Áudio: energia, clima, dançabilidade",
  deezer: "BPM e data de lançamento",
  musicbrainz: "Ano do primeiro lançamento",
  sound: "Ouvido: timbre, ritmo e tonalidade",
  ai: "Descrição pela IA (vocal, produção, contexto)",
};

const noop = () => () => {};

type View = "loading" | "importing" | "importError" | "analyzing" | "modeling" | "ready" | "settled";

function viewOf(s: State, justFinished: boolean): View {
  if (s.phase === "unknown" || s.phase === "signedOut") return "loading";
  if (s.importJob?.status === "running" && !s.modelReady) return "importing";
  if (s.phase === "importing") return s.importError ? "importError" : "importing";
  if (s.phase === "analyzing") return "analyzing";
  if (s.phase === "modeling") return "modeling";
  return justFinished || s.rec?.status === "running" ? "ready" : "settled";
}

export function WaitingRoom() {
  const s = useProgress((x) => x);
  // Viu a análise andando nesta visita? Então o fim vira celebração (e não o resumo de quem volta).
  const [sawWork, setSawWork] = useState(false);
  const working = s.phase === "importing" || s.phase === "analyzing" || s.phase === "modeling";
  if (working && !sawWork) setSawWork(true);
  const view = viewOf(s, sawWork);

  useBackdrop(
    view === "importing" || view === "analyzing"
      ? { mix: [0, 1, 0], energy: 0.75 }
      : view === "modeling"
        ? { mix: [0, 0, 0], warp: 1, wash: 0.4, energy: 0.8, speed: 1.4 }
        : view === "ready"
          ? { mix: [0.6, 0.5, 0], seed: 9, energy: 0.85 }
          : view === "importError"
            ? { mix: [0.5, 0, 0], seed: 10, energy: 0.35 }
            : { mix: [0.7, 0, 0], seed: 11, energy: 0.55 },
  );

  const step = view === "importing" || view === "importError" ? 0 : view === "analyzing" ? 1 : view === "modeling" ? 2 : 3;
  const found = Number(s.importJob?.progress.found ?? s.importJob?.result?.tracks ?? s.me?.tracks ?? 0);
  const a = s.analysis;

  const title: Record<View, string> = {
    loading: "Um instante…",
    importing: "Lendo sua biblioteca",
    importError: "A leitura parou no meio",
    analyzing: "Conhecendo cada música",
    modeling: "Montando o seu modelo",
    ready: "Pronto para garimpar.",
    settled: "Tudo em dia.",
  };
  const kicker: Record<View, string> = {
    loading: "",
    importing: "Passo 1 de 3",
    importError: "Passo 1 de 3",
    analyzing: "Passo 2 de 3",
    modeling: "Passo 3 de 3",
    ready: "Tudo certo",
    settled: "Sua biblioteca",
  };

  return (
    <div className="mx-auto w-full max-w-5xl px-5 pb-28 pt-8 md:px-6 md:pt-14">
      <header className="mx-auto max-w-3xl text-center">
        <p className="kicker rise text-white/70">{kicker[view]}</p>
        <h1 className="display rise d1 mt-2 text-lilac text-[clamp(2.3rem,5.6vw,4.4rem)]">{title[view]}</h1>
        <p className="lede rise d2 mx-auto mt-4 max-w-xl text-[1.05rem]">
          {view === "importing" && "Suas mais ouvidas, curtidas e playlists, direto do Spotify. Leva poucos segundos."}
          {view === "importError" && (s.importError ?? "Algo deu errado.")}
          {view === "analyzing" && "Tags, áudio, época e popularidade de cada música. Pode explorar o site à vontade: a análise continua sozinha e a gente avisa quando terminar."}
          {view === "modeling" && "Juntando tudo num modelo só seu e encontrando os seus diferentes lados musicais…"}
          {view === "ready" &&
            (s.rec?.status === "running" ? "Seu modelo está pronto e a sua primeira lista já está sendo garimpada." : "Seu modelo está pronto. A análise fina continua sozinha enquanto você usa o site.")}
          {view === "settled" && s.me && `${s.me.tracks.toLocaleString("pt-BR")} músicas e ${s.me.playlists} playlists lidas${s.me.importedAt ? `, a última vez em ${new Date(s.me.importedAt).toLocaleDateString("pt-BR")}` : ""}.`}
        </p>
      </header>

      {view !== "loading" && view !== "settled" && <Stepper step={step} found={found} playlists={Number(s.importJob?.result?.playlists ?? s.me?.playlists ?? 0)} analysis={a} clusters={s.clusters.length} />}

      {/* Barra e mensagem da etapa atual */}
      {view === "importing" && (
        <Current pct={s.importJob?.progress.pct ?? 2} message={s.importJob?.progress.message ?? "Começando…"} offline={s.offline}>
          <span className="tabular-nums">
            <CountUp to={found} className="font-bold text-white" /> músicas encontradas
          </span>
        </Current>
      )}
      {view === "analyzing" && (
        <Current pct={a?.readyPct ?? null} message={a ? (a.eta ? `Falta ~${fmtEta(a.eta)} para liberar as recomendações` : "Medindo o ritmo da análise…") : "Começando a análise…"} offline={s.offline}>
          {a && <span className="tabular-nums">{a.readyPct}% do essencial</span>}
        </Current>
      )}
      {view === "modeling" && <Current pct={null} message="Quase lá: encontrando seus lados musicais" offline={s.offline} />}

      {view === "importError" && (
        <div className="rise mx-auto mt-10 flex justify-center">
          <button className="btn btn-primary" onClick={() => reimport()}>
            Tentar de novo
          </button>
        </div>
      )}

      {(view === "importing" || view === "analyzing" || view === "modeling") && <NotifyRow />}

      {view === "ready" && <ReadyBlock clusters={s.clusters} rec={s.rec} />}
      {view === "settled" && <SettledBlock analysis={a} importing={s.importJob?.status === "running"} />}

      {/* Enquanto isso */}
      {view !== "loading" && view !== "importError" && (
        <section className="mt-16 grid gap-6 md:grid-cols-2" aria-label="Enquanto isso">
          {view === "importing" ? (
            <div className="panel grid min-h-[22rem] place-items-center p-6 text-center text-white/60">
              <div>
                <p className="kicker text-lilac text-lg">Isso ainda é você?</p>
                <p className="mx-auto mt-3 max-w-xs text-sm">Assim que a leitura terminar, você pode separar aqui o que ainda ama do que já enjoou.</p>
              </div>
            </div>
          ) : (
            <TasteCheck />
          )}
          <LiveInsights active={view !== "importing"} working={working} />
        </section>
      )}

      {a && view !== "importing" && view !== "loading" && <AnalysisDetails analysis={a} />}

      {(view === "ready" || view === "settled") && (
        <p className="mt-12 text-center text-sm text-white/55">
          Tem o arquivo do histórico completo do Spotify?{" "}
          <Link href="/configuracoes#historico" className="font-semibold text-lilac underline-offset-4 hover:underline">
            Mande aqui
          </Link>{" "}
          e o modelo aprende com anos de música, não só com as últimas.
        </p>
      )}
    </div>
  );
}

function Stepper({ step, found, playlists, analysis, clusters }: { step: number; found: number; playlists: number; analysis: State["analysis"]; clusters: number }) {
  const steps = [
    { title: "Ler sua biblioteca", sub: step > 0 ? `${found.toLocaleString("pt-BR")} músicas · ${playlists} playlists` : "mais ouvidas, curtidas, playlists" },
    { title: "Analisar cada música", sub: step > 1 ? "essencial pronto" : step === 1 && analysis ? `${analysis.readyPct}%${analysis.eta ? ` · ~${fmtEta(analysis.eta)}` : ""}` : "tags, áudio, época" },
    { title: "Montar seu modelo", sub: step > 2 ? (clusters ? `${clusters} ${clusters === 1 ? "lado" : "lados"} no seu gosto` : "pronto") : "seus lados musicais" },
  ];
  return (
    <ol className="rise d3 mx-auto mt-10 grid max-w-3xl grid-cols-3 gap-2 md:gap-4" aria-label="Etapas">
      {steps.map((st, i) => {
        const state = i < step ? "done" : i === step ? "now" : "next";
        return (
          <li key={st.title} aria-current={state === "now" ? "step" : undefined} className={`min-w-0 rounded-2xl border p-3 text-center transition-colors md:p-4 md:text-left ${state === "now" ? "border-lilac/50 bg-lilac/10" : "border-white/10 bg-white/[0.03]"}`}>
            <div className="flex flex-col items-center gap-1.5 md:flex-row md:gap-2">
              <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-full text-xs font-bold ${state === "done" ? "bg-lilac text-[#15142e]" : state === "now" ? "text-lilac" : "bg-white/10 text-white/50"}`}>
                {state === "done" ? "✓" : state === "now" ? <Ring pct={null} size={22} /> : i + 1}
              </span>
              <span className={`text-[0.8rem] font-bold leading-tight md:text-sm ${state === "next" ? "text-white/50" : ""}`}>{st.title}</span>
            </div>
            {/* No celular o detalhe da etapa atual já aparece embaixo da barra. */}
            <p className="mt-1.5 hidden truncate pl-8 text-xs text-white/55 md:block">{st.sub}</p>
          </li>
        );
      })}
    </ol>
  );
}

function Current({ pct, message, offline, children }: { pct: number | null; message: string; offline: boolean; children?: React.ReactNode }) {
  return (
    <div className="rise mx-auto mt-8 max-w-3xl">
      <div className="h-[5px] overflow-hidden rounded-full bg-white/12" role="progressbar" aria-valuenow={pct ?? undefined} aria-valuemin={0} aria-valuemax={100} aria-label={message}>
        {pct === null ? <div className="h-full w-1/3 animate-[indet_1.4s_ease-in-out_infinite] rounded-full bg-lilac" /> : <div className="h-full rounded-full bg-lilac transition-[width] duration-700" style={{ width: `${Math.max(3, pct)}%` }} />}
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm text-white/65" aria-live="polite">
        <span className="truncate">{offline ? "Sem conexão agora: tentando de novo (nada se perde)…" : message}</span>
        {children}
      </div>
    </div>
  );
}

function NotifyRow() {
  const notify = useProgress((s) => s.notify);
  // Só no navegador (no servidor não existe Notification): sem descompasso na hidratação.
  const supported = useSyncExternalStore(
    noop,
    () => typeof Notification !== "undefined" && Notification.permission !== "denied",
    () => false,
  );
  return (
    <div className="rise mx-auto mt-6 flex max-w-3xl flex-wrap items-center justify-center gap-3 text-sm">
      {supported && !notify && (
        <button className="btn btn-ghost !px-4 !py-2.5 !text-sm" onClick={() => enableNotify()}>
          Me avise quando ficar pronto
        </button>
      )}
      {notify && <span className="text-white/60">✓ Vamos te avisar, mesmo com a aba no fundo.</span>}
      <Link href="/dna" className="btn btn-ghost !px-4 !py-2.5 !text-sm">
        Explorar enquanto isso
      </Link>
    </div>
  );
}

function ReadyBlock({ clusters, rec }: { clusters: State["clusters"]; rec: State["rec"] }) {
  const running = rec?.status === "running";
  return (
    <div className="mx-auto mt-10 w-full max-w-xl">
      <div className="rise d2 flex flex-wrap justify-center gap-3">
        <Link href="/descobrir" className="btn btn-primary !px-8 !py-4 !text-base">
          {running ? (
            <>
              <Ring pct={rec?.progress.pct ?? null} size={20} className="text-black" /> Ver minha primeira lista
            </>
          ) : (
            "Ver recomendações"
          )}
        </Link>
        <Link href="/dna" className="btn btn-ghost !px-7 !py-4 !text-base">
          Ver meu DNA musical
        </Link>
      </div>
      {running && <p className="mt-3 text-center text-sm text-white/55">{rec?.progress.message}</p>}
      {clusters.length > 0 && (
        <div className="rise d3 mt-12 text-left">
          <h2 className="kicker mb-4 text-center text-lilac text-lg">
            Encontramos {clusters.length} {clusters.length === 1 ? "lado" : "lados"} no seu gosto
          </h2>
          <RankList items={clusters.map((c) => ({ title: c.name, sub: `${c.size} músicas`, href: `/descobrir?lado=${c.id}` }))} />
        </div>
      )}
    </div>
  );
}

function SettledBlock({ analysis, importing }: { analysis: State["analysis"]; importing: boolean }) {
  const left = analysis ? Object.values(analysis.pending).reduce((x, y) => x + y, 0) : 0;
  return (
    <div className="mx-auto mt-10 max-w-xl text-center">
      <div className="rise d2 flex flex-wrap justify-center gap-3">
        <button className="btn btn-primary" onClick={() => reimport()} disabled={importing}>
          {importing ? "Atualizando…" : "Atualizar biblioteca"}
        </button>
        <Link href="/descobrir" className="btn btn-ghost">
          Ir para Descobrir
        </Link>
      </div>
      <p className="mt-4 text-sm text-white/55">{analysis && !analysis.done ? `Refinando em segundo plano: ${left.toLocaleString("pt-BR")} análises na fila.` : "Puxa o que você ouviu e curtiu desde a última vez."}</p>
    </div>
  );
}

// ── "Isso ainda é você?" ────────────────────────────────────────────

type TasteCard = { trackId: string; name: string; artists: string[]; image: string | null; year: number | null; hint: string };

function TasteCheck() {
  const [cards, setCards] = useState<TasteCard[] | null>(null);
  const [i, setI] = useState(0);
  const [tally, setTally] = useState({ love: 0, out: 0, keep: 0 });
  const [leaving, setLeaving] = useState<"love" | "out" | "keep" | null>(null);
  const { state: pv, play, stop, unlock } = usePreview();

  const load = useCallback(() => {
    getJson<{ cards: TasteCard[] }>("/api/warmup")
      .then((r) => {
        setCards(r.cards);
        setI(0);
      })
      .catch(() => setCards([]));
  }, []);
  useEffect(load, [load]);

  const card = cards?.[i];
  const answer = (kind: "love" | "out" | "keep") => {
    if (!card || leaving) return;
    stop();
    if (kind !== "keep") sendJson("/api/events", { type: kind === "love" ? "thumb_up" : "outgrown", trackId: card.trackId, meta: { origin: "warmup" } }).catch(() => {});
    setTally((t) => ({ ...t, [kind]: t[kind] + 1 }));
    setLeaving(kind);
    setTimeout(() => {
      setLeaving(null);
      setI((x) => x + 1);
    }, 260);
  };

  // Teclado: ← não curto mais, → amo, ↓ ainda curto.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest("input, textarea")) return;
      if (e.key === "ArrowRight") answer("love");
      else if (e.key === "ArrowLeft") answer("out");
      else if (e.key === "ArrowDown") answer("keep");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const total = cards?.length ?? 0;
  return (
    <div className="panel relative flex min-h-[22rem] flex-col p-5 md:p-6">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="kicker text-lilac text-lg">Isso ainda é você?</h2>
        {card && (
          <span className="text-xs tabular-nums text-white/50">
            {i + 1} de {total}
          </span>
        )}
      </div>
      <p className="mt-1 text-sm text-white/60">O Spotify mistura o que você ama hoje com o que já enjoou. Separe aqui: vale ouro para o seu modelo.</p>

      {cards === null && <div className="mt-6 h-40 animate-pulse rounded-2xl bg-white/5" />}

      {card && (
        <div key={card.trackId} className={`mt-5 flex flex-1 flex-col transition-all duration-300 ${leaving ? (leaving === "love" ? "translate-x-8 opacity-0" : leaving === "out" ? "-translate-x-8 opacity-0" : "translate-y-4 opacity-0") : "fade-in"}`}>
          <div className="flex items-center gap-4">
            <button
              onClick={() => {
                unlock();
                if (pv.trackId === card.trackId && pv.playing) stop();
                else play(card.trackId);
              }}
              className="group relative h-24 w-24 shrink-0 overflow-hidden rounded-xl bg-white/10 md:h-28 md:w-28"
              aria-label={pv.trackId === card.trackId && pv.playing ? "Pausar prévia" : `Ouvir prévia de ${card.name}`}
            >
              {card.image && <img src={card.image} alt="" className="h-full w-full object-cover" />}
              <span className="absolute inset-0 grid place-items-center bg-black/35 opacity-90 transition-opacity group-hover:opacity-100">
                <span className="grid h-10 w-10 place-items-center rounded-full bg-white text-black">
                  {pv.trackId === card.trackId && pv.playing ? (
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
                      <path d="M6 5h4v14H6zM14 5h4v14h-4z" />
                    </svg>
                  ) : (
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
                      <path d="M7 5v14l12-7z" />
                    </svg>
                  )}
                </span>
              </span>
              {pv.trackId === card.trackId && <span className="absolute bottom-0 left-0 h-1 bg-lilac" style={{ width: `${pv.progress * 100}%` }} />}
            </button>
            <div className="min-w-0">
              <p className="truncate text-lg font-bold leading-tight">{card.name}</p>
              <p className="truncate text-sm text-white/70">
                {card.artists.join(", ")}
                {card.year ? ` · ${card.year}` : ""}
              </p>
              <p className="mt-2 text-xs text-white/45">{pv.trackId === card.trackId && pv.missing ? "Sem prévia para esta." : card.hint}</p>
            </div>
          </div>
          <div className="mt-auto grid grid-cols-3 gap-2 pt-6">
            <button className="btn btn-ghost !px-2 !py-3 !text-sm" onClick={() => answer("out")}>
              Não curto mais
            </button>
            <button className="btn btn-ghost !px-2 !py-3 !text-sm" onClick={() => answer("keep")}>
              Ainda curto
            </button>
            <button className="btn btn-lilac !px-2 !py-3 !text-sm" onClick={() => answer("love")}>
              ♥ Amo
            </button>
          </div>
        </div>
      )}

      {cards && !card && (
        <div className="fade-in mt-6 flex flex-1 flex-col items-center justify-center text-center">
          {total > 0 ? (
            <>
              <p className="display-num text-5xl text-lilac">{tally.love + tally.out + tally.keep}</p>
              <p className="mt-2 font-semibold">músicas afinadas. Valeu!</p>
              <p className="mt-1 max-w-xs text-sm text-white/60">
                {tally.love} amadas, {tally.out} aposentadas. Isso já entra no seu modelo.
              </p>
              <button className="btn btn-ghost mt-5 !py-2.5" onClick={load}>
                Mais músicas
              </button>
            </>
          ) : (
            <p className="max-w-xs text-sm text-white/60">Nada para afinar agora. Volte depois que ouvir mais umas músicas.</p>
          )}
        </div>
      )}
    </div>
  );
}

// ── Descobertas ao vivo ─────────────────────────────────────────────

type Insight = { id: string; kicker: string; value: string; sub: string };

function LiveInsights({ active, working }: { active: boolean; working: boolean }) {
  const [data, setData] = useState<{ total: number; analyzed: number; facts: Insight[] } | null>(null);
  // As cartas novas entram com um "pop"; as que já estavam ficam paradas.
  const [known, setKnown] = useState<Set<string>>(() => new Set());
  const ids = data?.facts.map((f) => f.id).join(",") ?? "";
  useEffect(() => {
    if (!ids) return;
    const t = setTimeout(() => setKnown(new Set(ids.split(","))), 1200);
    return () => clearTimeout(t);
  }, [ids]);
  useEffect(() => {
    if (!active) return;
    let stop = false;
    const tick = async () => {
      const r = await getJson<{ total: number; analyzed: number; facts: Insight[] }>("/api/insights").catch(() => null);
      if (!stop && r) setData(r);
    };
    tick();
    // Enquanto a análise roda, novas descobertas chegam a cada rodada.
    const t = working ? setInterval(tick, 12000) : null;
    return () => {
      stop = true;
      if (t) clearInterval(t);
    };
  }, [active, working]);

  return (
    <div className="panel min-h-[22rem] p-5 md:p-6">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="kicker text-lilac text-lg">O que já descobrimos</h2>
        {data && working && <span className="text-xs tabular-nums text-white/50">{Math.round((100 * data.analyzed) / Math.max(1, data.total))}% lido</span>}
      </div>
      <p className="mt-1 text-sm text-white/60">{working ? "Vai ficando mais nítido a cada rodada da análise." : "Um resumo rápido do seu gosto. O retrato completo está no seu DNA."}</p>
      {!active || !data ? (
        <div className="mt-5 grid grid-cols-2 gap-3">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-24 animate-pulse rounded-2xl bg-white/5" />
          ))}
        </div>
      ) : data.facts.length === 0 ? (
        <p className="mt-6 text-sm text-white/55">As primeiras descobertas aparecem em instantes…</p>
      ) : (
        <ul className="mt-5 grid grid-cols-2 gap-3">
          {data.facts.slice(0, 8).map((f) => {
            const fresh = !known.has(f.id);
            return (
              <li key={f.id} className={`${fresh ? "pop" : ""} rounded-2xl border border-white/10 bg-white/[0.04] p-3.5`}>
                <p className="text-[0.7rem] font-semibold uppercase tracking-wide text-white/50">{f.kicker}</p>
                <p className="mt-1 truncate text-lg font-bold first-letter:uppercase text-white">{f.value}</p>
                <p className="mt-0.5 line-clamp-2 text-xs text-white/55">{f.sub}</p>
              </li>
            );
          })}
        </ul>
      )}
      {active && data && !working && (
        <Link href="/dna" className="mt-5 inline-flex text-sm font-bold text-lilac underline-offset-4 hover:underline">
          Ver meu DNA completo →
        </Link>
      )}
    </div>
  );
}

function AnalysisDetails({ analysis }: { analysis: NonNullable<State["analysis"]> }) {
  const kinds = Object.keys(KIND_PT).filter((k) => k in analysis.pending);
  return (
    <details className="group mx-auto mt-10 max-w-3xl">
      <summary className="cursor-pointer list-none text-center text-sm font-semibold text-white/55 hover:text-white">
        <span className="underline-offset-4 group-open:underline">Detalhes da análise</span> · {analysis.pct}% de tudo
      </summary>
      <ol className="mt-5">
        {kinds.map((k, i) => {
          const max = analysis.max[k] ?? 0;
          const left = analysis.pending[k] ?? 0;
          const pct = max ? Math.round(100 * (1 - left / max)) : 100;
          return (
            <li key={k} className={`border-t border-white/15 py-3 ${i === kinds.length - 1 ? "border-b" : ""}`}>
              <div className="flex items-center gap-4 text-sm">
                <span className="flex-1 font-semibold">{KIND_PT[k]}</span>
                <span className="tabular-nums text-white/60">{left ? `faltam ${left}` : "✓"}</span>
              </div>
              <div className="mt-2 h-[3px] overflow-hidden rounded-full bg-white/15" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={KIND_PT[k]}>
                <div className="h-full rounded-full bg-white transition-all duration-700" style={{ width: `${pct}%` }} />
              </div>
            </li>
          );
        })}
      </ol>
    </details>
  );
}
