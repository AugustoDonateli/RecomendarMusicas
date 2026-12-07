import type { Metadata } from "next";
import { DailyPack } from "@/components/DailyPack";

export const metadata: Metadata = { title: "Pacote do dia" };

export default function PackPage() {
  return <DailyPack />;
}
