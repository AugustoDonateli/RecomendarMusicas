"use client";

import { useEffect, useState } from "react";
import { getJson, sendJson, type Me } from "@/components/client";
import { useBackdrop } from "@/components/fx/Backdrop";
import { HistoryUpload } from "@/components/HistoryUpload";
import { WeeklyPlaylist } from "@/components/WeeklyPlaylist";

type Mode = "auto" | "manual" | "locked";
type Scalar = { mode: Mode; value: number; learned: number; evidence: number };
type Settings = {
  scalars: Record<string, Scalar>;
  excludedArtists: string[];
  excludedTags: string[];
  languages: string[];
  aiFilter: boolean;
  maxPerArtist: number;
  sources: { top_short: boolean; top_medium: boolean; top_long: boolean; saved: boolean; recent: boolean; playlists: boolean; history: boolean; excludedPlaylists: string[] };
};
type Resp = { settings: Settings; effective: Record<string, number>; info: Record<string, { label: string; left: string; right: string }> };

const LANGS: [string, string][] = [
  ["pt", "Português"],
  ["en", "Inglês"],
  ["es", "Espanhol"],
  ["ko", "Coreano"],
  ["ja", "Japonês"],
  ["fr", "Francês"],
  ["instrumental", "Instrumental"],
  ["other", "Outros"],
];
const SOURCES: [keyof Omit<Settings["sources"], "excludedPlaylists">, string][] = [
  ["top_short", "Mais ouvidas das últimas 4 semanas"],
  ["top_medium", "Mais ouvidas dos últimos 6 meses"],
  ["top_long", "Mais ouvidas do último ano"],
  ["saved", "Músicas curtidas"],
  ["recent", "Tocadas recentemente"],
  ["playlists", "Minhas playlists"],
  ["history", "Histórico completo (arquivo do Spotify)"],
];

