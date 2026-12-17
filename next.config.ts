import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: ["@olaine/database"],
  // Development only: hosts (comma-separated) that may open the dev server, e.g. a phone on the same Wi-Fi.
  allowedDevOrigins: process.env.DEV_ALLOWED_ORIGINS?.split(",").map((host) => host.trim()).filter(Boolean),
  async redirects() {
    return [
      { source: "/trenini", destination: "/kalendars", permanent: true },
      // Event pages moved; shared links and search engines still hold the old address.
      { source: "/notikumi/:slug", destination: "/pasakumi/:slug", permanent: true },
    ];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        ],
      },
      {
        // /admin itself and everything below. Only its own pages may frame it (the page preview does).
        source: "/admin/:path*",
        headers: [
          { key: "Content-Security-Policy", value: "frame-ancestors 'self'" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
        ],
      },
      {
        source: "/:path*",
        has: [{ type: "host", value: "test.afaolaine.lv" }],
        headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }],
      },
    ];
  },
  experimental: {
    // Shared hosting has a tight process-memory limit. This caps page-data
    // collection as well as static generation to one worker; the batch-size
    // setting below only affects the latter phase.
    cpus: 1,
    // Same memory profile as FK Olaine's build, which passes while both sites run: the two sites share the
    // account's memory (3 GB now), and without these the AFA build was killed (SIGKILL) whenever FK was also running.
    webpackMemoryOptimizations: true,
    // Keep compiler isolation when the hosting profile customizes Webpack.
    webpackBuildWorker: true,
    staticGenerationMaxConcurrency: 1,
    serverActions: {
      // Matches the 5MB cap enforced in src/lib/uploads.ts for photo
      // uploads — Next's own default (1MB) would reject the request
      // before our validation even runs.
      bodySizeLimit: "6mb",
    },
    // The cPanel host's build gets OOM-killed with the default worker count
    // (each parallel worker is its own Node process). Setting this above
    // the app's total page count forces static generation onto a single
    // worker instead, trading build speed for a much smaller memory peak.
    staticGenerationMinPagesPerWorker: 50,
  },
  webpack(config, { dev }) {
    // Webpack's filesystem cache is large to load and to write on the resource-limited host, so the hosting build
    // (scripts/build-hosting.mjs sets NEXT_LOW_MEMORY_BUILD) runs without it. Other builds keep it.
    if (!dev && process.env.NEXT_LOW_MEMORY_BUILD === "1") config.cache = false;
    return config;
  },
  images: {
    // Always unoptimized: in dev so edited local images (logos, etc.) show
    // up immediately on reload instead of a stale cached transform; in
    // production because the optimizer needs the `sharp` native binary,
    // which fails to load on the cPanel host's old glibc (same issue that
    // forced @next/swc onto WASM there) — serving images as-is is the
    // reliable option on that platform.
    unoptimized: true,
    // Safe to cache long: uploaded photos always get a fresh UUID filename
    // (see saveUploadedPhoto), so a URL is never reused for another picture.
    // The one exception keeps the picture: the clean-up of shooting places in
    // old photos (scripts/photo-location.mjs) rewrites a file once, in place,
    // without its hidden metadata; a cached copy shows the same image.
    minimumCacheTTL: process.env.NODE_ENV === "development" ? 0 : 60 * 60 * 24,
    remotePatterns: [
      {
        protocol: "https",
        hostname: "picsum.photos",
      },
      {
        protocol: "https",
        hostname: "lff.lv",
      },
    ],
  },
};

export default nextConfig;
