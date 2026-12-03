import type { Metadata } from "next";
import { Discover } from "@/components/Discover";

export const metadata: Metadata = { title: "Descobrir" };

export default function DiscoverPage() {
  return <Discover />;
}
