import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Keypair } from '@solana/web3.js';
import bs58 from 'bs58';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TreasuryEvaluationResult, VaultHoldingsSnapshot } from '@vaultguard/core';

const mockState = vi.hoisted(() => ({
  evaluateTreasuryMock: vi.fn(),
  proposeRebalanceIfBreachedMock: vi.fn(),
  proveInitiateOnlyGuardrailMock: vi.fn(),
  approveAndExecuteAsHumansMock: vi.fn(),
  listSquadsProposalsMock: vi.fn(),
  readSquadsVaultHoldingsMock: vi.fn(),
  sendTelegramAlertMock: vi.fn(),
  resetDevnetDemoTreasuryMock: vi.fn(),
  createSolanaConnectionMock: vi.fn(),
}));

vi.mock('@vaultguard/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@vaultguard/core')>();
  return {
    ...actual,
    evaluateTreasury: mockState.evaluateTreasuryMock,
    proposeRebalanceIfBreached: mockState.proposeRebalanceIfBreachedMock,
    proveInitiateOnlyGuardrail: mockState.proveInitiateOnlyGuardrailMock,
    approveAndExecuteAsHumans: mockState.approveAndExecuteAsHumansMock,
    listSquadsProposals: mockState.listSquadsProposalsMock,
    readSquadsVaultHoldings: mockState.readSquadsVaultHoldingsMock,
    sendTelegramAlert: mockState.sendTelegramAlertMock,
    resetDevnetDemoTreasury: mockState.resetDevnetDemoTreasuryMock,
    createSolanaConnection: mockState.createSolanaConnectionMock,
  };
});

vi.mock('@/lib/proposalEnrichment', () => ({
  enrichProposalsWithSignatures: vi.fn(async ({ proposals }) => proposals),
}));

import { POST as adminResetPost } from '@/app/api/admin/reset/route';
import { POST as evaluatePost } from '@/app/api/evaluate/route';
import { POST as notifyTestPost } from '@/app/api/notify/test/route';
import { GET as operatorGet, POST as operatorPost } from '@/app/api/operator/route';
import { POST as proposePost } from '@/app/api/propose/route';
import { POST as signersExecutePost } from '@/app/api/signers/execute/route';
import { POST as testGuardrailPost } from '@/app/api/test-guardrail/route';
import { AgentTraceConsole } from '@/components/AgentTraceConsole';
import { ProposalsList } from '@/components/ProposalsList';
import { TreasuryStatusHeader } from '@/components/TreasuryStatusHeader';
import { evaluateApiCache, proposalsApiCache } from '@/lib/apiCache';
import { getPublicActionsMode } from '@/lib/operatorAuth';
import { getWebIpRateLimiter } from '@/lib/rateLimit';

function makeFakeEvalOutcome() {
  const multisigPda = '7T4ez5ZeAbZD1W3P2MVnDEM3JQVmMFFCavVwsQ86SNyE';
  const vaultPda = '9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin';
  const result: TreasuryEvaluationResult = {
    evaluatedAtUtc: '2026-12-09T12:00:00.000Z',
    mode: 'devnet',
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
      totalPaperUsd: 500_000,
      totalRealizableUsd: 480_000,
      totalLiquidityHaircutUsd: 20_000,
      stablePaperUsd: 200_000,
      stableRealizableUsd: 200_000,
      volatilePaperUsd: 300_000,
      volatileRealizableUsd: 280_000,
      stableRunwayMonths: 4,
      paperRunwayMonths: 10,
      monthlyBurnUsd: 50_000,
    },
    policyEvaluation: {
      overallStatus: 'BREACH',
      rules: [],
      trimAllocations: [],
    },
    trancheSummary: {
      plans: [],
      totalTargetTrimUsd: 0,
      totalNaiveSlippageUsd: 0,
      totalTranchedSlippageUsd: 0,
      totalSlippageSavedUsd: 0,
      hasBlockedPlan: false,
    },
    brief: {
      headline: '[DEVNET] BREACH',
      summary: 'Deterministic summary.',
      bulletPoints: [],
      citedReceiptIds: ['chain_test000001'],
      receiptBundleSha256: 'a'.repeat(64),
    },
    receipts: [
      {
        id: 'chain_test000001',
        endpoint: 'solana.rpc.vaultRead',
        params: { slot: 1 },
        fetchedAtUtc: '2026-12-09T12:00:00.000Z',
        summaryValue: 'slot=1',
        sha256: 'b'.repeat(64),
      },
    ],
  };

  const holdingsSnapshot: VaultHoldingsSnapshot = {
    mode: 'devnet',
    inputAddress: multisigPda,
    multisigPda,
    vaultPda,
    slot: 1,
    multisigSummary: null,
    holdings: [],
    readAtUtc: '2026-12-09T12:00:00.000Z',
    chainReceipt: result.receipts[0]!,
  };

  return {
    status: 'OK' as const,
    mode: 'devnet' as const,
    result,
    holdingsSnapshot,
    marketSnapshots: {},
    unsignedProposalPreview: null,
    traceSteps: [],
  };
}

