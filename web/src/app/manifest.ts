import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Titian",
    short_name: "Titian",
    description: "Get USDC with the bank app you already use",
    start_url: "/",
    display: "standalone",
    background_color: "#d5dbdc",
    theme_color: "#151716",
    icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml" }],
  };
}
