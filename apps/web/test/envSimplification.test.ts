import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TreasuryEvaluationResult, VaultHoldingsSnapshot } from '@vaultguard/core';

const mockState = vi.hoisted(() => ({
  evaluateTreasuryMock: vi.fn(),
  proposeRebalanceIfBreachedMock: vi.fn(),
}));

vi.mock('@vaultguard/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@vaultguard/core')>();
  return {
    ...actual,
    evaluateTreasury: mockState.evaluateTreasuryMock,
    proposeRebalanceIfBreached: mockState.proposeRebalanceIfBreachedMock,
  };
});

import { POST as evaluatePost } from '@/app/api/evaluate/route';
import { GET as operatorGet } from '@/app/api/operator/route';
import { GET as proposalsGet } from '@/app/api/proposals/route';
import { POST as proposePost } from '@/app/api/propose/route';
import { POST as signersExecutePost } from '@/app/api/signers/execute/route';
import { POST as testGuardrailPost } from '@/app/api/test-guardrail/route';
import { AgentTraceConsole } from '@/components/AgentTraceConsole';
import { ProposalsList } from '@/components/ProposalsList';
import { evaluateApiCache, proposalsApiCache } from '@/lib/apiCache';
import { getWebIpRateLimiter } from '@/lib/rateLimit';
import { resolveWebPort } from '@/lib/serverContext';
import { runDoctorChecks } from '../../../scripts/doctor';

function makeMainnetEvalOutcome(multisigPda: string) {
  const vaultPda = '9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin';
  const result: TreasuryEvaluationResult = {
    evaluatedAtUtc: '2026-12-09T12:00:00.000Z',
    mode: 'mainnet',
    multisigPda,
    vaultPda,
    policy: {
      minStableRunwayMonths: 6,
      maxSingleVolatileWeight: 0.35,
      maxImpactPerTranche: 0.015,
      maxDailyVolumeShare: 0.05,
      minPoolLiquidityUsd: 50_000,
    },
    valuation: {
      assets: [],
      totalPaperUsd: 350_000,
      totalRealizableUsd: 345_000,
      totalLiquidityHaircutUsd: 5_000,
      stablePaperUsd: 250_000,
      stableRealizableUsd: 250_000,
      volatilePaperUsd: 100_000,
      volatileRealizableUsd: 95_000,
      stableRunwayMonths: 6.5,
      paperRunwayMonths: 7.0,
      monthlyBurnUsd: 50_000,
    },
    policyEvaluation: { overallStatus: 'COMPLIANT', rules: [], trimAllocations: [] },
    trancheSummary: {
      plans: [],
      totalTargetTrimUsd: 0,
      totalNaiveSlippageUsd: 0,
      totalTranchedSlippageUsd: 0,
      totalSlippageSavedUsd: 0,
      hasBlockedPlan: false,
    },
    brief: {
      headline: '[MAINNET] COMPLIANT',
      summary: 'Mainnet Read Mode summary.',
      bulletPoints: [],
      citedReceiptIds: ['chain_mainnet01'],
      receiptBundleSha256: 'a'.repeat(64),
    },
    receipts: [
      {
        id: 'chain_mainnet01',
        endpoint: 'solana.rpc.vaultRead',
        params: { slot: 100 },
        fetchedAtUtc: '2026-12-09T12:00:00.000Z',
        summaryValue: 'slot=100',
        sha256: 'b'.repeat(64),
      },
    ],
  };
  const holdingsSnapshot: VaultHoldingsSnapshot = {
    mode: 'mainnet',
    inputAddress: multisigPda,
    multisigPda,
    vaultPda,
    slot: 100,
    multisigSummary: null,
    holdings: [],
    readAtUtc: '2026-12-09T12:00:00.000Z',
    chainReceipt: result.receipts[0]!,
  };
  return {
    status: 'OK' as const,
    mode: 'mainnet' as const,
    result,
    holdingsSnapshot,
    marketSnapshots: {},
    unsignedProposalPreview: null,
    traceSteps: [],
  };
}

