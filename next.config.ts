import type { NextConfig } from "next";

// Allow multipart overhead for the edit form. Photo files still total at most 4 MiB.
const config: NextConfig = {
  experimental: { serverActions: { bodySizeLimit: "5mb" } },
};

export default config;
