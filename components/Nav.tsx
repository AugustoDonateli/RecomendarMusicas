"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Wordmark } from "@/components/Mark";
import { refreshMe } from "@/components/progress/Engine";
import { ProgressPill } from "@/components/progress/ProgressUi";
import { useProgress } from "@/components/progress/store";

const LINKS = [
  { href: "/descobrir", label: "Descobrir" },
  { href: "/dna", label: "Seu DNA" },
  { href: "/precisao", label: "Precisão" },
  { href: "/configuracoes", label: "Ajustes" },
];

export function Nav() {
  const path = usePathname();
  const me = useProgress((s) => s.me);
  // A cada troca de página, confere de novo (e o servidor aproveita para ler os sinais do Spotify).
  // A primeira leitura fica com o motor de progresso, que já busca isso ao abrir o site.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (path !== "/") refreshMe();
  }, [path]);

  // A página inicial é uma story em tela cheia, com a própria barra.
  if (path === "/") return null;

  return (
    <header data-chrome className="sticky top-0 z-30 w-full border-b border-white/[0.06] bg-[#1c1c1cb8] backdrop-blur-xl">
      <div className="mx-auto flex h-16 max-w-6xl items-center gap-6 px-5 md:h-20 md:px-6">
        <Link href={me ? "/descobrir" : "/"} aria-label="garimpo, início" className="-my-2 py-2 text-[#f8f8f8]">
          <Wordmark height={28} />
        </Link>
        {me && <NavLinks path={path} className="mx-auto hidden md:flex" />}
        <div className="ml-auto flex items-center gap-3 text-sm">
          {me && <ProgressPill />}
          {me ? (
            <>
              {me.image ? (
                <img src={me.image} alt="" className="h-9 w-9 rounded-full object-cover ring-2 ring-white/10" />
              ) : (
                <span className="mark grid h-9 w-9 place-items-center rounded-full text-sm font-bold text-black">{me.name.slice(0, 1).toUpperCase()}</span>
              )}
              <span className="hidden font-medium text-white/80 lg:inline">{me.name}</span>
              <form action="/api/auth/logout" method="post">
                <button className="icon-btn !h-9 !w-9" aria-label="Sair" title="Sair">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                    <path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l5-5-5-5M15 12H4" />
                  </svg>
                </button>
              </form>
            </>
          ) : (
            <a href="/api/auth/login" className="pill !px-5 !py-2.5">
              Entrar com Spotify
            </a>
          )}
        </div>
      </div>
      {/* No celular, os links ganham uma linha só deles. */}
      {me && (
        <div className="px-4 pb-2 md:hidden">
          <NavLinks path={path} className="flex w-full justify-between" />
        </div>
      )}
    </header>
  );
}

/** Abas com uma pílula branca que desliza até a aba escolhida. */
function NavLinks({ path, className = "" }: { path: string; className?: string }) {
  // A pílula já sai andando no clique, sem esperar a página nova carregar.
  const [picked, setPicked] = useState(path);
  const [seenPath, setSeenPath] = useState(path);
  if (seenPath !== path) {
    setSeenPath(path);
    setPicked(path);
  }
  const navRef = useRef<HTMLElement>(null);
  const pillRef = useRef<HTMLSpanElement>(null);
  const placed = useRef(false);

  useLayoutEffect(() => {
    const nav = navRef.current;
    const pill = pillRef.current;
    if (!nav || !pill) return;
    const place = (animate: boolean) => {
      const a = nav.querySelector<HTMLElement>("[data-active]");
      if (!a || !a.offsetWidth) {
        pill.style.opacity = "0";
        return;
      }
      pill.style.transition = animate ? "" : "none";
      pill.style.opacity = "1";
      pill.style.transform = `translateX(${a.offsetLeft}px)`;
      pill.style.width = `${a.offsetWidth}px`;
    };
    place(placed.current);
    placed.current = true;
    const ro = new ResizeObserver(() => place(false));
    ro.observe(nav);
    return () => ro.disconnect();
  }, [picked]);

  return (
    <nav ref={navRef} aria-label="Principal" className={`relative items-center gap-1 rounded-full border border-white/10 bg-[#161616cc] p-1 backdrop-blur-xl ${className}`}>
      <span ref={pillRef} aria-hidden className="absolute bottom-1 left-0 top-1 rounded-full bg-white opacity-0 transition-[transform,width] duration-500 ease-[cubic-bezier(0.16,1,0.3,1)]" />
      {LINKS.map((l) => {
        const active = picked.startsWith(l.href);
        return (
          <Link
            key={l.href}
            href={l.href}
            onClick={() => setPicked(l.href)}
            data-active={active || undefined}
            aria-current={path.startsWith(l.href) ? "page" : undefined}
            className={`relative z-10 flex-1 whitespace-nowrap rounded-full px-3 py-2 text-center text-sm font-semibold transition-colors duration-300 md:flex-none md:px-4 ${active ? "text-black" : "text-white/70 hover:text-white"}`}
          >
            {l.label}
          </Link>
        );
      })}
    </nav>
  );
}
