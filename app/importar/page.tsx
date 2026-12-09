import type { Metadata } from "next";
import { WaitingRoom } from "@/components/WaitingRoom";

export const metadata: Metadata = { title: "Sua biblioteca" };

export default function ImportPage() {
  return <WaitingRoom />;
}
