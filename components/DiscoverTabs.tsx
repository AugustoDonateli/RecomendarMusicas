import Link from "next/link";

const TABS = [
  { href: "/descobrir", label: "Lista" },
  { href: "/descobrir/deslizar", label: "Deslizar" },
  { href: "/descobrir/pacote", label: "Pacote do dia" },
];

/** As três formas de descobrir: lista completa, deslizar e pacote do dia. */
export function DiscoverTabs({ current }: { current: string }) {
  return (
    <nav aria-label="Formas de descobrir" className="rise mb-8 flex flex-wrap gap-2">
      {TABS.map((t) => (
        <Link key={t.href} href={t.href} className="chip" aria-current={t.href === current ? "page" : undefined} aria-pressed={t.href === current}>
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
