import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Doclyn Hospital Information System",
    short_name: "Doclyn",
    description: "Système hospitalier intégré pour patients, soins, pharmacie, laboratoire, chirurgie, facturation et reporting.",
    start_url: "/fr/overview",
    scope: "/",
    display: "standalone",
    orientation: "any",
    background_color: "#f8fafc",
    theme_color: "#1d4ed8",
    categories: ["medical", "health", "productivity"],
    icons: [
      { src: "/images/doclyn-icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/images/doclyn-icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/images/doclyn-icon-192.png", sizes: "192x192", type: "image/png", purpose: "maskable" },
      { src: "/images/doclyn-icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
