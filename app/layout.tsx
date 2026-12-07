import type { Metadata, Viewport } from "next";
import { Archivo, Figtree } from "next/font/google";
import { Nav } from "@/components/Nav";
import { BackdropProvider } from "@/components/fx/Backdrop";
import "./globals.css";

// Títulos: grotesca larga e pesada (eixo de largura do Archivo). Texto: Figtree.
const display = Archivo({ variable: "--font-display", subsets: ["latin"], axes: ["wdth"] });
const body = Figtree({ variable: "--font-body", subsets: ["latin"] });

export const metadata: Metadata = {
  title: { default: "RecomendarMúsicas", template: "%s · RecomendarMúsicas" },
  description: "Recomendações de música com precisão absurda, que aprendem com você — e exportam direto pro Spotify.",
};

export const viewport: Viewport = { themeColor: "#181818" };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="pt-BR" className={`${display.variable} ${body.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col overflow-x-hidden">
        <BackdropProvider>
          <Nav />
          <main className="flex-1 w-full">{children}</main>
        </BackdropProvider>
      </body>
    </html>
  );
}
