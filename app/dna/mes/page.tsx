import type { Metadata } from "next";
import { Suspense } from "react";
import { MonthStory } from "@/components/MonthStory";

export const metadata: Metadata = { title: "Retrospectiva do mês" };

export default function MonthPage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto grid min-h-[60vh] max-w-3xl place-items-center px-6">
          <p className="kicker animate-pulse text-xl text-lilac">Juntando o seu mês…</p>
        </div>
      }
    >
      <MonthStory />
    </Suspense>
  );
}
