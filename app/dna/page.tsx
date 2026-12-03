import type { Metadata } from "next";
import { DnaView } from "@/components/DnaView";

export const metadata: Metadata = { title: "Seu DNA musical" };

export default function DnaPage() {
  return <DnaView />;
}
