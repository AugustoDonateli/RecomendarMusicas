import type { Metadata } from "next";
import { Swipe } from "@/components/Swipe";

export const metadata: Metadata = { title: "Deslizar" };

export default function SwipePage() {
  return <Swipe />;
}
