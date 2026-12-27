import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  serverExternalPackages: ['@modelcontextprotocol/server', '@modelcontextprotocol/node'],
  async rewrites() {
    return [
      {
        source: '/',
        destination: '/genie-home.html',
      },
    ];
  },
};

export default nextConfig;