describe('Part 3 Web Security & Persistence (B2, B3, B5)', () => {
  const savedEnv = { ...process.env };
  let tempDataDir: string;

  beforeEach(() => {
    tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vaultguard-part3-web-'));
    process.env['DATA_DIR'] = tempDataDir;
    process.env['PUBLIC_ACTIONS'] = 'full';
    process.env['DEMO_TOKEN'] = 'part3-secret-demo-token-xyz';
    process.env['SQUADS_DEVNET_MULTISIG_PDA'] = '7T4ez5ZeAbZD1W3P2MVnDEM3JQVmMFFCavVwsQ86SNyE';
    process.env['AGENT_PROPOSER_SECRET_KEY'] = bs58.encode(Keypair.generate().secretKey);
    process.env['DEMO_SIGNER_1_SECRET_KEY'] = bs58.encode(Keypair.generate().secretKey);
    process.env['DEMO_SIGNER_2_SECRET_KEY'] = bs58.encode(Keypair.generate().secretKey);
    process.env['TELEGRAM_BOT_TOKEN'] = ['811111111', 'TESTBOTTOKEN12345678901234567890123'].join(':');
    process.env['TELEGRAM_CHAT_ID'] = '999999';
    process.env['WEB_RATE_LIMIT_READ_MAX'] = '50';
    process.env['WEB_RATE_LIMIT_WRITE_MAX'] = '50';

    evaluateApiCache.clearAll();
    proposalsApiCache.clearAll();
    getWebIpRateLimiter().reset();
    mockState.createSolanaConnectionMock.mockReturnValue({});
    vi.clearAllMocks();
  });

  afterEach(() => {
    evaluateApiCache.clearAll();
    proposalsApiCache.clearAll();
    getWebIpRateLimiter().reset();
    process.env = { ...savedEnv };
    fs.rmSync(tempDataDir, { recursive: true, force: true });
  });

  it('B2: defaults PUBLIC_ACTIONS to readonly in production and enforces x-demo-token across all mutating routes + /api/admin/reset', async () => {
    delete process.env['PUBLIC_ACTIONS'];
    (process.env as Record<string, string | undefined>)['NODE_ENV'] = 'production';
    expect(getPublicActionsMode()).toBe('readonly');

    const expectedMsg = 'Operator token required — see demo video or run locally';

    const proposeBlocked = await proposePost(
      new Request('https://demo.vaultguard.example/api/propose', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'devnet' }),
      }),
    );
    expect(proposeBlocked.status).toBe(403);
    expect(((await proposeBlocked.json()) as { error: string }).error).toBe(expectedMsg);

    const guardrailBlocked = await testGuardrailPost(
      new Request('https://demo.vaultguard.example/api/test-guardrail', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'devnet', transactionIndex: 1 }),
      }),
    );
    expect(guardrailBlocked.status).toBe(403);
    expect(((await guardrailBlocked.json()) as { error: string }).error).toBe(expectedMsg);

    const executeBlocked = await signersExecutePost(
      new Request('https://demo.vaultguard.example/api/signers/execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'devnet', transactionIndex: 1 }),
      }),
    );
    expect(executeBlocked.status).toBe(403);
    expect(((await executeBlocked.json()) as { error: string }).error).toBe(expectedMsg);

    const notifyBlocked = await notifyTestPost(
      new Request('https://demo.vaultguard.example/api/notify/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'devnet' }),
      }),
    );
    expect(notifyBlocked.status).toBe(403);
    expect(((await notifyBlocked.json()) as { error: string }).error).toBe(expectedMsg);

    const resetBlocked = await adminResetPost(
      new Request('https://demo.vaultguard.example/api/admin/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'devnet' }),
      }),
    );
    expect(resetBlocked.status).toBe(403);
    expect(((await resetBlocked.json()) as { error: string }).error).toBe(expectedMsg);

    // Rejects operator token over plain HTTP in production (non-localhost)
    const plainHttpRejected = await operatorPost(
      new Request('http://demo.vaultguard.example/api/operator', {
        method: 'POST',
        headers: {
          'x-demo-token': process.env['DEMO_TOKEN']!,
        },
      }),
    );
    expect(plainHttpRejected.status).toBe(403);
    expect(((await plainHttpRejected.json()) as { code: string }).code).toBe('HTTPS_REQUIRED');

    // Allows localhost over HTTP in production
    const localhostAllowed = await operatorPost(
      new Request('http://localhost:3000/api/operator', {
        method: 'POST',
        headers: {
          'x-demo-token': process.env['DEMO_TOKEN']!,
        },
      }),
    );
    expect(localhostAllowed.status).toBe(200);
    expect(((await localhostAllowed.json()) as { unlocked: boolean }).unlocked).toBe(true);

    // Rejects wrong token via constant-time check
    const wrongTokenStatus = await operatorGet(
      new Request('https://demo.vaultguard.example/api/operator', {
        headers: { 'x-demo-token': 'wrong-token' },
      }),
    );
    expect(((await wrongTokenStatus.json()) as { unlocked: boolean }).unlocked).toBe(false);

    // Valid token over HTTPS allows /api/admin/reset & mutating routes
    const fakeEval = makeFakeEvalOutcome().result;
    mockState.resetDevnetDemoTreasuryMock.mockResolvedValue({
      workspaceRoot: tempDataDir,
      multisigPda: process.env['SQUADS_DEVNET_MULTISIG_PDA'],
      vaultPda: '9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin',
      mintedUsdcBaseUnits: '0',
      mintedVolatileBaseUnits: '0',
      rejectedProposalIndices: [1],
      evaluation: fakeEval,
    });
    const resetOk = await adminResetPost(
      new Request('https://demo.vaultguard.example/api/admin/reset', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-demo-token': process.env['DEMO_TOKEN']!,
        },
        body: JSON.stringify({ mode: 'devnet' }),
      }),
    );
    expect(resetOk.status).toBe(200);
    expect(mockState.resetDevnetDemoTreasuryMock).toHaveBeenCalledTimes(1);

    mockState.sendTelegramAlertMock.mockResolvedValue({ skipped: false, sent: true, messageId: 42 });
    const notifyOk = await notifyTestPost(
      new Request('https://demo.vaultguard.example/api/notify/test', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-demo-token': process.env['DEMO_TOKEN']!,
        },
        body: JSON.stringify({ mode: 'devnet' }),
      }),
    );
    expect(notifyOk.status).toBe(200);
  });

  it('B2: limited mode enforces max 1 mutating action/60s globally and max 3 Active proposals', async () => {
    process.env['PUBLIC_ACTIONS'] = 'limited';
    mockState.listSquadsProposalsMock.mockResolvedValue([
      { status: 'Executed', transactionIndex: 1 },
    ]);
    mockState.sendTelegramAlertMock.mockResolvedValue({ skipped: false, sent: true, messageId: 1 });

    // First public limited mutation succeeds
    const first = await notifyTestPost(
      new Request('https://demo.vaultguard.example/api/notify/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'devnet' }),
      }),
    );
    expect(first.status).toBe(200);

    // Immediate second public mutation within 60s returns 429 LIMITED_RATE_EXCEEDED
    const second = await notifyTestPost(
      new Request('https://demo.vaultguard.example/api/notify/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'devnet' }),
      }),
    );
    expect(second.status).toBe(429);
    expect(((await second.json()) as { code: string }).code).toBe('LIMITED_RATE_EXCEEDED');

    // Fresh throttle file: 3 Active proposals caps /api/propose
    fs.rmSync(path.join(tempDataDir, 'limited-throttle.json'), { force: true });
    mockState.listSquadsProposalsMock.mockResolvedValue([
      { status: 'Active', transactionIndex: 3 },
      { status: 'Active', transactionIndex: 4 },
      { status: 'Active', transactionIndex: 5 },
    ]);
    const capped = await proposePost(
      new Request('https://demo.vaultguard.example/api/propose', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'devnet' }),
      }),
    );
    expect(capped.status).toBe(429);
    expect(((await capped.json()) as { code: string }).code).toBe('LIMITED_ACTIVE_CAP');
  });

  it('B2 UI: readonly disabled state shows exact operator tooltip and Operator Unlock uses type=password', () => {
    const traceHtml = renderToStaticMarkup(
      createElement(AgentTraceConsole, {
        mode: 'devnet',
        evaluation: null,
        actionLogs: [],
        daemonRuns: [],
        proposals: [],
        guardrailProof: null,
        activeProposalTxIndex: 2,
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
        publicActions: 'readonly',
        operatorUnlocked: false,
      }),
    );
    expect(traceHtml).toContain('title="Operator token required — see demo video or run locally"');

    const proposalsHtml = renderToStaticMarkup(
      createElement(ProposalsList, {
        mode: 'devnet',
        multisigPda: '7T4ez5ZeAbZD1W3P2MVnDEM3JQVmMFFCavVwsQ86SNyE',
        proposals: [
          {
            transactionIndex: 2,
            proposalPda: '9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin',
            transactionPda: '9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin',
            status: 'Active',
            approvedMembers: [],
            rejectedMembers: [],
            cancelledMembers: [],
            approvedCount: 0,
            threshold: 2,
            memo: 'VG|T1/2|RECEIPT:abcd',
            explorerProposalUrl: 'https://explorer.solana.com/address/test?cluster=devnet',
          },
        ],
        isDirectVaultOnly: false,
        proposalsNote: null,
        isLoading: false,
        executingTxIndex: null,
        lastExecution: null,
        onRefreshProposals: () => undefined,
        onExecuteAsHumans: () => undefined,
        publicActions: 'readonly',
        operatorUnlocked: false,
      }),
    );
    expect(proposalsHtml).toContain('title="Operator token required — see demo video or run locally"');

    const headerHtml = renderToStaticMarkup(
      createElement(TreasuryStatusHeader, {
        mode: 'devnet',
        onModeChange: () => undefined,
        mainnetPdaInput: '',
        onMainnetPdaInputChange: () => undefined,
        monthlyBurnInput: '50000',
        onMonthlyBurnInputChange: () => undefined,
        onEvaluateSubmit: () => undefined,
        isEvaluating: false,
        multisigPda: '7T4ez5ZeAbZD1W3P2MVnDEM3JQVmMFFCavVwsQ86SNyE',
        vaultPda: '9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin',
        agentPermission: null,
        holdings: [],
        devnetFeedMappings: [],
        receiptsCount: 0,
        bundleSha256: null,
        evaluatedAtUtc: null,
        onOpenReceipts: () => undefined,
        publicActions: 'readonly',
        operatorUnlocked: false,
        defaultUnlockOpen: true,
      }),
    );
    expect(headerHtml).toContain('Operator Unlock');
    expect(headerHtml).toContain('readonly');
    expect(headerHtml).toContain('type="password"');
  });

  it('B3: enforces per-IP rate limiting and handles TRUST_PROXY=false vs TRUST_PROXY=true safely', async () => {
    process.env['WEB_RATE_LIMIT_READ_MAX'] = '2';
    mockState.evaluateTreasuryMock.mockResolvedValue(makeFakeEvalOutcome());

    // 1. With TRUST_PROXY=false, spoofing X-Forwarded-For cannot bypass the limit
    process.env['TRUST_PROXY'] = 'false';
    const r1 = await evaluatePost(
      new Request('http://localhost/api/evaluate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '1.1.1.1' },
        body: JSON.stringify({ mode: 'devnet', monthlyBurnUsd: 50_000 }),
      }),
    );
    const r2 = await evaluatePost(
      new Request('http://localhost/api/evaluate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '2.2.2.2' },
        body: JSON.stringify({ mode: 'devnet', monthlyBurnUsd: 50_000 }),
      }),
    );
    const r3 = await evaluatePost(
      new Request('http://localhost/api/evaluate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '3.3.3.3' },
        body: JSON.stringify({ mode: 'devnet', monthlyBurnUsd: 50_000 }),
      }),
    );
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(r3.status).toBe(429);
    expect(r3.headers.get('retry-after')).toBeTruthy();

    // 2. With TRUST_PROXY=true, rightmost client IP is isolated per caller
    getWebIpRateLimiter().reset();
    process.env['TRUST_PROXY'] = 'true';

    const p1 = await evaluatePost(
      new Request('http://localhost/api/evaluate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '9.9.9.9, 198.51.100.7' },
        body: JSON.stringify({ mode: 'devnet', monthlyBurnUsd: 50_000 }),
      }),
    );
    const p2 = await evaluatePost(
      new Request('http://localhost/api/evaluate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '8.8.8.8, 198.51.100.7' },
        body: JSON.stringify({ mode: 'devnet', monthlyBurnUsd: 50_000 }),
      }),
    );
    const p3 = await evaluatePost(
      new Request('http://localhost/api/evaluate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '7.7.7.7, 198.51.100.7' },
        body: JSON.stringify({ mode: 'devnet', monthlyBurnUsd: 50_000 }),
      }),
    );
    const pOtherClient = await evaluatePost(
      new Request('http://localhost/api/evaluate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '7.7.7.7, 198.51.100.8' },
        body: JSON.stringify({ mode: 'devnet', monthlyBurnUsd: 50_000 }),
      }),
    );

    expect(p1.status).toBe(200);
    expect(p2.status).toBe(200);
    expect(p3.status).toBe(429);
    expect(pOtherClient.status).toBe(200);
  });

  it('B5: persists last-good snapshot in RunStore and serves stale 503 UNAVAILABLE after cache restart on CoinGecko failure', async () => {
    mockState.evaluateTreasuryMock.mockResolvedValueOnce(makeFakeEvalOutcome());

    const goodRes = await evaluatePost(
      new Request('http://localhost/api/evaluate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'devnet', monthlyBurnUsd: 50_000 }),
      }),
    );
    expect(goodRes.status).toBe(200);

    // Clear in-memory cache (simulating process restart) while RunStore retains disk snapshot
    evaluateApiCache.clearMemoryOnly();

    mockState.evaluateTreasuryMock.mockResolvedValueOnce({
      status: 'UNAVAILABLE',
      mode: 'devnet',
      endpoint: 'onchain.simple.networks.tokenPrice.getAddresses',
      reason: 'CoinGecko authentication failed (401): API key expired',
      retryAfterMs: 12_000,
      receipts: [],
      traceSteps: [],
    });

    const failRes = await evaluatePost(
      new Request('http://localhost/api/evaluate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'devnet', monthlyBurnUsd: 50_000, forceRefresh: true }),
      }),
    );
    expect(failRes.status).toBe(503);
    const payload = (await failRes.json()) as {
      status: string;
      stale?: boolean;
      lastGoodAtUtc?: string;
      reason?: string;
      result?: TreasuryEvaluationResult;
    };
    expect(payload.status).toBe('UNAVAILABLE');
    expect(payload.stale).toBe(true);
    expect(typeof payload.lastGoodAtUtc).toBe('string');
    expect(payload.reason).toContain('401');
    expect(payload.result?.valuation.totalPaperUsd).toBe(500_000);
  });
});
