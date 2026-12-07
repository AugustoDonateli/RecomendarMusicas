"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { BarList, DivergingBars, type Share } from "@/components/Charts";
import { getJson, sendJson } from "@/components/client";

type Dossier = {
  summary: string;
  clusters: { id: string; name: string; description: string }[];
  patterns: { title: string; evidence: string; coverage_pct: number; confidence: number }[];
  hypotheses: { id: string; statement: string; evidence: string; confidence: number; status: "testing" | "confirmed" | "rejected"; probe: string }[];
  avoid: string[];
  createdAt: string;
};
type DnaData = {
  dna: {
    tracks: number;
    enriched: number;
    topTags: Share[];
    scenes: Share[];
    decades: Share[];
    niche: { avg: number | null; buckets: Share[] };
    audio: { energy: number | null; valence: number | null; danceability: number | null; acousticness: number | null };
    bpmMedian: number | null;
    languages: Share[];
    vocals: Share[];
    moods: Share[];
    cultures: (Share & { years: number[] })[];
    uses?: Share[];
    topArtists: Share[];
  };
  clusters: { id: string; name: string; label: string; size: number; examples: { id: string; name: string; artist: string; image: string | null }[] }[];
  weights: { positive: { label: string; weight: number }[]; negative: { label: string; weight: number }[] } | null;
  learned: Record<string, { label: string; left: string; right: string; value: number; mode: string }>;
  dossier: Dossier | null;
  tests: { id: string; tested: number; positive: number; negative: number }[];
  modelUpdates: number;
};

const STATUS_PT = { testing: "em teste", confirmed: "confirmada", rejected: "derrubada" } as const;

