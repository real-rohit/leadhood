import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  typescript: {
    // Skip in-process typechecking during Docker production builds to prevent Node OOM on small VMs
    ignoreBuildErrors: true,
  },
  experimental: {
    optimizePackageImports: [
      '@mantine/core',
      '@mantine/hooks',
      '@tabler/icons-react',
    ],
  },
};

export default nextConfig;
