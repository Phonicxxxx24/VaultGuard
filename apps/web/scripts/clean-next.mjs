import fs from 'node:fs';
import path from 'node:path';

const targetDir = process.argv[2] || '.next';
const resolvedDir = path.resolve(process.cwd(), targetDir);

if (!fs.existsSync(resolvedDir)) {
  process.exit(0);
}

// Preserve `.next/cache` so Docker/Railway BuildKit cache mounts never trigger EBUSY on rmdir.
for (const entry of fs.readdirSync(resolvedDir)) {
  if (entry === 'cache') {
    continue;
  }
  const entryPath = path.join(resolvedDir, entry);
  try {
    fs.rmSync(entryPath, { recursive: true, force: true });
  } catch (err) {
    const code = err && typeof err === 'object' && 'code' in err ? String(err.code) : '';
    if (code === 'EBUSY' || code === 'EPERM' || code === 'ENOTEMPTY') {
      console.warn(`[clean-next] Skipped busy/mounted path ${entryPath} (${code})`);
      continue;
    }
    throw err;
  }
}