describe('ENV Simplification: 1-key Mainnet Read Mode, PORT precedence, and Devnet setup:devnet fallback', () => {
  const savedEnv = { ...process.env };
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vaultguard-env-simple-'));
    // Strip optional Devnet, Telegram, Port, and Guardrail env vars to simulate 1-key .env
    for (const key of [
      'SQUADS_DEVNET_MULTISIG_PDA',
      'SQUADS_DEVNET_VAULT_PDA',
      'DEVNET_USDC_MINT',
      'DEVNET_VOLATILE_MINT',
      'DEVNET_SETTLEMENT_PUBKEY',
      'AGENT_PROPOSER_SECRET_KEY',
      'DEMO_SIGNER_1_SECRET_KEY',
      'DEMO_SIGNER_2_SECRET_KEY',
      'TELEGRAM_BOT_TOKEN',
      'TELEGRAM_CHAT_ID',
      'TELEGRAM_ALLOWED_CHAT_IDS',
      'TELEGRAM_POLLING_ENABLED',
      'PUBLIC_ACTIONS',
      'DEMO_TOKEN',
      'PORT',
      'WEB_PORT',
      'MCP_PORT',
      'TRUST_PROXY',
    ]) {
      delete process.env[key];
    }
    process.env['VAULTGUARD_SKIP_DOTENV'] = '1';
    process.env['DATA_DIR'] = tempDir;
    process.env['COINGECKO_PRO_API_KEY'] = ['CG', 'onlyOneKeyEnvTest12345'].join('-');
    process.env['COINGECKO_ENV'] = 'pro';

    evaluateApiCache.clearAll();
    proposalsApiCache.clearAll();
    getWebIpRateLimiter().reset();
    vi.clearAllMocks();
  });

  afterEach(() => {
    evaluateApiCache.clearAll();
    proposalsApiCache.clearAll();
    getWebIpRateLimiter().reset();
    process.env = { ...savedEnv };
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('Port precedence: reads PORT first, then WEB_PORT, then defaults to 3000', () => {
    expect(resolveWebPort({})).toBe(3000);
    expect(resolveWebPort({ WEB_PORT: '3111' })).toBe(3111);
    expect(resolveWebPort({ PORT: '4555', WEB_PORT: '3111' })).toBe(4555);
  });

  it('Doctor passes (exit-0 readiness) with ONLY COINGECKO_PRO_API_KEY set and fails when key is missing', () => {
    const oneKeyReport = runDoctorChecks({
      env: {
        COINGECKO_PRO_API_KEY: ['CG', 'onlyOneKeyDoctorTest123'].join('-'),
      },
    });
    expect(oneKeyReport.ok).toBe(true);
    expect(oneKeyReport.mainnetReady).toBe(true);
    expect(oneKeyReport.devnetReady).toBe(false);

    const noKeyReport = runDoctorChecks({ env: {} });
    expect(noKeyReport.ok).toBe(false);
    expect(noKeyReport.mainnetReady).toBe(false);
  });

  it('1-key mode: /api/operator reports devnetConfigured=false, Mainnet Read Mode works, and Devnet actions return clear setup:devnet 400 (never 500)', async () => {
    const opRes = await operatorGet(new Request('http://localhost/api/operator'));
    expect(opRes.status).toBe(200);
    const opJson = (await opRes.json()) as {
      status: string;
      devnetConfigured: boolean;
      publicActions: string;
    };
    expect(opJson.status).toBe('OK');
    expect(opJson.devnetConfigured).toBe(false);
    expect(opJson.publicActions).toBe('full');

    // Mainnet Read Mode works cleanly with ONLY COINGECKO_PRO_API_KEY
    const mainnetPda = '7T4ez5ZeAbZD1W3P2MVnDEM3JQVmMFFCavVwsQ86SNyE';
    mockState.evaluateTreasuryMock.mockResolvedValueOnce(makeMainnetEvalOutcome(mainnetPda));
    const mainnetEvalRes = await evaluatePost(
      new Request('http://localhost/api/evaluate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'mainnet', multisigPda: mainnetPda }),
      }),
    );
    expect(mainnetEvalRes.status).toBe(200);
    const mainnetEvalJson = (await mainnetEvalRes.json()) as { status: string; mode: string };
    expect(mainnetEvalJson.status).toBe('OK');
    expect(mainnetEvalJson.mode).toBe('mainnet');

    // Devnet-only API routes give clear setup:devnet 400 message instead of crashing with 500
    const devEvalRes = await evaluatePost(
      new Request('http://localhost/api/evaluate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'devnet' }),
      }),
    );
    expect(devEvalRes.status).toBe(400);
    const devEvalJson = (await devEvalRes.json()) as { code?: string; error?: string };
    expect(devEvalJson.code).toBe('MISSING_MULTISIG_PDA');
    expect(devEvalJson.error).toContain('setup:devnet');

    const devPropListRes = await proposalsGet(
      new Request('http://localhost/api/proposals?mode=devnet'),
    );
    expect(devPropListRes.status).toBe(400);

    const guardrailRes = await testGuardrailPost(
      new Request('http://localhost/api/test-guardrail', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'devnet' }),
      }),
    );
    expect(guardrailRes.status).toBe(400);
    expect(((await guardrailRes.json()) as { error: string }).error).toContain('setup:devnet');

    const executeRes = await signersExecutePost(
      new Request('http://localhost/api/signers/execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'devnet' }),
      }),
    );
    expect(executeRes.status).toBe(400);
    expect(((await executeRes.json()) as { error: string }).error).toContain('setup:devnet');

    mockState.proposeRebalanceIfBreachedMock.mockRejectedValueOnce(
      new (await import('@vaultguard/core')).SolanaConfigError(
        'Missing SQUADS_DEVNET_MULTISIG_PDA in environment. Run npm run setup:devnet first.',
        'MISSING_MULTISIG_PDA',
      ),
    );
    const proposeRes = await proposePost(
      new Request('http://localhost/api/propose', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'devnet' }),
      }),
    );
    expect(proposeRes.status).toBe(400);
    expect(((await proposeRes.json()) as { error: string }).error).toContain('setup:devnet');

    // UI shows clean setup:devnet disabled state
    const traceHtml = renderToStaticMarkup(
      createElement(AgentTraceConsole, {
        mode: 'devnet',
        evaluation: null,
        actionLogs: [],
        daemonRuns: [],
        proposals: [],
        guardrailProof: null,
        activeProposalTxIndex: null,
        isEvaluating: false,
        isProposing: false,
        isTestingGuardrail: false,
        isTestingTelegram: false,
        onRunPolicyCheck: () => undefined,
        onDraftProposal: () => undefined,
        onTestGuardrail: () => undefined,
        onSendTelegramPing: () => undefined,
        onRefreshRuns: () => undefined,
        onSelectReceiptId: () => undefined,
        devnetConfigured: false,
      }),
    );
    expect(traceHtml).toContain('run setup:devnet');

    const propHtml = renderToStaticMarkup(
      createElement(ProposalsList, {
        mode: 'devnet',
        multisigPda: null,
        proposals: [],
        isDirectVaultOnly: false,
        proposalsNote: null,
        isLoading: false,
        executingTxIndex: null,
        lastExecution: null,
        onRefreshProposals: () => undefined,
        onExecuteAsHumans: () => undefined,
        devnetConfigured: false,
      }),
    );
    expect(propHtml).toContain('setup:devnet');
  });
});
