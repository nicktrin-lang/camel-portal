import type { NextConfig } from "next";

const securityHeaders = [
  { key: "X-Frame-Options",           value: "SAMEORIGIN" },
  { key: "X-Content-Type-Options",    value: "nosniff" },
  { key: "Referrer-Policy",           value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy",        value: "camera=(), microphone=(), geolocation=(self), payment=()" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  {
    key: "Content-Security-Policy",
    value: [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://maps.googleapis.com https://maps.gstatic.com https://challenges.cloudflare.com https://va.vercel-scripts.com https://www.googletagmanager.com https://www.google-analytics.com https://static.cloudflareinsights.com",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://maps.googleapis.com https://unpkg.com",
      "font-src 'self' https://fonts.gstatic.com",
      "img-src 'self' data: blob: https://maps.googleapis.com https://maps.gstatic.com https://*.supabase.co https://*.tile.openstreetmap.org https://*.basemaps.cartocdn.com https://unpkg.com https://www.google-analytics.com https://www.googletagmanager.com",
      // Turnstile renders its challenge in an iframe from this one origin.
      "frame-src https://challenges.cloudflare.com",
      "connect-src 'self' https://*.supabase.co wss://*.supabase.co https://maps.googleapis.com https://api.frankfurter.app https://challenges.cloudflare.com https://va.vercel-scripts.com https://nominatim.openstreetmap.org https://*.tile.openstreetmap.org https://*.basemaps.cartocdn.com https://photon.komoot.io https://www.google-analytics.com https://analytics.google.com https://stats.g.doubleclick.net https://www.googletagmanager.com https://region1.analytics.google.com https://region1.google-analytics.com https://api.anthropic.com https://cloudflareinsights.com",
      // Blocks form submissions and navigations to any domain not in this list
      "form-action 'self'",
      "worker-src 'self' blob:",
    ].join("; "),
  },
];

const nextConfig: NextConfig = {
  // Guides read Markdown from content/guides/ with fs at request time — bundle
  // those files into the serverless functions so runtime reads work on Vercel.
  outputFileTracingIncludes: {
    "/[market]/guides": ["./content/guides/**/*"],
    "/[market]/guides/[slug]": ["./content/guides/**/*"],
    // The sitemap is a metadata route → its internal key carries a /route
    // suffix; the bare "/sitemap.xml" key never matched, so guide posts were
    // silently missing from the deployed sitemap. Key both to be safe.
    "/sitemap.xml": ["./content/guides/**/*"],
    "/sitemap.xml/route": ["./content/guides/**/*"],
  },
  // Guides moved from language folders to MARKET folders. Only /en/ changed on this repo
  // (es, fr, it, pt, de already matched their country), so every previously indexed URL is
  // redirected rather than dropped.
  async redirects() {
    return [
      { source: "/en/guides/:slug", destination: "/gb/guides/:slug", permanent: true },
      { source: "/en/guides", destination: "/gb/guides", permanent: true },
    ];
  },
  async headers() {
    const noindex = [{ key: "X-Robots-Tag", value: "noindex, nofollow" }];
    return [
      { source: "/(.*)", headers: securityHeaders },
      // Explicit noindex for internal / logged-in areas (belt-and-suspenders
      // alongside the robots.txt Disallow). Partner is mixed: signup/terms/privacy
      // stay indexable, everything else under /partner is noindex.
      { source: "/(admin|driver)/:path*", headers: noindex },
      { source: "/partner/:path((?!signup|terms|privacy).*)", headers: noindex },
    ];
  },
};

export default nextConfig;