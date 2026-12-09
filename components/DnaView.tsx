"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { BarList, DivergingBars } from "@/components/Charts";
import { getJson, sendJson, type Me } from "@/components/client";
import { Ring } from "@/components/progress/ProgressUi";
import { useProgress } from "@/components/progress/store";
import { DnaStory } from "@/components/dna/DnaStory";
import type { DnaData, Dossier } from "@/components/dna/types";
import { useBackdrop } from "@/components/fx/Backdrop";
import { CountUp } from "@/components/story/Story";

const STATUS_PT = {
  testing: "em teste",
  confirmed: "confirmada",
  rejected: "derrubada",
} as const;
const STORY_KEY = "rm-dna-story-visto";

export function DnaView() {
  const [data, setData] = useState<DnaData | null>(null);
  const [name, setName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [story, setStory] = useState(false);

  // Enquanto a análise roda, o DNA vai se revelando aos poucos; a retrospectiva (o momento "uau")
  // só abre sozinha com o retrato completo, e a página se atualiza quando o modelo fica pronto.
  const modelReady = useProgress((s) => s.modelReady);
  const phase = useProgress((s) => s.phase);
  const analysis = useProgress((s) => s.analysis);
  const revealing = !modelReady && (phase === "importing" || phase === "analyzing" || phase === "modeling");
  // Ficou pronto com a pessoa aqui: não abre a retrospectiva por cima do que ela está lendo, só oferece.
  const sawWork = useRef(false);
  const [justReady, setJustReady] = useState(false);
  useEffect(() => {
    if (revealing) sawWork.current = true;
  }, [revealing]);
  useEffect(() => {
    getJson<DnaData>("/api/dna")
      .then((d) => {
        setData(d);
        if (!modelReady || d.dna.tracks === 0) return;
        if (sawWork.current) setJustReady(true);
        // Na primeira visita com o modelo pronto, a retrospectiva abre sozinha.
        else if (!localStorage.getItem(STORY_KEY)) setStory(true);
      })
      .catch((e) => setError(e.message));
  }, [modelReady]);
  useEffect(() => {
    getJson<Me>("/api/me")
      .then((m) => setName(m.user.name))
      .catch(() => {});
  }, []);

  useBackdrop(story ? null : { mix: [0.5, 0, 0], seed: 12, energy: 0.38 });

  const closeStory = () => {
    localStorage.setItem(STORY_KEY, "1");
    setStory(false);
  };

  const refresh = async () => {
    setRefreshing(true);
    try {
      const r = await sendJson<{ dossier: Dossier }>("/api/dna", {});
      setData((d) => (d ? { ...d, dossier: r.dossier } : d));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setRefreshing(false);
    }
  };

  if (error)
    return (
      <div className="mx-auto max-w-6xl px-6 py-16">
        <div role="alert" className="panel !border-coral/40 p-5 text-sm">
          <strong className="text-coral">Não deu pra ler seu DNA:</strong> {error}
        </div>
      </div>
    );
  if (!data)
    return (
      <div className="mx-auto grid min-h-[60vh] max-w-6xl place-items-center px-6">
        <p className="kicker animate-pulse text-xl text-lilac">Lendo seu DNA musical…</p>
      </div>
    );
  const { dna, dossier } = data;
  const pct = (v: number | null) => (v == null ? "—" : `${Math.round(v * 100)}%`);

  return (
    <>
      {story && <DnaStory data={data} name={name} onExit={closeStory} />}
      <div className={`mx-auto w-full max-w-6xl px-6 pb-32 pt-6 ${story ? "invisible" : ""}`} inert={story}>
        {revealing && (
          <Link href="/importar" className="fade-in mb-8 flex items-center gap-4 rounded-2xl border border-lilac/30 bg-lilac/10 p-4 text-sm transition-colors hover:bg-lilac/15">
            <span className="text-lilac">
              <Ring pct={phase === "analyzing" ? (analysis?.readyPct ?? null) : null} size={30} stroke={3} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block font-bold">Seu DNA ainda está sendo revelado{phase === "analyzing" && analysis ? ` · ${analysis.readyPct}%` : "…"}</span>
              <span className="block text-white/65">O que aparece aqui fica mais nítido a cada rodada da análise. A retrospectiva completa fica pronta quando terminar.</span>
            </span>
            <span className="hidden font-bold text-lilac sm:inline">Acompanhar →</span>
          </Link>
        )}
        {justReady && !story && (
          <button
            onClick={() => {
              setJustReady(false);
              setStory(true);
            }}
            className="pop mb-8 flex w-full items-center gap-4 rounded-2xl border border-lilac/40 bg-lilac/15 p-4 text-left text-sm transition-colors hover:bg-lilac/20"
          >
            <span className="grid h-[30px] w-[30px] shrink-0 place-items-center rounded-full bg-lilac text-accent-ink">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
                <path d="M7 4.5v15l13-7.5z" />
              </svg>
            </span>
            <span className="min-w-0 flex-1">
              <span className="block font-bold">Seu DNA ficou pronto</span>
              <span className="block text-white/65">O retrato completo, com tudo o que a análise descobriu. Leva um minuto.</span>
            </span>
            <span className="hidden font-bold text-lilac sm:inline">Ver retrospectiva →</span>
          </button>
        )}
        <header className="rise flex flex-wrap items-end justify-between gap-6">
          <div>
            <p className="kicker text-lg text-lilac">Quem você é, musicalmente</p>
            <h1 className="display mt-2 text-[clamp(2.4rem,5.4vw,4.6rem)]">Seu DNA musical</h1>
          </div>
          <div className="flex flex-wrap gap-3">
            <button className="btn btn-primary" onClick={() => setStory(true)}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
                <path d="M7 4.5v15l13-7.5z" />
              </svg>
              Ver minha retrospectiva
            </button>
            <Link href="/dna/mes" className="btn btn-lilac">
              Retrospectiva do mês
            </Link>
            {modelReady && (
              <button className="btn btn-ghost" onClick={refresh} disabled={refreshing}>
                {refreshing ? "A IA está relendo seu gosto…" : "Atualizar dossiê"}
              </button>
            )}
          </div>
        </header>

        <section className="rise d1 mt-10 grid grid-cols-2 gap-6 border-y border-white/20 py-7 md:grid-cols-4" aria-label="Resumo">
          <Big value={dna.tracks} label="músicas analisadas" />
          <Big value={dna.enriched} label="com análise completa" />
          <Big value={data.modelUpdates} label="sinais aprendidos" />
          <Big value={data.clusters.length} label={data.clusters.length === 1 ? "lado musical" : "lados musicais"} />
        </section>

        {dossier ? (
          <section className="rise d2 mx-auto mt-16 max-w-4xl text-center">
            <p className="kicker text-white/70">O que a IA percebeu</p>
            <blockquote className="display mt-4 text-lilac text-[clamp(1.4rem,2.6vw,2.3rem)] !leading-[1.18]">“{dossier.summary}”</blockquote>
            <p className="mt-4 text-xs font-semibold text-white/45">Dossiê escrito pela IA em {new Date(dossier.createdAt).toLocaleString("pt-BR")}</p>
          </section>
        ) : (
          <section className="panel mt-12 p-6 text-white/70">O dossiê da IA ainda está sendo escrito (ou falta configurar a chave da Anthropic). Volte em alguns minutos.</section>
        )}

        {dossier && dossier.patterns.length > 0 && (
          <Block title="Padrões que encontramos">
            <ol>
              {dossier.patterns.map((p, i) => (
                <li key={p.title} className={`grid grid-cols-[1.5rem_1fr_auto] items-start gap-4 border-t border-white/70 py-5 md:gap-6 ${i === dossier.patterns.length - 1 ? "border-b" : ""}`}>
                  <span className="pt-1 text-right text-lg font-bold">{i + 1}</span>
                  <div className="min-w-0">
                    <h3 className="display text-[clamp(1.25rem,2.2vw,1.9rem)]">{p.title}</h3>
                    <p className="mt-1.5 text-sm leading-relaxed text-white/70">{p.evidence}</p>
                    <p className="mt-2 text-xs font-semibold text-white/45">confiança {Math.round(p.confidence * 100)}%</p>
                  </div>
                  <div className="text-right">
                    <div className="display-num text-[clamp(1.8rem,3vw,2.6rem)] text-lilac">{Math.round(p.coverage_pct)}%</div>
                    <div className="text-[11px] font-semibold text-white/50">das suas</div>
                  </div>
                </li>
              ))}
            </ol>
          </Block>
        )}

        {data.clusters.length > 0 && (
          <Block title="Seus lados musicais">
            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              {data.clusters.map((c) => {
                const desc = dossier?.clusters.find((x) => x.id === c.id)?.description;
                const imgs = c.examples
                  .map((e) => e.image)
                  .filter((x): x is string => !!x)
                  .slice(0, 4);
                return (
                  <div key={c.id} className="panel flex flex-col p-5">
                    <div className="flex items-start gap-4">
                      <div className="grid h-20 w-20 shrink-0 grid-cols-2 gap-0.5 overflow-hidden rounded-lg bg-surface-2">
                        {imgs.map((src) => (
                          <img key={src} src={src} alt="" className={`h-full w-full object-cover ${imgs.length === 1 ? "col-span-2 row-span-2" : ""}`} />
                        ))}
                      </div>
                      <div className="min-w-0">
                        <h3 className="kicker text-xl leading-tight">{c.name}</h3>
                        <span className="mt-1 block text-xs font-semibold text-white/50">{c.size} músicas</span>
                      </div>
                    </div>
                    <p className="mt-4 text-sm text-white/70">{desc ?? c.label}</p>
                    <ul className="mt-4 space-y-2">
                      {c.examples.map((e) => (
                        <li key={e.id} className="flex items-center gap-2.5 text-sm">
                          {e.image ? <img src={e.image} alt="" className="h-7 w-7 rounded object-cover" /> : <span className="h-7 w-7 rounded bg-surface-2" />}
                          <span className="truncate">
                            <span className="font-semibold">{e.name}</span> <span className="text-white/50">· {e.artist}</span>
                          </span>
                        </li>
                      ))}
                    </ul>
                    <Link href={`/descobrir?lado=${c.id}`} className="btn btn-ghost mt-5 self-start !py-2 text-sm">
                      Recomendar desse lado →
                    </Link>
                  </div>
                );
              })}
            </div>
          </Block>
        )}

        {dossier && dossier.hypotheses.length > 0 && (
          <Block title="Hipóteses sobre você" sub="O site testa cada hipótese colocando algumas faixas nas suas listas e vê como você reage.">
            <ol>
              {dossier.hypotheses.map((h, i) => {
                const t = data.tests.find((x) => x.id === h.id);
                return (
                  <li key={h.id} className={`grid grid-cols-[1.5rem_1fr] gap-4 border-t border-white/25 py-4 md:gap-6 ${i === dossier.hypotheses.length - 1 ? "border-b" : ""}`}>
                    <span className="pt-0.5 text-right font-bold text-white/70">{i + 1}</span>
                    <div>
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <h3 className="kicker text-[1.05rem]">{h.statement}</h3>
                        <span
                          className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-bold ${h.status === "confirmed" ? "bg-lilac text-accent-ink" : h.status === "rejected" ? "bg-coral text-[#2a0f10]" : "border border-white/20 text-white/70"}`}
                        >
                          {h.status === "confirmed" ? "✓ " : h.status === "rejected" ? "✗ " : ""}
                          {STATUS_PT[h.status]}
                        </span>
                      </div>
                      <p className="mt-1.5 text-sm text-white/65">{h.evidence}</p>
                      <p className="mt-2 text-xs font-semibold text-white/45">
                        confiança {Math.round(h.confidence * 100)}%{t ? ` · testada em ${t.tested} faixas: ${t.positive} aprovadas, ${t.negative} rejeitadas` : " · ainda não testada"}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ol>
            {dossier.avoid.length > 0 && <p className="mt-4 text-sm text-white/55">Evitamos: {dossier.avoid.join(" · ")}</p>}
          </Block>
        )}

        {data.weights && (
          <Block title="O que pesa pra você" sub="O que o seu modelo pessoal aprendeu (atualiza a cada sinal).">
            <div className="panel p-6">
              <DivergingBars positive={data.weights.positive} negative={data.weights.negative} />
            </div>
          </Block>
        )}

        <Block title="Raio-x do seu gosto">
          <div className="grid gap-4 md:grid-cols-2">
            <Panel title="Gêneros e tags">
              <BarList data={dna.topTags} />
            </Panel>
            <Panel title="Décadas">
              <BarList data={dna.decades} />
            </Panel>
            <Panel title="Nicho ↔ popular" sub={`Média: ${pct(dna.niche.avg)} nichado`}>
              <BarList data={dna.niche.buckets} />
            </Panel>
            <Panel title="Som" sub={dna.bpmMedian ? `BPM mediano: ${Math.round(dna.bpmMedian)}` : undefined}>
              <BarList
                data={[
                  {
                    label: "energia",
                    pct: Math.round((dna.audio.energy ?? 0) * 100),
                  },
                  {
                    label: "positividade",
                    pct: Math.round((dna.audio.valence ?? 0) * 100),
                  },
                  {
                    label: "dançabilidade",
                    pct: Math.round((dna.audio.danceability ?? 0) * 100),
                  },
                  {
                    label: "acústico",
                    pct: Math.round((dna.audio.acousticness ?? 0) * 100),
                  },
                ]}
                max={100}
              />
            </Panel>
            {dna.sound && (
              <Panel title="Ouvido" sub={`Medido no som de ${dna.sound.measured.toLocaleString("pt-BR")} prévias${dna.sound.bpm ? ` · BPM mediano ${dna.sound.bpm}` : ""}`}>
                <BarList data={dna.sound.traits} max={100} />
              </Panel>
            )}
            {dna.moods.length > 0 && (
              <Panel title="Humores">
                <BarList data={dna.moods} />
              </Panel>
            )}
            {dna.vocals.length > 0 && (
              <Panel title="Vocal">
                <BarList data={dna.vocals} />
              </Panel>
            )}
            {dna.languages.length > 0 && (
              <Panel title="Idiomas">
                <BarList data={dna.languages} />
              </Panel>
            )}
            {(dna.uses?.length ?? 0) > 0 && (
              <Panel title="Pra que você ouve">
                <BarList data={dna.uses!} />
              </Panel>
            )}
            {dna.cultures.length > 0 && (
              <Panel title="Contexto cultural">
                <BarList
                  data={dna.cultures.map((c) => ({
                    label: c.years.length ? `${c.label} (${c.years.join(", ")})` : c.label,
                    pct: c.pct,
                  }))}
                />
              </Panel>
            )}
            {dna.scenes.length > 0 && (
              <Panel title="Cenas">
                <BarList data={dna.scenes} />
              </Panel>
            )}
            <Panel title="Artistas centrais">
              <BarList data={dna.topArtists} />
            </Panel>
          </div>
        </Block>

        <Block title="Seu perfil, como o site entende hoje">
          <div className="panel p-6">
            <p className="mb-5 text-sm text-white/60">
              Ajuste em{" "}
              <Link href="/configuracoes" className="font-semibold text-lilac underline-offset-4 hover:underline">
                Ajustes
              </Link>
              .
            </p>
            <BarList
              data={Object.values(data.learned).map((l) => ({
                label: `${l.label}${l.mode !== "auto" ? " (você)" : ""}`,
                pct: Math.round(l.value * 100),
              }))}
              max={100}
            />
          </div>
        </Block>
      </div>
    </>
  );
}

function Big({ value, label }: { value: number; label: string }) {
  return (
    <div>
      <CountUp to={value} className="display-num block text-lilac text-[clamp(2.6rem,5vw,4.2rem)]" />
      <span className="kicker mt-1 block text-[0.95rem] text-lilac">{label}</span>
    </div>
  );
}

function Block({ title, sub, children }: { title: string; sub?: string; children: ReactNode }) {
  return (
    <section className="mt-16">
      <h2 className="kicker text-xl text-lilac md:text-2xl">{title}</h2>
      {sub && <p className="mt-1 text-sm text-white/55">{sub}</p>}
      <div className="mt-5">{children}</div>
    </section>
  );
}

function Panel({ title, sub, children }: { title: string; sub?: string; children: ReactNode }) {
  return (
    <div className="panel p-6">
      <h2 className="kicker text-[1.05rem]">{title}</h2>
      {sub && <p className="mt-1 text-sm text-white/55">{sub}</p>}
      <div className="mt-4">{children}</div>
    </div>
  );
}
