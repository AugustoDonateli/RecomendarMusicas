import type { Metadata, Viewport } from "next";
import { Archivo, Figtree } from "next/font/google";
import { Nav } from "@/components/Nav";
import { BackdropProvider } from "@/components/fx/Backdrop";
import { env } from "@/lib/env";
import "./globals.css";

// Títulos: grotesca larga e pesada (eixo de largura do Archivo). Texto: Figtree.
const display = Archivo({ variable: "--font-display", subsets: ["latin"], axes: ["wdth"] });
const body = Figtree({ variable: "--font-body", subsets: ["latin"] });

const DESCRIPTION = "No meio de milhões de músicas, ele garimpa as que são a sua cara. Recomendações que aprendem com você e vão direto pro Spotify.";

export const metadata: Metadata = {
  metadataBase: new URL(env.appUrl()),
  title: { default: "garimpo", template: "%s · garimpo" },
  description: DESCRIPTION,
  applicationName: "garimpo",
  openGraph: { title: "garimpo", description: DESCRIPTION, siteName: "garimpo", locale: "pt_BR", type: "website" },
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
