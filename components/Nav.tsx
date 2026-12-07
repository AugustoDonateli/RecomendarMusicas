"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Wordmark } from "@/components/Mark";

const LINKS = [
  { href: "/descobrir", label: "Descobrir" },
  { href: "/dna", label: "Seu DNA" },
  { href: "/precisao", label: "Precisão" },
  { href: "/configuracoes", label: "Ajustes" },
];

export function Nav() {
  const path = usePathname();
  const [me, setMe] = useState<{ name: string; image: string | null } | null>(null);

  useEffect(() => {
    if (path === "/") return;
    fetch("/api/me", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d?.user && setMe({ name: d.user.name, image: d.user.image }))
      .catch(() => {});
  }, [path]);

  // A página inicial é uma story em tela cheia, com a própria barra.
  if (path === "/") return null;

  return (
    <header data-chrome className="sticky top-0 z-30 w-full border-b border-white/[0.06] bg-[#181818b8] backdrop-blur-xl">
      <div className="mx-auto flex h-16 max-w-6xl items-center gap-6 px-5 md:h-20 md:px-6">
        <Link href={me ? "/descobrir" : "/"} aria-label="garimpo, início" className="-my-2 py-2 text-[#f8f8f8]">
          <Wordmark height={28} />
        </Link>
        {me && <NavLinks path={path} className="mx-auto hidden md:flex" />}
        <div className="ml-auto flex items-center gap-3 text-sm">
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

function NavLinks({ path, className = "" }: { path: string; className?: string }) {
  return (
    <nav aria-label="Principal" className={`items-center gap-1 rounded-full border border-white/10 bg-[#161616cc] p-1 backdrop-blur-xl ${className}`}>
      {LINKS.map((l) => {
        const active = path.startsWith(l.href);
        return (
          <Link
            key={l.href}
            href={l.href}
            aria-current={active ? "page" : undefined}
            className={`flex-1 whitespace-nowrap rounded-full px-3 py-2 text-center text-sm font-semibold transition-colors md:flex-none md:px-4 ${active ? "bg-white text-black" : "text-white/70 hover:text-white"}`}
          >
            {l.label}
          </Link>
        );
      })}
    </nav>
  );
}
