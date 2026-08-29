import type { Metadata, Viewport } from "next";
import { Bricolage_Grotesque, IBM_Plex_Mono, Inter } from "next/font/google";
import { currentUser } from "@/lib/auth";
import { ServiceWorkerRegistrar } from "@/components/service-worker";
import "./globals.css";

/**
 * Three roles, three faces.
 *
 * Bricolage Grotesque sets headings and the big figures — its slightly
 * irregular widths give the app a voice a UI grotesque can't. Inter runs the
 * prose. Plex Mono carries anything the app *measured* rather than wrote:
 * times, counts, labels, axes. Keeping that split strict is what makes a
 * number look like a reading.
 */
const bodyFace = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

const displayFace = Bricolage_Grotesque({
  subsets: ["latin"],
  variable: "--font-bricolage",
  display: "swap",
});

const monoFace = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-plex-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Personal OS",
  description: "Your schedule, tasks, goals, journal and health in one place.",
  manifest: "/manifest.webmanifest",
  icons: { icon: "/icons/icon.svg", apple: "/icons/icon.svg" },
  appleWebApp: { capable: true, statusBarStyle: "default", title: "Personal OS" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  // Matches --background in globals.css so the browser chrome blends in.
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#161616" },
  ],
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // One DB read to pick the theme; returns null on /signin, which is fine.
  const user = await currentUser().catch(() => null);
  const theme = user?.settings.theme ?? "system";

  return (
    <html
      lang="en"
      className={[
        bodyFace.variable,
        displayFace.variable,
        monoFace.variable,
        theme === "dark" ? "dark" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      suppressHydrationWarning
    >
      <head>
        {theme === "system" && (
          // Applies the OS preference before first paint to avoid a light flash.
          <script
            dangerouslySetInnerHTML={{
              __html:
                "try{if(matchMedia('(prefers-color-scheme:dark)').matches)" +
                "document.documentElement.classList.add('dark')}catch(e){}",
            }}
          />
        )}
      </head>
      <body className="font-sans antialiased">
        {children}
        <ServiceWorkerRegistrar />
      </body>
    </html>
  );
}
