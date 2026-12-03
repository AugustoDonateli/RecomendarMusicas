import type { Metadata } from "next";
import { Onboarding } from "@/components/Onboarding";

export const metadata: Metadata = { title: "Analisando sua música" };

export default function ImportPage() {
  return <Onboarding />;
}
