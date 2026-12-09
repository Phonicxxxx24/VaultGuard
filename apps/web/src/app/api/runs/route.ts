import path from 'node:path';
import { NextResponse } from 'next/server';
import { createRunStore } from '@vaultguard/core';
import type { DaemonRunRecord, RunsApiResponse } from '@/lib/consoleTypes';
import { enforceWebRateLimit } from '@/lib/rateLimit';
import { ensureServerEnvLoaded, sanitizeServerErrorMessage } from '@/lib/serverContext';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: Request): Promise<NextResponse<RunsApiResponse>> {
  let workspaceRoot = process.cwd();
  try {
    workspaceRoot = ensureServerEnvLoaded();
    const rateLimited = enforceWebRateLimit(request, 'read:runs', 60, {
      runs: [],
      totalCount: 0,
      logPath: 'DATA_DIR/runs.jsonl',
    });
    if (rateLimited) {
      return rateLimited as NextResponse<RunsApiResponse>;
    }

    const url = new URL(request.url);
    const rawLimit = Number(url.searchParams.get('limit') ?? '20');
    const limit =
      Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(100, Math.floor(rawLimit)) : 20;

    const store = createRunStore({ workspaceRoot });
    const { runs, totalCount, filePath } = store.readRuns(limit);
    const recentRuns = runs.filter(
      (item): item is DaemonRunRecord & Record<string, unknown> =>
        Boolean(item) && typeof item['runId'] === 'string',
    );
    const relPath = path.relative(workspaceRoot, filePath);
    const displayLogPath = relPath && !relPath.startsWith('..') ? relPath.replace(/\\/g, '/') : 'DATA_DIR/runs.jsonl';

    return NextResponse.json({
      status: 'OK',
      runs: recentRuns,
      totalCount,
      logPath: displayLogPath,
    });
  } catch (err) {
    const safeErr = sanitizeServerErrorMessage(err);
    return NextResponse.json(
      {
        status: 'ERROR',
        runs: [],
        totalCount: 0,
        logPath: 'DATA_DIR/runs.jsonl',
        error: safeErr.message,
      },
      { status: safeErr.statusCode },
    );
  }
}
