import type { NextConfig } from "next";
import withPWA from "@ducanh2912/next-pwa";

const nextConfig: NextConfig = {
  // The repository root has its own lockfile for Husky. Keep app module
  // resolution rooted here so Turbopack finds this service's dependencies.
  turbopack: { root: process.cwd() },
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "res.cloudinary.com",
      },
      {
        protocol: "https",
        hostname: "ik.imagekit.io",
      },
      {
        protocol: "https",
        hostname: "rydexx.netlify.app",
      },
      {
        protocol: "https",
        hostname: "lh3.googleusercontent.com",
      },
    ],
  },
};

export default withPWA({
  dest: "public",
  cacheStartUrl: false,
  dynamicStartUrl: false,
  cacheOnFrontEndNav: false,
  aggressiveFrontEndNavCaching: false,
  reloadOnOnline: false,
  disable: process.env.NODE_ENV === "development",
  workboxOptions: {
    disableDevLogs: true,
    // Only immutable build assets can be reused across accounts. Never replay
    // a cached ride, authenticated response or revoked public share link.
    runtimeCaching: [
      {
        urlPattern: ({ sameOrigin, url }) => sameOrigin && url.pathname.startsWith("/_next/static/"),
        handler: "CacheFirst",
        options: { cacheName: "rydex-static-v1", expiration: { maxEntries: 128, maxAgeSeconds: 604800 } },
      },
      { urlPattern: ({ sameOrigin }) => sameOrigin, handler: "NetworkOnly" },
    ],
  },
})(nextConfig);
