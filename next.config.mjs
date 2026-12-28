/** @type {import('next').NextConfig} */
const nextConfig = {
  reactCompiler: true,
  // Do not announce which framework answers.
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          // Our pages may only be shown inside our own pages (not in another site's frame).
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          // The site is https only (Heroku terminates TLS): browsers must not try plain http for a year.
          { key: "Strict-Transport-Security", value: "max-age=31536000" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
  experimental: {
    // Self-hosted (Heroku) sits behind a reverse proxy that terminates TLS and forwards to a
    // dynamic internal port. Without this, Next.js builds every request's URL (req.nextUrl, used
    // by the OAuth routes under app/api/auth/*) from its own bind hostname/port instead of the
    // real Host header the proxy forwarded — e.g. "https://localhost:45498" instead of
    // "https://www.engentic.tech" — which breaks any flow that needs the actual public origin.
    trustHostHeader: true,
    // Lets getSessionUser answer a signed-out API call with 401 (unauthorized() from next/navigation).
    authInterrupts: true,
  },
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "img.youtube.com",
      },
    ],
  },
};

export default nextConfig;
