import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    // Application documents (up to 4 MB each) are uploaded through a server action.
    serverActions: { bodySizeLimit: "5mb" },
  },
};

export default nextConfig;
