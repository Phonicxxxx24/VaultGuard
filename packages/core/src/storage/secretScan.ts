export interface SecretFinding {
  file: string;
  line: number;
  rule: string;
  detail: string;
}

export const SERVER_ONLY_SECRETS = [
  ['COINGECKO', 'PRO', 'API', 'KEY'].join('_'),
  ['AGENT', 'PROPOSER', 'SECRET', 'KEY'].join('_'),
  ['DEMO', 'SIGNER', '1', 'SECRET', 'KEY'].join('_'),
  ['DEMO', 'SIGNER', '2', 'SECRET', 'KEY'].join('_'),
  ['TELEGRAM', 'BOT', 'TOKEN'].join('_'),
  ['MCP', 'DEMO', 'TOKEN'].join('_'),
  ['DEMO', 'ACTION', 'TOKEN'].join('_'),
  ['DEMO', 'TOKEN'].join('_'),
  ['OPERATOR', 'TOKEN'].join('_'),
  ['SOLANA', 'RPC', 'URL'].join('_'),
];

export const SERVER_ONLY_ENV_REFS = [
  ...SERVER_ONLY_SECRETS,
  ['SOLANA', 'DEVNET', 'RPC', 'URL'].join('_'),
  ['SOLANA', 'MAINNET', 'RPC', 'URL'].join('_'),
];

export function isClientComponentFile(relPath: string, content: string): boolean {
  if (relPath.startsWith('apps/web/src/components/')) {
    return true;
  }
  const head = content.slice(0, 512);
  return /^\s*['"]use client['"]\s*;?/m.test(head);
}

/**
 * Scans source or build text for hardcoded secrets, keyed RPC URLs, Telegram bot tokens,
 * and client-side exposure of server-only secret environment variable names.
 */
export function scanTextForSecrets(
  relPath: string,
  content: string,
  isBuildArtifact: boolean,
  findings: SecretFinding[],
): void {
  const lines = content.split(/\r?\n/);
  const clientFile = isBuildArtifact || isClientComponentFile(relPath, content);

  const cgKeyRegex = new RegExp(['C', 'G', '-[A-Za-z0-9_-]{16,}'].join(''));
  const pemKeyRegex = new RegExp(['-----BEGIN [A-Z ]*PRIVATE', ' KEY-----'].join(''));
  const solanaKeypairRegex = /\[\s*(?:\d{1,3}\s*,\s*){63}\d{1,3}\s*\]/;
  const telegramTokenRegex = new RegExp(['\\b\\d{8,11}:', '[A-Za-z0-9_-]{35}\\b'].join(''));
  const keyedRpcQueryRegex = new RegExp(
    [
      'https?:\\/\\/[^\\s\'"`]+(?:',
      'api[-_]?key|apikey|token|secret',
      ')=[^\\s\'"`&]{4,}',
    ].join(''),
    'i',
  );
  const keyedRpcPathRegex = new RegExp(
    [
      'https?:\\/\\/(?:',
      '[a-z0-9.-]+\\.(?:solana-mainnet|solana-devnet)\\.quiknode\\.pro\\/[A-Za-z0-9]{16,}',
      '|solana-(?:mainnet|devnet)\\.g\\.alchemy\\.com\\/v2\\/[A-Za-z0-9_-]{12,}',
      '|rpc\\.ankr\\.com\\/solana\\/[A-Za-z0-9]{20,}',
      '|go\\.getblock\\.io\\/[A-Za-z0-9]{16,}',
      ')',
    ].join(''),
    'i',
  );

  for (let i = 0; i < lines.length; i++) {
    const lineText = lines[i] ?? '';
    const lineNum = i + 1;

    if (cgKeyRegex.test(lineText)) {
      findings.push({
        file: relPath,
        line: lineNum,
        rule: 'HARDCODED_COINGECKO_KEY',
        detail: 'Detected CoinGecko API key pattern.',
      });
    }

    if (telegramTokenRegex.test(lineText)) {
      findings.push({
        file: relPath,
        line: lineNum,
        rule: 'HARDCODED_TELEGRAM_TOKEN',
        detail: 'Detected Telegram bot token pattern.',
      });
    }

    if (keyedRpcQueryRegex.test(lineText) || keyedRpcPathRegex.test(lineText)) {
      findings.push({
        file: relPath,
        line: lineNum,
        rule: 'KEYED_RPC_URL',
        detail: 'Detected keyed Solana/RPC URL with embedded API key or token.',
      });
    }

    if (pemKeyRegex.test(lineText)) {
      findings.push({
        file: relPath,
        line: lineNum,
        rule: 'PEM_PRIVATE_KEY',
        detail: 'Detected PEM private key header.',
      });
    }

    if (solanaKeypairRegex.test(lineText)) {
      findings.push({
        file: relPath,
        line: lineNum,
        rule: 'SOLANA_KEYPAIR_BYTES',
        detail: 'Detected 64-byte numeric keypair array.',
      });
    }

    for (const secretName of SERVER_ONLY_ENV_REFS) {
      const nextPublicName = ['NEXT_PUBLIC', secretName].join('_');
      if (lineText.includes(nextPublicName)) {
        findings.push({
          file: relPath,
          line: lineNum,
          rule: 'NEXT_PUBLIC_SECRET_EXPOSURE',
          detail: `Forbidden browser exposure of ${secretName} via NEXT_PUBLIC_ prefix.`,
        });
      }

      if (clientFile && lineText.includes(secretName)) {
        findings.push({
          file: relPath,
          line: lineNum,
          rule: isBuildArtifact
            ? 'CLIENT_BUNDLE_SECRET_REFERENCE'
            : 'CLIENT_COMPONENT_SECRET_REFERENCE',
          detail: `Server-only secret ${secretName} referenced in ${isBuildArtifact ? 'build output' : 'client component'}.`,
        });
      }
    }

    for (const secretName of SERVER_ONLY_SECRETS) {
      const assignRegex = new RegExp(`${secretName}\\s*[:=]\\s*['"\`]([^'"\`\\s]+)['"\`]`);
      if (assignRegex.test(lineText)) {
        findings.push({
          file: relPath,
          line: lineNum,
          rule: 'HARDCODED_SECRET_ASSIGNMENT',
          detail: `Detected hardcoded string assignment for ${secretName}.`,
        });
      }
    }
  }
}
