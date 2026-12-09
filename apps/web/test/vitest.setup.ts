import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll } from 'vitest';

let originalDataDir: string | undefined;
let testDataDir: string | null = null;

beforeAll(() => {
  originalDataDir = process.env['DATA_DIR'];
  testDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vaultguard-web-test-'));
  process.env['DATA_DIR'] = testDataDir;
});

afterAll(() => {
  if (originalDataDir === undefined) {
    delete process.env['DATA_DIR'];
  } else {
    process.env['DATA_DIR'] = originalDataDir;
  }
  if (testDataDir) {
    fs.rmSync(testDataDir, { recursive: true, force: true });
    testDataDir = null;
  }
});
