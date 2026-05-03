import { resolve } from 'node:path';
import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  devIndicators: false,
  serverExternalPackages: ['pdf-parse', 'mammoth'],
  turbopack: {
    root: resolve(__dirname),
  },
};

export default nextConfig;
