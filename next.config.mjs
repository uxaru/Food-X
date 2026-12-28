import { fileURLToPath } from "node:url";
import { dirname } from "node:path";

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Pin the workspace root so Next doesn't mis-detect it from a stray
  // lockfile higher up the tree (e.g. ~/package-lock.json).
  turbopack: {
    root: dirname(fileURLToPath(import.meta.url)),
  },
  // Standalone output produces a self-contained Node.js server in
  // .next/standalone that we can upload to Hostinger's Managed Node.js.
  output: "standalone",
  experimental: {
    // Hostinger's build box caps threads; Next otherwise spawns one worker per
    // detected core (63) while collecting page data and aborts with EAGAIN.
    cpus: 4,
    serverActions: {
      allowedOrigins: ["localhost:3000"],
    },
  },
};

export default nextConfig;
