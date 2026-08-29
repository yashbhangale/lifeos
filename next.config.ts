import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Prisma's query engine is a native binary — keep it out of the bundler.
  serverExternalPackages: ["@prisma/client"],
  // Emits .next/standalone with a minimal node_modules, which is what the
  // Dockerfile copies. Harmless for `npm run dev` / plain `npm start`.
  output: "standalone",
  images: {
    // Google profile pictures.
    remotePatterns: [{ protocol: "https", hostname: "lh3.googleusercontent.com" }],
  },
};

export default nextConfig;