export function DnaView() {
  const [data, setData] = useState<DnaData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    getJson<DnaData>("/api/dna")
      .then(setData)
      .catch((e) => setError(e.message));
  }, []);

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

  if (error) return <div className="py-10 text-div-neg">{error}</div>;
  if (!data) return <div className="py-10 text-muted">Lendo seu DNA musical…</div>;
  const { dna, dossier } = data;
  const pct = (v: number | null) => (v == null ? "—" : `${Math.round(v * 100)}%`);

  return (
    <div className="py-10 space-y-8">
      <header className="flex items-end justify-between gap-6 flex-wrap">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Seu DNA musical</h1>
          <p className="text-muted mt-1">
            {dna.tracks.toLocaleString("pt-BR")} músicas analisadas ({dna.enriched.toLocaleString("pt-BR")} com análise completa) · o modelo já aprendeu com {data.modelUpdates} sinais seus
          </p>
        </div>
        <button className="btn btn-ghost" onClick={refresh} disabled={refreshing}>
          {refreshing ? "A IA está relendo seu gosto…" : "Atualizar dossiê"}
        </button>
      </header>

      {dossier ? (
        <section className="card p-6">
          <p className="text-xl leading-relaxed">{dossier.summary}</p>
          <p className="text-xs text-muted mt-3">Dossiê escrito pela IA em {new Date(dossier.createdAt).toLocaleString("pt-BR")}</p>
        </section>
      ) : (
        <section className="card p-6 text-muted">O dossiê da IA ainda está sendo escrito (ou falta configurar a chave da Anthropic). Volte em alguns minutos.</section>
      )}

      {dossier && dossier.patterns.length > 0 && (
        <section>
          <h2 className="text-xl font-semibold mb-4">Padrões que encontramos</h2>
          <div className="grid md:grid-cols-2 gap-4">
            {dossier.patterns.map((p) => (
              <div key={p.title} className="card p-5">
                <div className="flex justify-between gap-4">
                  <h3 className="font-semibold">{p.title}</h3>
                  <span className="text-sm text-muted tabular-nums shrink-0">{Math.round(p.coverage_pct)}% das suas</span>
                </div>
                <p className="text-sm text-muted mt-2 leading-relaxed">{p.evidence}</p>
                <div className="text-xs text-muted mt-3">confiança {Math.round(p.confidence * 100)}%</div>
              </div>
            ))}
          </div>
        </section>
      )}

      {data.clusters.length > 0 && (
        <section>
          <h2 className="text-xl font-semibold mb-4">Seus lados musicais</h2>
          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
            {data.clusters.map((c) => {
              const desc = dossier?.clusters.find((x) => x.id === c.id)?.description;
              return (
                <div key={c.id} className="card p-5">
                  <div className="flex justify-between items-baseline">
                    <h3 className="font-semibold">{c.name}</h3>
                    <span className="text-xs text-muted">{c.size} músicas</span>
                  </div>
                  <p className="text-sm text-muted mt-1">{desc ?? c.label}</p>
                  <ul className="mt-3 space-y-1.5">
                    {c.examples.map((e) => (
                      <li key={e.id} className="flex items-center gap-2 text-sm">
                        {e.image ? <img src={e.image} alt="" className="w-7 h-7 rounded" /> : <span className="w-7 h-7 rounded bg-surface-2" />}
                        <span className="truncate">
                          {e.name} <span className="text-muted">· {e.artist}</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                  <Link href={`/descobrir?lado=${c.id}`} className="text-sm text-accent mt-3 inline-block">
                    Recomendar desse lado →
                  </Link>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {dossier && dossier.hypotheses.length > 0 && (
        <section>
          <h2 className="text-xl font-semibold mb-1">Hipóteses sobre você</h2>
          <p className="text-sm text-muted mb-4">O site testa cada hipótese colocando algumas faixas nas suas listas e vê como você reage.</p>
          <div className="space-y-3">
            {dossier.hypotheses.map((h) => {
              const t = data.tests.find((x) => x.id === h.id);
              return (
                <div key={h.id} className="card p-5">
                  <div className="flex items-start justify-between gap-4">
                    <h3 className="font-medium">{h.statement}</h3>
                    <span className={`text-xs px-2 py-0.5 rounded-full shrink-0 ${h.status === "confirmed" ? "bg-series-1/20 text-foreground" : h.status === "rejected" ? "bg-div-neg/20 text-foreground" : "bg-surface-2 text-muted"}`}>
                      {h.status === "confirmed" ? "✓ " : h.status === "rejected" ? "✗ " : "🧪 "}
                      {STATUS_PT[h.status]}
                    </span>
                  </div>
                  <p className="text-sm text-muted mt-2">{h.evidence}</p>
                  <div className="text-xs text-muted mt-3">
                    confiança {Math.round(h.confidence * 100)}%{t ? ` · testada em ${t.tested} faixas: ${t.positive} aprovadas, ${t.negative} rejeitadas` : " · ainda não testada"}
                  </div>
                </div>
              );
            })}
          </div>
          {dossier.avoid.length > 0 && <p className="text-sm text-muted mt-4">Evitamos: {dossier.avoid.join(" · ")}</p>}
        </section>
      )}

      {data.weights && (
        <section className="card p-6">
          <h2 className="text-xl font-semibold mb-1">O que pesa pra você</h2>
          <p className="text-sm text-muted mb-5">O que o seu modelo pessoal aprendeu (atualiza a cada sinal).</p>
          <DivergingBars positive={data.weights.positive} negative={data.weights.negative} />
        </section>
      )}

      <section className="grid md:grid-cols-2 gap-4">
        <div className="card p-6">
          <h2 className="font-semibold mb-4">Gêneros e tags</h2>
          <BarList data={dna.topTags} />
        </div>
        <div className="card p-6">
          <h2 className="font-semibold mb-4">Décadas</h2>
          <BarList data={dna.decades} />
        </div>
        <div className="card p-6">
          <h2 className="font-semibold mb-1">Nicho ↔ popular</h2>
          <p className="text-sm text-muted mb-4">Média: {pct(dna.niche.avg)} nichado</p>
          <BarList data={dna.niche.buckets} />
        </div>
        <div className="card p-6">
          <h2 className="font-semibold mb-4">Som</h2>
          <BarList
            data={[
              { label: "energia", pct: Math.round((dna.audio.energy ?? 0) * 100) },
              { label: "positividade", pct: Math.round((dna.audio.valence ?? 0) * 100) },
              { label: "dançabilidade", pct: Math.round((dna.audio.danceability ?? 0) * 100) },
              { label: "acústico", pct: Math.round((dna.audio.acousticness ?? 0) * 100) },
            ]}
            max={100}
          />
          {dna.bpmMedian && <p className="text-sm text-muted mt-4">BPM mediano: {Math.round(dna.bpmMedian)}</p>}
        </div>
        {dna.moods.length > 0 && (
          <div className="card p-6">
            <h2 className="font-semibold mb-4">Humores</h2>
            <BarList data={dna.moods} />
          </div>
        )}
        {dna.vocals.length > 0 && (
          <div className="card p-6">
            <h2 className="font-semibold mb-4">Vocal</h2>
            <BarList data={dna.vocals} />
          </div>
        )}
        {dna.languages.length > 0 && (
          <div className="card p-6">
            <h2 className="font-semibold mb-4">Idiomas</h2>
            <BarList data={dna.languages} />
          </div>
        )}
        {(dna.uses?.length ?? 0) > 0 && (
          <div className="card p-6">
            <h2 className="font-semibold mb-4">Pra que você ouve</h2>
            <BarList data={dna.uses!} />
          </div>
        )}
        {dna.cultures.length > 0 && (
          <div className="card p-6">
            <h2 className="font-semibold mb-4">Contexto cultural</h2>
            <BarList data={dna.cultures.map((c) => ({ label: c.years.length ? `${c.label} (${c.years.join(", ")})` : c.label, pct: c.pct }))} />
          </div>
        )}
        {dna.scenes.length > 0 && (
          <div className="card p-6">
            <h2 className="font-semibold mb-4">Cenas</h2>
            <BarList data={dna.scenes} />
          </div>
        )}
        <div className="card p-6">
          <h2 className="font-semibold mb-4">Artistas centrais</h2>
          <BarList data={dna.topArtists} />
        </div>
      </section>

      <section className="card p-6">
        <h2 className="font-semibold mb-1">Seu perfil, como o site entende hoje</h2>
        <p className="text-sm text-muted mb-4">
          Ajuste em{" "}
          <Link href="/configuracoes" className="text-accent">
            Configurações
          </Link>
          .
        </p>
        <BarList
          data={Object.values(data.learned).map((l) => ({ label: `${l.label}${l.mode !== "auto" ? " (você)" : ""}`, pct: Math.round(l.value * 100) }))}
          max={100}
        />
      </section>
    </div>
  );
}
