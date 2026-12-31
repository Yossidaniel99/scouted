import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["@electric-sql/pglite", "pg", "sharp", "web-push"],
  async redirects() {
    return [
      {
        source: "/methodology",
        destination: "/market",
        statusCode: 301,
      },
    ];
  },
  async rewrites() {
    return {
      beforeFiles: [
        {
          source: "/admin/social",
          has: [{ type: "query", key: "token" }],
          destination: "/api/social/admin-session",
        },
      ],
      afterFiles: [],
      fallback: [],
    };
  },
};

export default nextConfig;
