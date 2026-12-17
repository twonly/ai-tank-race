import type { NextConfig } from "next";

const config: NextConfig = {
  turbopack: { root: process.cwd() },
  outputFileTracingRoot: process.cwd(),
  allowedDevOrigins: ["127.0.0.1"],
  async redirects() {
    return [
      { source: "/", destination: "/tanks", permanent: false },
      { source: "/en", destination: "/en/tanks", permanent: false },
      { source: "/zh-CN/tanks/:path*", destination: "/tanks/:path*", permanent: true },
    ];
  },
  async rewrites() {
    return [{ source: "/tanks/:path*", destination: "/zh-CN/tanks/:path*" }];
  },
};
export default config;
