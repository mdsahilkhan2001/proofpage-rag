import path from "node:path";
import type { NextConfig } from "next";

const apiUrl = process.env["API_URL"] ?? "http://localhost:4000";
const dev = process.env.NODE_ENV === "development";

const csp = [
  "default-src 'self'",
  // Next.js adds small inline scripts. Development also needs eval for live reload.
  `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  // No outside images: a remote image address could carry document text away.
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  `connect-src 'self'${dev ? " ws:" : ""}`,
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

export default {
  output: "standalone",
  outputFileTracingRoot: path.join(import.meta.dirname, "../.."),
  turbopack: { root: path.join(import.meta.dirname, "../..") },
  transpilePackages: ["@proofpage/shared"],
  poweredByHeader: false,
  // The browser only ever talks to this address, so the login cookie stays first-party.
  rewrites: () => Promise.resolve([{ source: "/api/:path*", destination: `${apiUrl}/api/:path*` }]),
  experimental: {
    // Checking an answer can take longer than the default of 30 seconds.
    proxyTimeout: 180_000,
    // Next.js silently cuts request bodies at 10 MB. The API enforces the real upload
    // limit and explains it, so this only has to be above its highest setting (50 MB).
    proxyClientMaxBodySize: "60mb",
  },
  headers: () =>
    Promise.resolve([
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: csp },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "same-origin" },
        ],
      },
    ]),
} satisfies NextConfig;
