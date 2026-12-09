import fs from 'node:fs';
import path from 'node:path';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import dotenv from 'dotenv';
import { createVaultGuardMcpServer } from './tools';

function findWorkspaceRoot(startDir = process.cwd()): string {
  let current = path.resolve(startDir);
  for (let i = 0; i < 6; i++) {
    if (
      fs.existsSync(path.join(current, 'policy.config.json')) ||
      fs.existsSync(path.join(current, 'policy.config.example.json'))
    ) {
      return current;
    }
    const parent = path.dirname(current);
    if (parent === current) {
      break;
    }
    current = parent;
  }
  return process.cwd();
}

dotenv.config({ path: path.join(findWorkspaceRoot(), '.env') });

async function main(): Promise<void> {
  const server = createVaultGuardMcpServer({
    isRemoteTransport: false,
    hasValidBearerToken: true,
  });
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error('[VaultGuard MCP] Connected via stdio transport.');
}

main().catch((err) => {
  console.error('[VaultGuard MCP] Stdio fatal error:', err);
  process.exit(1);
});
