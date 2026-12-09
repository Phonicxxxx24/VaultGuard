import type { NextConfig } from 'next';
import { PHASE_DEVELOPMENT_SERVER } from 'next/constants.js';

export default function nextConfig(phase: string): NextConfig {
  return {
    distDir: phase === PHASE_DEVELOPMENT_SERVER ? '.next-dev' : '.next',
    transpilePackages: ['@vaultguard/core'],
    serverExternalPackages: [
      '@solana/web3.js',
      '@solana/spl-token',
      '@sqds/multisig',
      '@coingecko/coingecko-typescript',
      'bs58',
      'dotenv',
    ],
  };
}
