import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  // O decodificador de MP3 (WebAssembly) do "ouvido" roda direto do node_modules, sem empacotar.
  serverExternalPackages: ["mpg123-decoder"],
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
