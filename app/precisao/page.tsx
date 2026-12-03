import type { Metadata } from "next";
import { PrecisionView } from "@/components/PrecisionView";

export const metadata: Metadata = { title: "Precisão" };

export default function PrecisionPage() {
  return <PrecisionView />;
}
