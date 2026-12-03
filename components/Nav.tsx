"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

const LINKS = [
  { href: "/descobrir", label: "Descobrir" },
  { href: "/dna", label: "Seu DNA" },
  { href: "/precisao", label: "Precisão" },
  { href: "/configuracoes", label: "Configurações" },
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

  return (
    <header className="w-full border-b border-line/60 bg-background/80 backdrop-blur sticky top-0 z-30">
      <div className="max-w-6xl mx-auto px-6 h-16 flex items-center gap-8">
        <Link href={me ? "/descobrir" : "/"} className="font-semibold tracking-tight text-lg">
          Recomendar<span className="text-accent">Músicas</span>
        </Link>
        {me && (
          <nav className="flex gap-1 text-sm">
            {LINKS.map((l) => (
              <Link
                key={l.href}
                href={l.href}
                className={`px-3 py-1.5 rounded-full transition-colors ${path.startsWith(l.href) ? "bg-surface-2 text-foreground" : "text-muted hover:text-foreground"}`}
              >
                {l.label}
              </Link>
            ))}
          </nav>
        )}
        <div className="ml-auto flex items-center gap-3 text-sm">
          {me ? (
            <>
              {me.image && <img src={me.image} alt="" className="w-8 h-8 rounded-full object-cover" />}
              <span className="text-muted hidden md:inline">{me.name}</span>
              <form action="/api/auth/logout" method="post">
                <button className="text-muted hover:text-foreground">Sair</button>
              </form>
            </>
          ) : (
            path !== "/" && (
              <a href="/api/auth/login" className="btn btn-primary !py-1.5">
                Entrar com Spotify
              </a>
            )
          )}
        </div>
      </div>
    </header>
  );
}
