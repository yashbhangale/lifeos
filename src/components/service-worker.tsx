"use client";

import { useEffect } from "react";

/**
 * Registers the service worker. Client-side and effect-only — the PWA is
 * additive, so if registration fails the app carries on unchanged.
 *
 * Skipped in development: a cached service worker fighting the dev server's hot
 * reload is a debugging trap with no upside.
 */
export function ServiceWorkerRegistrar() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production") return;
    if (!("serviceWorker" in navigator)) return;

    const register = () => {
      navigator.serviceWorker.register("/sw.js").catch(() => {
        // Not fatal — the app works fine without offline support.
      });
    };

    // Wait for load so registration doesn't compete with first paint.
    if (document.readyState === "complete") register();
    else window.addEventListener("load", register, { once: true });

    return () => window.removeEventListener("load", register);
  }, []);

  return null;
}
