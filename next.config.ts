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
};

export default nextConfig;