export function SettingsView() {
  const [data, setData] = useState<Resp | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [artist, setArtist] = useState("");
  const [tag, setTag] = useState("");

  useBackdrop({ mix: [0.45, 0, 0], seed: 14, energy: 0.32 });

  useEffect(() => {
    getJson<Resp>("/api/settings")
      .then(setData)
      .catch((e) => setError(e.message));
    getJson<Me>("/api/me")
      .then(setMe)
      .catch(() => {});
  }, []);

  const patch = async (body: Record<string, unknown>) => {
    try {
      const r = await sendJson<Resp>("/api/settings", body, "PUT");
      setData(r);
      setSavedAt(Date.now());
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const deleteAll = async () => {
    if (!confirm("Apagar TODOS os seus dados deste site (modelo, sinais, dossiê)? Sua conta do Spotify não é afetada.")) return;
    await fetch("/api/me", { method: "DELETE" });
    window.location.assign(new URL("/", window.location.origin)); // recarrega tudo: sem sessão
  };

  if (error)
    return (
      <div className="mx-auto max-w-3xl px-6 py-16">
        <div role="alert" className="panel !border-coral/40 p-5 text-sm">
          <strong className="text-coral">Ops:</strong> {error}
        </div>
      </div>
    );
  if (!data)
    return (
      <div className="mx-auto grid min-h-[60vh] max-w-3xl place-items-center px-6">
        <p className="kicker animate-pulse text-xl text-lilac">Carregando…</p>
      </div>
    );
  const s = data.settings;
  const entries = Object.entries(data.info);

  return (
    <div className="mx-auto w-full max-w-3xl px-6 pb-32 pt-6">
      <header className="rise">
        <p className="kicker text-lg text-lilac">Ajustes</p>
        <h1 className="display mt-2 text-[clamp(2.4rem,5.4vw,4.6rem)]">Configurações</h1>
        <p className="mt-3 text-white/70">
          Tudo começa no automático: o site aprende sozinho, devagar. Se você mexer, ele respeita sua escolha (e só se ajusta bem de leve). Com o cadeado, ninguém mexe.
          {savedAt && <span className="ml-2 inline-flex items-center gap-1 rounded-full bg-lilac/15 px-2.5 py-0.5 text-xs font-bold text-lilac">✓ salvo</span>}
        </p>
      </header>

      <Section title="Seu perfil">
        <ol>
          {entries.map(([key, info], i) => {
            const sc = s.scalars[key];
            const eff = data.effective[key];
            return (
              <li key={key} className={`border-t border-white/70 py-5 ${i === entries.length - 1 ? "border-b" : ""}`}>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <span className="flex items-baseline gap-4">
                    <span className="w-4 text-right font-bold text-white/60">{i + 1}</span>
                    <span className="kicker text-[1.15rem]">{info.label}</span>
                  </span>
                  <div className="flex items-center gap-2">
                    <span className="display-num mr-2 text-3xl text-lilac">{Math.round(eff * 100)}</span>
                    {sc.mode !== "auto" && (
                      <button className="chip !py-1.5 !text-xs" onClick={() => patch({ scalars: { [key]: { mode: "auto" } } })}>
                        Voltar ao automático
                      </button>
                    )}
                    <button
                      className="chip inline-flex items-center gap-1.5 !py-1.5 !text-xs"
                      aria-pressed={sc.mode === "locked"}
                      onClick={() => patch({ scalars: { [key]: { mode: sc.mode === "locked" ? "manual" : "locked", value: eff } } })}
                      title="Travar este valor"
                    >
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden>
                        <rect x="5" y="11" width="14" height="10" rx="2" />
                        <path d={sc.mode === "locked" ? "M8 11V8a4 4 0 0 1 8 0v3" : "M8 11V8a4 4 0 0 1 7.6-1.7"} />
                      </svg>
                      {sc.mode === "locked" ? "travado" : "travar"}
                    </button>
                  </div>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  defaultValue={Math.round(eff * 100)}
                  key={`${key}-${sc.mode}-${Math.round(eff * 100)}`}
                  onMouseUp={(e) => patch({ scalars: { [key]: { value: Number((e.target as HTMLInputElement).value) / 100 } } })}
                  onKeyUp={(e) => patch({ scalars: { [key]: { value: Number((e.target as HTMLInputElement).value) / 100 } } })}
                  onTouchEnd={(e) => patch({ scalars: { [key]: { value: Number((e.target as HTMLInputElement).value) / 100 } } })}
                  disabled={sc.mode === "locked"}
                  className="mt-4 w-full"
                  aria-label={info.label}
                />
                <div className="mt-1.5 flex justify-between gap-3 text-xs text-white/50">
                  <span>{info.left}</span>
                  <span className="text-center font-semibold text-white/80">
                    {sc.mode === "auto" ? `Aprendemos: ${Math.round(sc.learned * 100)}%` : `Você: ${Math.round(sc.value * 100)}% · o site acha ${Math.round(sc.learned * 100)}%`}
                  </span>
                  <span className="text-right">{info.right}</span>
                </div>
              </li>
            );
          })}
        </ol>
      </Section>

      <Section title="Filtros">
        <div className="panel divide-y divide-white/10 p-0">
          <Row title="Nunca recomendar estes artistas">
            <TagInput values={s.excludedArtists} value={artist} setValue={setArtist} placeholder="Nome do artista + Enter" onChange={(v) => patch({ excludedArtists: v })} />
          </Row>
          <Row title="Nunca recomendar estes gêneros">
            <TagInput values={s.excludedTags} value={tag} setValue={setTag} placeholder="ex.: sertanejo, trap, k-pop + Enter" onChange={(v) => patch({ excludedTags: v })} />
          </Row>
          <Row title="Idiomas" sub="Nenhum marcado = qualquer idioma.">
            <div className="flex flex-wrap gap-2">
              {LANGS.map(([id, label]) => {
                const on = s.languages.includes(id);
                return (
                  <button key={id} className="chip" aria-pressed={on} onClick={() => patch({ languages: on ? s.languages.filter((l) => l !== id) : [...s.languages, id] })}>
                    {label}
                  </button>
                );
              })}
            </div>
          </Row>
          <label className="flex items-center justify-between gap-4 p-5">
            <span>
              <span className="block font-semibold">Esconder música provavelmente feita por IA</span>
              <span className="text-sm text-white/55">Artistas fantasmas e faixas geradas para encher playlist.</span>
            </span>
            <input type="checkbox" role="switch" checked={s.aiFilter} onChange={(e) => patch({ aiFilter: e.target.checked })} className="switch" />
          </label>
          <label className="flex items-center justify-between gap-4 p-5">
            <span className="font-semibold">Máximo de músicas do mesmo artista por lista</span>
            <select value={s.maxPerArtist} onChange={(e) => patch({ maxPerArtist: Number(e.target.value) })} className="field !w-24 !py-2">
              {[1, 2, 3, 4, 5].map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </label>
        </div>
      </Section>

      <Section title="O que conta como seu gosto" sub="Desligue o que não representa você (ex.: playlist de festa da família). O modelo é refeito na hora.">
        <div className="panel divide-y divide-white/10 p-0">
          {SOURCES.map(([k, label]) => (
            <label key={k} className="flex items-center justify-between gap-4 px-5 py-4">
              <span className="font-semibold">{label}</span>
              <input type="checkbox" role="switch" checked={s.sources[k]} onChange={(e) => patch({ sources: { [k]: e.target.checked } })} className="switch" />
            </label>
          ))}
          {s.sources.playlists && me && me.playlists.length > 0 && (
            <div className="p-5">
              <div className="mb-3 text-sm text-white/55">Ignorar playlists específicas:</div>
              <div className="flex flex-wrap gap-2">
                {me.playlists.map((p) => {
                  const off = s.sources.excludedPlaylists.includes(p.id);
                  return (
                    <button
                      key={p.id}
                      className="chip"
                      aria-pressed={off}
                      onClick={() => patch({ sources: { excludedPlaylists: off ? s.sources.excludedPlaylists.filter((x) => x !== p.id) : [...s.sources.excludedPlaylists, p.id] } })}
                    >
                      {off ? "✕ " : ""}
                      {p.name}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </Section>

      <Section id="semanal" title="Playlist semanal" sub="Sem precisar abrir o site: toda semana chegam novidades no seu Spotify, e o que você faz com elas lá ensina o modelo.">
        <WeeklyPlaylist />
      </Section>

      <Section id="historico" title="Histórico completo" sub="Anos de reproduções em vez das últimas 50: o modelo fica bem mais certeiro e nada que você já ouviu volta como novidade.">
        <HistoryUpload />
      </Section>

      <Section title="Seus dados">
        <div className="panel flex flex-wrap items-center justify-between gap-4 !border-coral/30 p-5">
          <p className="text-sm text-white/60">Apaga seu modelo, sinais, dossiê e histórico importado deste site.</p>
          <button className="btn btn-ghost !border-coral/40 !text-coral" onClick={deleteAll}>
            Apagar meus dados
          </button>
        </div>
      </Section>
    </div>
  );
}

function Section({ id, title, sub, children }: { id?: string; title: string; sub?: string; children: React.ReactNode }) {
  return (
    <section id={id} className="rise mt-14 scroll-mt-24">
      <h2 className="kicker text-xl text-lilac md:text-2xl">{title}</h2>
      {sub && <p className="mt-1 text-sm text-white/55">{sub}</p>}
      <div className="mt-5">{children}</div>
    </section>
  );
}

function Row({ title, sub, children }: { title: string; sub?: string; children: React.ReactNode }) {
  return (
    <div className="p-5">
      <div className="font-semibold">{title}</div>
      {sub && <p className="mt-0.5 text-sm text-white/55">{sub}</p>}
      <div className="mt-3">{children}</div>
    </div>
  );
}

function TagInput({ values, value, setValue, placeholder, onChange }: { values: string[]; value: string; setValue: (v: string) => void; placeholder: string; onChange: (v: string[]) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {values.map((v) => (
        <button key={v} className="chip" onClick={() => onChange(values.filter((x) => x !== v))} aria-label={`Remover ${v}`}>
          {v} ✕
        </button>
      ))}
      <input
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && value.trim()) {
            onChange([...values, value.trim()]);
            setValue("");
          }
        }}
        placeholder={placeholder}
        className="field min-w-48 flex-1 !rounded-full !py-2 text-sm"
      />
    </div>
  );
}
