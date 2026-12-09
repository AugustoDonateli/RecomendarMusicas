import type { Metadata, Viewport } from "next";
import { Figtree, Mona_Sans } from "next/font/google";
import { Nav } from "@/components/Nav";
import { BackdropProvider } from "@/components/fx/Backdrop";
import { ProgressEngine } from "@/components/progress/Engine";
import { Toaster } from "@/components/progress/ProgressUi";
import { env } from "@/lib/env";
import "./globals.css";

// Títulos: Mona Sans no corte largo (eixo wdth), a grátis mais parecida com a letra da referência:
// pesada, compacta no espaçamento e com números redondos. Texto corrido: Figtree.
const display = Mona_Sans({ variable: "--font-display", subsets: ["latin"], axes: ["wdth"] });
const body = Figtree({ variable: "--font-body", subsets: ["latin"] });

const DESCRIPTION = "No meio de milhões de músicas, ele garimpa as que são a sua cara. Recomendações que aprendem com você e vão direto pro Spotify.";

export const metadata: Metadata = {
  metadataBase: new URL(env.appUrl()),
  title: { default: "garimpo", template: "%s · garimpo" },
  description: DESCRIPTION,
  applicationName: "garimpo",
  openGraph: { title: "garimpo", description: DESCRIPTION, siteName: "garimpo", locale: "pt_BR", type: "website" },
};

export const viewport: Viewport = { themeColor: "#1c1c1c" };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="pt-BR" className={`${display.variable} ${body.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col overflow-x-hidden">
        <BackdropProvider>
          <ProgressEngine />
          <Nav />
          <main className="flex-1 w-full">{children}</main>
          <Toaster />
        </BackdropProvider>
      </body>
    </html>
  );
}
