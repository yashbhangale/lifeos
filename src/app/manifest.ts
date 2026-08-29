import type { MetadataRoute } from "next";

/**
 * Web app manifest. A route rather than a static file so Next handles the
 * content type, and so the values stay in TypeScript alongside the app.
 *
 * `display: standalone` is what makes the Android install look like an app.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Personal OS",
    short_name: "Personal OS",
    description: "Your schedule, tasks, goals, journal and health in one place.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#161616",
    theme_color: "#161616",
    icons: [
      {
        src: "/icons/icon.svg",
        sizes: "any",
        type: "image/svg+xml",
      },
      {
        src: "/icons/icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/maskable-512.png",
        sizes: "512x512",
        type: "image/png",
        // Lets Android crop to its own shape without clipping the glyph.
        purpose: "maskable",
      },
    ],
    shortcuts: [
      { name: "Tasks", url: "/tasks" },
      { name: "Journal", url: "/journal" },
      { name: "Ask AI", url: "/ai" },
    ],
  };
}
