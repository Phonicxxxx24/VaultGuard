import { NextResponse } from 'next/server';
import { checkSystemHealth, getProcessHealthLite } from '@vaultguard/core';
import { enforceWebRateLimit } from '@/lib/rateLimit';
import { ensureServerEnvLoaded, sanitizeServerErrorMessage } from '@/lib/serverContext';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: Request): Promise<NextResponse> {
  try {
    const workspaceRoot = ensureServerEnvLoaded();
    const rateLimited = enforceWebRateLimit(request, 'read:health', 120, {
      status: 'unhealthy',
      service: 'vaultguard-web',
    });
    if (rateLimited) {
      return rateLimited;
    }

    const url = new URL(request.url);
    const lite = url.searchParams.get('lite') === '1' || url.searchParams.get('lite') === 'true';
    if (lite) {
      return NextResponse.json(getProcessHealthLite({ workspaceRoot }), { status: 200 });
    }

    const fresh = url.searchParams.get('fresh') === '1' || url.searchParams.get('fresh') === 'true';
    const strict = url.searchParams.get('strict') === 'true';

    const report = await checkSystemHealth({
      service: 'vaultguard-web',
      workspaceRoot,
      fresh,
    });

    const httpStatus =
      !report.storeWritable || (strict && report.status !== 'ok') ? 503 : 200;

    return NextResponse.json(report, { status: httpStatus });
  } catch (err) {
    const safeErr = sanitizeServerErrorMessage(err);
    return NextResponse.json(
      {
        status: 'unhealthy',
        service: 'vaultguard-web',
        version: '0.1.0',
        uptimeSeconds: Math.floor(process.uptime()),
        storeWritable: false,
        coinGeckoReachable: false,
        rpcReachable: false,
        timestampUtc: new Date().toISOString(),
        error: safeErr.message,
      },
      { status: 503 },
    );
  }
}
