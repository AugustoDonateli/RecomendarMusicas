"use client";

import { useEffect, useState } from "react";
import { getJson, sendJson, type Me } from "@/components/client";

type Mode = "auto" | "manual" | "locked";
type Scalar = { mode: Mode; value: number; learned: number; evidence: number };
type Settings = {
  scalars: Record<string, Scalar>;
  excludedArtists: string[];
  excludedTags: string[];
  languages: string[];
  aiFilter: boolean;
  maxPerArtist: number;
  sources: { top_short: boolean; top_medium: boolean; top_long: boolean; saved: boolean; recent: boolean; playlists: boolean; excludedPlaylists: string[] };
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
];

export function SettingsView() {
  const [data, setData] = useState<Resp | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [artist, setArtist] = useState("");
  const [tag, setTag] = useState("");

  useEffect(() => {
    getJson<Resp>("/api/settings").then(setData).catch((e) => setError(e.message));
    getJson<Me>("/api/me").then(setMe).catch(() => {});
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

  if (error) return <div className="py-10 text-div-neg">{error}</div>;
  if (!data) return <div className="py-10 text-muted">Carregando…</div>;
  const s = data.settings;

  return (
    <div className="py-10 space-y-8 max-w-3xl">
      <header>
        <h1 className="text-3xl font-bold tracking-tight">Configurações</h1>
        <p className="text-muted mt-1">
          Tudo começa no automático: o site aprende sozinho, devagar. Se você mexer, ele respeita sua escolha (e só se ajusta bem de leve). Com o cadeado, ninguém mexe.
          {savedAt && <span className="text-accent"> · salvo</span>}
        </p>
      </header>

      <section className="card p-6 space-y-7">
        <h2 className="text-xl font-semibold">Seu perfil</h2>
        {Object.entries(data.info).map(([key, info]) => {
          const sc = s.scalars[key];
          const eff = data.effective[key];
          return (
            <div key={key}>
              <div className="flex items-center justify-between gap-4 mb-2">
                <span className="font-medium">{info.label}</span>
                <div className="flex items-center gap-2 text-xs">
                  {sc.mode !== "auto" && (
                    <button className="chip !py-1 !text-xs" onClick={() => patch({ scalars: { [key]: { mode: "auto" } } })}>
                      Voltar ao automático
                    </button>
                  )}
                  <button
                    className="chip !py-1 !text-xs"
                    aria-pressed={sc.mode === "locked"}
                    onClick={() => patch({ scalars: { [key]: { mode: sc.mode === "locked" ? "manual" : "locked", value: eff } } })}
                    title="Travar este valor"
                  >
                    {sc.mode === "locked" ? "🔒 travado" : "🔓 travar"}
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
                className="w-full"
                aria-label={info.label}
              />
              <div className="flex justify-between text-xs text-muted mt-1">
                <span>{info.left}</span>
                <span className="text-foreground/80">
                  {sc.mode === "auto" ? `Aprendemos: ${Math.round(sc.learned * 100)}%` : `Você: ${Math.round(sc.value * 100)}% · o site acha ${Math.round(sc.learned * 100)}%`}
                </span>
                <span>{info.right}</span>
              </div>
            </div>
          );
        })}
      </section>

      <section className="card p-6 space-y-6">
        <h2 className="text-xl font-semibold">Filtros</h2>
        <div>
          <div className="font-medium mb-2">Nunca recomendar estes artistas</div>
          <TagInput
            values={s.excludedArtists}
            value={artist}
            setValue={setArtist}
            placeholder="Nome do artista + Enter"
            onChange={(v) => patch({ excludedArtists: v })}
          />
        </div>
        <div>
          <div className="font-medium mb-2">Nunca recomendar estes gêneros</div>
          <TagInput values={s.excludedTags} value={tag} setValue={setTag} placeholder="ex.: sertanejo, trap, k-pop + Enter" onChange={(v) => patch({ excludedTags: v })} />
        </div>
        <div>
          <div className="font-medium mb-2">Idiomas</div>
          <p className="text-sm text-muted mb-3">Nenhum marcado = qualquer idioma.</p>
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
        </div>
        <label className="flex items-center justify-between gap-4">
          <span>
            <span className="font-medium block">Esconder música provavelmente feita por IA</span>
            <span className="text-sm text-muted">Artistas fantasmas e faixas geradas para encher playlist.</span>
          </span>
          <input type="checkbox" checked={s.aiFilter} onChange={(e) => patch({ aiFilter: e.target.checked })} className="w-5 h-5 accent-[var(--accent)]" />
        </label>
        <label className="flex items-center justify-between gap-4">
          <span className="font-medium">Máximo de músicas do mesmo artista por lista</span>
          <select value={s.maxPerArtist} onChange={(e) => patch({ maxPerArtist: Number(e.target.value) })} className="bg-surface-2 border border-line rounded-lg px-3 py-1.5">
            {[1, 2, 3, 4, 5].map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
      </section>

      <section className="card p-6 space-y-4">
        <h2 className="text-xl font-semibold">O que conta como seu gosto</h2>
        <p className="text-sm text-muted">Desligue o que não representa você (ex.: playlist de festa da família). O modelo é refeito na hora.</p>
        {SOURCES.map(([k, label]) => (
          <label key={k} className="flex items-center justify-between">
            <span>{label}</span>
            <input type="checkbox" checked={s.sources[k]} onChange={(e) => patch({ sources: { [k]: e.target.checked } })} className="w-5 h-5 accent-[var(--accent)]" />
          </label>
        ))}
        {s.sources.playlists && me && me.playlists.length > 0 && (
          <div className="pt-2">
            <div className="text-sm text-muted mb-2">Ignorar playlists específicas:</div>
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
      </section>

      <section className="card p-6 border-div-neg/30">
        <h2 className="text-xl font-semibold">Seus dados</h2>
        <p className="text-sm text-muted mt-1 mb-4">Apaga seu modelo, sinais, dossiê e histórico importado deste site.</p>
        <button className="btn btn-ghost !text-div-neg" onClick={deleteAll}>
          Apagar meus dados
        </button>
      </section>
    </div>
  );
}

function TagInput({ values, value, setValue, placeholder, onChange }: { values: string[]; value: string; setValue: (v: string) => void; placeholder: string; onChange: (v: string[]) => void }) {
  return (
    <div className="flex flex-wrap gap-2 items-center">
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
        className="bg-surface-2 border border-line rounded-full px-4 py-1.5 text-sm flex-1 min-w-48"
      />
    </div>
  );
}
