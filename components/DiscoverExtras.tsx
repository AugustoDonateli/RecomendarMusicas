"use client";

// Peças do Descobrir que mostram o "cientista do gosto" trabalhando: o placar da semana, as
// hipóteses em teste, as músicas que você ouviu aqui antes de bombarem e os motivos clicáveis
// ("mais disso / menos disso").

export type Trait = { key: string; label: string };
type Tally = { total: number; hits: number; misses: number; realPct: number | null; predictedPct: number | null };
export type ScoreData = {
  week: Tally & { start: string };
  prev: Tally;
  best: { name: string; artists: string[] } | null;
  hypotheses: { id: string; statement: string; status: "testing" | "confirmed" | "rejected"; confidence: number; tested: number; positive: number; negative: number }[];
  risers: { trackId: string; name: string; artists: string[]; albumImageUrl: string | null; recommendedOn: string; before: number; now: number; growth: number; liked: boolean }[];
};

const fmtN = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1).replace(".", ",")} mi` : n >= 1e3 ? `${Math.round(n / 1e3)} mil` : String(n));
const fmtDate = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("pt-BR", { day: "numeric", month: "short" });

/** Uma linha no topo: como foi a semana até agora. */
export function ScoreLine({ s }: { s: ScoreData | null }) {
  if (!s) return null;
  const w = s.week.hits + s.week.misses ? s.week : null;
  const p = s.prev.hits + s.prev.misses ? s.prev : null;
  if (!w && !p) return null;
  const t = w ?? p!;
  return (
    <p className="mt-5 inline-flex flex-wrap items-baseline gap-x-2 gap-y-1 rounded-2xl border border-white/15 bg-white/[0.04] px-4 py-2.5 text-sm" data-testid="score-line">
      <span className="kicker text-lilac">{w ? "Placar da semana" : "Placar da semana passada"}</span>
      <span>
        <b className="tabular-nums">{t.hits}</b> {t.hits === 1 ? "acerto" : "acertos"} · <b className="tabular-nums">{t.misses}</b> {t.misses === 1 ? "erro" : "erros"}
      </span>
      {t.realPct != null && t.predictedPct != null && (
        <span className="text-white/60">
          · previmos {t.predictedPct}%, deu <b className={t.realPct >= t.predictedPct ? "text-lilac" : "text-white"}>{t.realPct}%</b>
        </span>
      )}
      {w && p && p.realPct != null && w.realPct != null && w.realPct !== p.realPct && (
        <span className="text-white/45">({w.realPct > p.realPct ? "+" : ""}{w.realPct - p.realPct} pts vs. semana passada)</span>
      )}
    </p>
  );
}

/** As hipóteses sobre o seu gosto e as faixas que você ouviu aqui antes de bombarem. */
export function SciencePanel({ s }: { s: ScoreData | null }) {
  if (!s || (!s.hypotheses.length && !s.risers.length)) return null;
  const label = { testing: "testando", confirmed: "confirmada", rejected: "derrubada" } as const;
  return (
    <section className="rise mt-16 grid gap-8 md:grid-cols-2" aria-label="O que estou aprendendo sobre você">
      {s.hypotheses.length > 0 && (
        <div>
          <h2 className="kicker text-lilac text-xl">O que estou testando sobre você</h2>
          <p className="mt-1 text-sm text-white/55">Algumas faixas de cada lista existem pra confirmar ou derrubar uma destas ideias. Suas reações decidem.</p>
          <ol className="mt-4">
            {s.hypotheses.slice(0, 6).map((h, i, all) => (
              <li key={h.id} className={`flex items-start gap-3 border-t border-white/20 py-3 text-sm ${i === all.length - 1 ? "border-b" : ""}`}>
                <span
                  className={`mt-0.5 shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold ${h.status === "confirmed" ? "bg-lilac text-accent-ink" : h.status === "rejected" ? "bg-white/10 text-white/50 line-through" : "border border-lilac/50 text-lilac"}`}
                >
                  {label[h.status]}
                </span>
                <span className="min-w-0 flex-1">
                  <span className={`block font-semibold ${h.status === "rejected" ? "text-white/45" : "text-white/90"}`}>{h.statement}</span>
                  <span className="mt-0.5 block text-xs text-white/45">
                    {h.tested ? `${h.tested} ${h.tested === 1 ? "faixa testou" : "faixas testaram"}: ${h.positive} bem, ${h.negative} mal` : "ainda sem teste"} · confiança {Math.round(h.confidence * 100)}%
                  </span>
                </span>
              </li>
            ))}
          </ol>
        </div>
      )}
      {s.risers.length > 0 && (
        <div>
          <h2 className="kicker text-lilac text-xl">Você ouviu antes de bombar</h2>
          <p className="mt-1 text-sm text-white/55">Faixas que a gente te mostrou e que depois ganharam muito mais ouvintes.</p>
          <ol className="mt-4">
            {s.risers.map((r, i, all) => (
              <li key={r.trackId} className={`flex items-center gap-3 border-t border-white/20 py-3 text-sm ${i === all.length - 1 ? "border-b" : ""}`}>
                {r.albumImageUrl ? <img src={r.albumImageUrl} alt="" className="h-11 w-11 rounded object-cover" /> : <div className="h-11 w-11 rounded bg-surface-2" />}
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{r.name}</span>
                  <span className="block truncate text-xs text-white/55">
                    {r.artists.join(", ")} · recomendada em {fmtDate(r.recommendedOn)}
                    {r.liked ? " · você curtiu" : ""}
                  </span>
                </span>
                <span className="shrink-0 text-right">
                  <span className="display-num block text-2xl text-lilac">×{r.growth.toFixed(1).replace(".", ",")}</span>
                  <span className="block text-[11px] text-white/45">
                    {fmtN(r.before)} → {fmtN(r.now)}
                  </span>
                </span>
              </li>
            ))}
          </ol>
        </div>
      )}
    </section>
  );
}

/** Os motivos da recomendação, cada um com "mais disso" e "menos disso". */
export function TraitChips({ traits, steers, onSteer }: { traits: Trait[]; steers: Record<string, 1 | -1>; onSteer: (t: Trait, dir: 1 | -1) => void }) {
  if (!traits.length) return null;
  return (
    <div className="mt-2.5 flex flex-wrap gap-1.5" aria-label="Ajustar pelos motivos">
      {traits.map((t) => {
        const d = steers[t.key];
        return (
          <span key={t.key} className={`trait inline-flex items-center overflow-hidden rounded-full border text-xs ${d === 1 ? "border-lilac/70 bg-lilac/15" : d === -1 ? "border-coral/60 bg-coral/10" : "border-white/15"}`}>
            <span className="py-1 pl-2.5 pr-1.5 font-semibold text-white/75">{t.label}</span>
            <button
              className={`grid h-6 w-6 place-items-center border-l border-white/10 font-bold transition-colors ${d === 1 ? "bg-lilac text-accent-ink" : "text-white/60 hover:bg-white/10 hover:text-white"}`}
              onClick={() => onSteer(t, 1)}
              aria-pressed={d === 1}
              aria-label={`Mais disso: ${t.label}`}
              title="Mais disso"
            >
              +
            </button>
            <button
              className={`grid h-6 w-6 place-items-center border-l border-white/10 font-bold transition-colors ${d === -1 ? "bg-coral text-[#2a0f10]" : "text-white/60 hover:bg-white/10 hover:text-white"}`}
              onClick={() => onSteer(t, -1)}
              aria-pressed={d === -1}
              aria-label={`Menos disso: ${t.label}`}
              title="Menos disso"
            >
              −
            </button>
          </span>
        );
      })}
    </div>
  );
}
