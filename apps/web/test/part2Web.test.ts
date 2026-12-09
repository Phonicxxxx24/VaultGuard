import { Keypair } from '@solana/web3.js';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { VaultHoldingsSnapshot } from '@vaultguard/core';

const mockState = vi.hoisted(() => ({
  evaluateTreasuryMock: vi.fn(),
  fetchSquadsMultisigAccountMock: vi.fn(),
  listSquadsProposalsMock: vi.fn(),
  enrichProposalsMock: vi.fn(),
}));

vi.mock('@vaultguard/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@vaultguard/core')>();
  return {
    ...actual,
    evaluateTreasury: mockState.evaluateTreasuryMock,
    fetchSquadsMultisigAccount: mockState.fetchSquadsMultisigAccountMock,
    listSquadsProposals: mockState.listSquadsProposalsMock,
  };
});

vi.mock('@/lib/proposalEnrichment', () => ({
  enrichProposalsWithSignatures: mockState.enrichProposalsMock,
}));

import { POST as evaluatePost } from '@/app/api/evaluate/route';
import { GET as proposalsGet } from '@/app/api/proposals/route';
import { AgentTraceConsole } from '@/components/AgentTraceConsole';
import { LandingShowcase } from '@/components/LandingShowcase';
import { PolicyRulesPanel } from '@/components/PolicyRulesPanel';
import { ProposalsList } from '@/components/ProposalsList';
import { RunwayRealityCard } from '@/components/RunwayRealityCard';
import { evaluateApiCache, proposalsApiCache } from '@/lib/apiCache';
import type { EvaluateApiResponse, ProposalsApiResponse } from '@/lib/consoleTypes';
import { explorerUrl } from '@/lib/formatters';
import { computeStage2Benchmark } from '@/lib/stage2Benchmark';
import {
  SolanaConfigError,
  SolanaRpcUnavailableError,
  type TreasuryEvaluationResult,
} from '@vaultguard/core';

function makeOkEvaluationOutcome(monthlyBurnUsd = 50_000, mode: 'devnet' | 'mainnet' = 'devnet') {
  const multisigPda = '7T4ez5ZeAbZD1W3P2MVnDEM3JQVmMFFCavVwsQ86SNyE';
  const vaultPda = '9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin';
  const result: TreasuryEvaluationResult = {
    evaluatedAtUtc: '2026-12-09T12:00:00.000Z',
    mode,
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
      assets: [
        {
          mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
          symbol: 'USDC',
          name: 'USD Coin',
          decimals: 6,
          balance: 200_000,
          priceUsd: 1,
          isStablecoin: true,
          paperValueUsd: 200_000,
          portfolioWeight: 0.5,
          poolLiquidityUsd: 0,
          quoteReserveUsd: 0,
          poolVolume24hUsd: 0,
          effectiveDailyVolumeUsd: 0,
          volumeBasis: 'vol24h_fallback',
          fullLiquidationImpact: 0,
          realizableValueUsd: 200_000,
          liquidityHaircutUsd: 0,
          isIlliquidExitBlocked: false,
          chainReceiptId: 'chain_000111222333',
          spotPriceReceiptId: 'rcpt_spot11122233',
          weightReceiptIds: ['chain_000111222333', 'rcpt_spot11122233'],
          haircutReceiptIds: ['chain_000111222333', 'rcpt_spot11122233'],
          receiptIds: ['chain_000111222333', 'rcpt_spot11122233'],
        },
      ],
      paperTotalUsd: 200_000,
      stablePaperUsd: 200_000,
      volatilePaperUsd: 0,
      realizableTotalUsd: 200_000,
      liquidityHaircutUsd: 0,
      liquidityHaircutPct: 0,
      paperTotalReceiptIds: ['chain_000111222333', 'rcpt_spot11122233'],
      stablePaperReceiptIds: ['chain_000111222333', 'rcpt_spot11122233'],
      realizableTotalReceiptIds: ['chain_000111222333', 'rcpt_spot11122233'],
      liquidityHaircutReceiptIds: [],
    },
    policyEvaluation: {
      overallStatus: 'BREACH',
      monthlyBurnUsd,
      burnValid: true,
      stableRunwayMonths: 200_000 / monthlyBurnUsd,
      paperRunwayMonths: 200_000 / monthlyBurnUsd,
      realizableRunwayMonths: 200_000 / monthlyBurnUsd,
      stableRunwayReceiptIds: ['chain_000111222333', 'rcpt_spot11122233'],
      paperRunwayReceiptIds: ['chain_000111222333', 'rcpt_spot11122233'],
      realizableRunwayReceiptIds: ['chain_000111222333', 'rcpt_spot11122233'],
      stableRunwayDeficitUsd: Math.max(0, 6 * monthlyBurnUsd - 200_000),
      unallocatedDeficitUsd: 0,
      hasBlockedExit: false,
      blockedAssets: [],
      rules: [
        {
          ruleId: 'EXIT_RISK',
          label: 'Token Security Exit Risk (USDC)',
          assetSymbol: 'USDC',
          status: 'EXEMPT',
          actualValue: 79.2,
          thresholdValue: 40,
          unit: 'score',
          detail: 'EXEMPT (Reference stablecoin): mintAuthority=true, top10=41.54%, gtScore=79.2.',
          citedReceiptIds: ['rcpt_info11122233'],
        },
        {
          ruleId: 'EXIT_RISK',
          label: 'Token Security Exit Risk (NEWTOK)',
          assetSymbol: 'NEWTOK',
          status: 'UNVERIFIED',
          actualValue: null,
          thresholdValue: 40,
          unit: 'score',
          detail: 'EXIT_RISK_UNVERIFIED: NEWTOK missing/unknown gtScore.',
          citedReceiptIds: ['chain_000111222333'],
        },
      ],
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
      headline: `[${mode.toUpperCase()}] BREACH: burn=${monthlyBurnUsd}`,
      summary: 'Deterministic summary.',
      bulletPoints: [],
      citedReceiptIds: ['chain_000111222333', 'rcpt_spot11122233'],
      receiptBundleSha256: 'a'.repeat(64),
    },
    receipts: [
      {
        id: 'chain_000111222333',
        endpoint: 'solana.rpc.vaultRead',
        params: { slot: 123 },
        fetchedAtUtc: '2026-12-09T12:00:00.000Z',
        summaryValue: 'slot=123',
        sha256: 'b'.repeat(64),
      },
    ],
  };

  const holdingsSnapshot: VaultHoldingsSnapshot = {
    mode,
    inputAddress: multisigPda,
    multisigPda,
    vaultPda,
    slot: 123,
    multisigSummary: null,
    holdings: [
      {
        onchainMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
        feedMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
        symbol: 'USDC',
        name: 'USD Coin',
        decimals: 6,
        balance: 200_000,
        rawAmount: '200000000000',
        isNativeSol: false,
        isStablecoin: true,
        tokenProgramId: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
        tokenAccountAddress: vaultPda,
        mappedFromDevnet: false,
      },
    ],
    chainReceipt: result.receipts[0]!,
    readAtUtc: '2026-12-09T12:00:00.000Z',
  };

  return {
    status: 'OK' as const,
    result,
    holdingsSnapshot,
    marketSnapshots: {},
    unsignedProposalPreview: null,
    traceSteps: [],
  };
}

describe('Part 2 Web API & Console Integrity (A1, A3, A4, A5, A6, A7, A8, A10, A11)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    evaluateApiCache.clearAll();
    proposalsApiCache.clearAll();
    process.env['SQUADS_DEVNET_MULTISIG_PDA'] = '7T4ez5ZeAbZD1W3P2MVnDEM3JQVmMFFCavVwsQ86SNyE';
  });

  it('A4: TtlRouteCache lives on globalThis and /api/evaluate cache key varies by mode, burn, and includeOhlcv', async () => {
    const g = globalThis as unknown as { __vaultguardApiCacheState?: { evaluateCache: unknown; proposalsCache: unknown } };
    expect(g.__vaultguardApiCacheState?.evaluateCache).toBe(evaluateApiCache);
    expect(g.__vaultguardApiCacheState?.proposalsCache).toBe(proposalsApiCache);

    mockState.evaluateTreasuryMock.mockImplementation(async (opts: { monthlyBurnUsd?: number; mode: 'devnet' | 'mainnet' }) =>
      makeOkEvaluationOutcome(opts.monthlyBurnUsd ?? 50_000, opts.mode),
    );

    const pda = '7T4ez5ZeAbZD1W3P2MVnDEM3JQVmMFFCavVwsQ86SNyE';

    // 1. Devnet burn=50000 (cold)
    const res1 = await evaluatePost(
      new Request('http://localhost/api/evaluate', {
        method: 'POST',
        body: JSON.stringify({ mode: 'devnet', multisigPda: pda, monthlyBurnUsd: 50_000 }),
      }),
    );
    const data1 = (await res1.json()) as EvaluateApiResponse;
    expect(res1.status).toBe(200);
    expect(data1.cached).toBe(false);
    expect(data1.result?.policyEvaluation.monthlyBurnUsd).toBe(50_000);

    // 2. Same inputs -> cache hit
    const res2 = await evaluatePost(
      new Request('http://localhost/api/evaluate', {
        method: 'POST',
        body: JSON.stringify({ mode: 'devnet', multisigPda: pda, monthlyBurnUsd: 50_000 }),
      }),
    );
    const data2 = (await res2.json()) as EvaluateApiResponse;
    expect(data2.cached).toBe(true);
    expect(mockState.evaluateTreasuryMock).toHaveBeenCalledTimes(1);

    // 3. Different monthlyBurnUsd (75000) -> cache miss
    const res3 = await evaluatePost(
      new Request('http://localhost/api/evaluate', {
        method: 'POST',
        body: JSON.stringify({ mode: 'devnet', multisigPda: pda, monthlyBurnUsd: 75_000 }),
      }),
    );
    const data3 = (await res3.json()) as EvaluateApiResponse;
    expect(data3.cached).toBe(false);
    expect(data3.result?.policyEvaluation.monthlyBurnUsd).toBe(75_000);
    expect(mockState.evaluateTreasuryMock).toHaveBeenCalledTimes(2);

    // 4. Different mode (mainnet) -> cache miss
    const res4 = await evaluatePost(
      new Request('http://localhost/api/evaluate', {
        method: 'POST',
        body: JSON.stringify({ mode: 'mainnet', multisigPda: pda, monthlyBurnUsd: 50_000 }),
      }),
    );
    const data4 = (await res4.json()) as EvaluateApiResponse;
    expect(data4.cached).toBe(false);
    expect(data4.mode).toBe('mainnet');
    expect(mockState.evaluateTreasuryMock).toHaveBeenCalledTimes(3);

    // 5. Different includeOhlcv (false) -> cache miss
    const res5 = await evaluatePost(
      new Request('http://localhost/api/evaluate', {
        method: 'POST',
        body: JSON.stringify({
          mode: 'devnet',
          multisigPda: pda,
          monthlyBurnUsd: 50_000,
          includeOhlcv: false,
        }),
      }),
    );
    const data5 = (await res5.json()) as EvaluateApiResponse;
    expect(data5.cached).toBe(false);
    expect(mockState.evaluateTreasuryMock).toHaveBeenCalledTimes(4);
  });

  it('A3 (stubbed failing RPC and CoinGecko): /api/evaluate returns 503 UNAVAILABLE with retryAfterMs and stale last-good snapshot', async () => {
    const pda = '7T4ez5ZeAbZD1W3P2MVnDEM3JQVmMFFCavVwsQ86SNyE';

    // Prime last-good snapshot
    mockState.evaluateTreasuryMock.mockResolvedValueOnce(makeOkEvaluationOutcome(50_000, 'devnet'));
    const okRes = await evaluatePost(
      new Request('http://localhost/api/evaluate', {
        method: 'POST',
        body: JSON.stringify({ mode: 'devnet', multisigPda: pda, monthlyBurnUsd: 50_000 }),
      }),
    );
    expect(okRes.status).toBe(200);

    // Stub failing CoinGecko response
    mockState.evaluateTreasuryMock.mockResolvedValueOnce({
      status: 'UNAVAILABLE',
      mode: 'devnet',
      endpoint: 'onchain.simple.networks.tokenPrice.getAddresses',
      reason: 'CoinGecko rate limit exceeded (429)',
      retryAfterMs: 60_000,
      receipts: [],
      traceSteps: [],
    });

    const cgFailRes = await evaluatePost(
      new Request('http://localhost/api/evaluate', {
        method: 'POST',
        body: JSON.stringify({
          mode: 'devnet',
          multisigPda: pda,
          monthlyBurnUsd: 50_000,
          forceRefresh: true,
        }),
      }),
    );
    const cgFailBody = (await cgFailRes.json()) as EvaluateApiResponse;
    expect(cgFailRes.status).toBe(503);
    expect(cgFailRes.headers.get('Retry-After')).toBe('60');
    expect(cgFailBody.status).toBe('UNAVAILABLE');
    expect(cgFailBody.retryAfterMs).toBe(60_000);
    expect(cgFailBody.stale).toBe(true);
    expect(cgFailBody.lastGoodAtUtc).toBeTruthy();
    expect(cgFailBody.result?.valuation.paperTotalUsd).toBe(200_000);

    // Stub failing/exhausted Solana RPC error
    mockState.evaluateTreasuryMock.mockRejectedValueOnce(
      new SolanaRpcUnavailableError('solana.rpc.devnet', 'Solana RPC 429 retries exhausted', 15_000, 429),
    );
    const rpcFailRes = await evaluatePost(
      new Request('http://localhost/api/evaluate', {
        method: 'POST',
        body: JSON.stringify({
          mode: 'devnet',
          multisigPda: pda,
          monthlyBurnUsd: 50_000,
          forceRefresh: true,
        }),
      }),
    );
    const rpcFailBody = (await rpcFailRes.json()) as EvaluateApiResponse;
    expect(rpcFailRes.status).toBe(503);
    expect(rpcFailRes.headers.get('Retry-After')).toBe('15');
    expect(rpcFailBody.status).toBe('UNAVAILABLE');
    expect(rpcFailBody.retryAfterMs).toBe(15_000);
    expect(rpcFailBody.stale).toBe(true);
    expect(rpcFailBody.result?.valuation.paperTotalUsd).toBe(200_000);
  });

  it('A3 & A11: /api/proposals returns 503 UNAVAILABLE with stale snapshot on RPC failure and 400 on invalid/non-Squads address', async () => {
    const pda = '7T4ez5ZeAbZD1W3P2MVnDEM3JQVmMFFCavVwsQ86SNyE';

    // Invalid base58 -> 400
    const badBase58Res = await proposalsGet(
      new Request('http://localhost/api/proposals?mode=mainnet&multisigPda=not-base58!!!'),
    );
    expect(badBase58Res.status).toBe(400);

    // Non-Squads address -> 400
    const randomAddr = Keypair.generate().publicKey.toBase58();
    mockState.fetchSquadsMultisigAccountMock.mockRejectedValueOnce(
      new SolanaConfigError('Not a Squads v4 Multisig account', 'NON_SQUADS_ADDRESS'),
    );
    const nonSquadsRes = await proposalsGet(
      new Request(`http://localhost/api/proposals?mode=mainnet&multisigPda=${randomAddr}`),
    );
    expect(nonSquadsRes.status).toBe(400);

    // Prime valid proposals response
    mockState.fetchSquadsMultisigAccountMock.mockResolvedValueOnce({
      threshold: 2,
      transactionIndex: 1,
    });
    mockState.listSquadsProposalsMock.mockResolvedValueOnce([
      {
        transactionIndex: 1,
        proposalPda: pda,
        transactionPda: pda,
        status: 'Active',
        threshold: 2,
        approvedCount: 0,
        approvedMembers: [],
        rejectedMembers: [],
        cancelledMembers: [],
        creator: pda,
        memo: 'VG|T1/6|RECEIPT:aaaaaaaaaaaaaaaa',
        accountKeys: [],
        squadsBackupUrl: 'https://backup.app.squads.so',
        explorerProposalUrl: `https://explorer.solana.com/address/${pda}?cluster=devnet`,
      },
    ]);
    mockState.enrichProposalsMock.mockImplementationOnce(async ({ proposals }) => proposals);

    const okPropRes = await proposalsGet(
      new Request(`http://localhost/api/proposals?mode=devnet&multisigPda=${pda}`),
    );
    expect(okPropRes.status).toBe(200);

    // Subsequent RPC exhaustion -> 503 UNAVAILABLE + stale proposals
    mockState.fetchSquadsMultisigAccountMock.mockRejectedValueOnce(
      new SolanaRpcUnavailableError('solana.rpc.devnet', 'RPC 429 retries exhausted', 20_000, 429),
    );
    const failPropRes = await proposalsGet(
      new Request(`http://localhost/api/proposals?mode=devnet&multisigPda=${pda}&forceRefresh=true`),
    );
    const failPropBody = (await failPropRes.json()) as ProposalsApiResponse;
    expect(failPropRes.status).toBe(503);
    expect(failPropRes.headers.get('Retry-After')).toBe('20');
    expect(failPropBody.status).toBe('UNAVAILABLE');
    expect(failPropBody.retryAfterMs).toBe(20_000);
    expect(failPropBody.stale).toBe(true);
    expect(failPropBody.proposals).toHaveLength(1);
  });

  it('A11: /api/evaluate returns typed 400 (never 500) on missing, invalid base58, or non-Squads Mainnet PDA', async () => {
    // Missing mainnet multisigPda
    const missingRes = await evaluatePost(
      new Request('http://localhost/api/evaluate', {
        method: 'POST',
        body: JSON.stringify({ mode: 'mainnet' }),
      }),
    );
    expect(missingRes.status).toBe(400);

    // Invalid base58
    const invalidRes = await evaluatePost(
      new Request('http://localhost/api/evaluate', {
        method: 'POST',
        body: JSON.stringify({ mode: 'mainnet', multisigPda: '0OIl-invalid' }),
      }),
    );
    expect(invalidRes.status).toBe(400);

    // Valid base58 non-Squads address
    const nonSquads = Keypair.generate().publicKey.toBase58();
    mockState.evaluateTreasuryMock.mockRejectedValueOnce(
      new SolanaConfigError('Address is not a Squads v4 Multisig account', 'NON_SQUADS_ADDRESS'),
    );
    const nonSquadsRes = await evaluatePost(
      new Request('http://localhost/api/evaluate', {
        method: 'POST',
        body: JSON.stringify({ mode: 'mainnet', multisigPda: nonSquads }),
      }),
    );
    expect(nonSquadsRes.status).toBe(400);
  });

  it('A1, A3, A5, A6, A7, A8, A10, A11 UI rendering: stale banner, EXEMPT/UNVERIFIED badges, real guardrail text, disabled buttons, and Stage 2 benchmark', () => {
    // A6 formatters check
    expect(explorerUrl('address', 'abc', 'devnet')).toBe(
      'https://explorer.solana.com/address/abc?cluster=devnet',
    );
    expect(explorerUrl('address', 'abc', 'mainnet')).toBe(
      'https://explorer.solana.com/address/abc',
    );

    // A10 benchmark computation + LandingShowcase label
    const bench = computeStage2Benchmark();
    expect(Math.abs(bench.slippageSavedUsd - 3139.81)).toBeLessThanOrEqual(0.01);
    const landingHtml = renderToStaticMarkup(
      createElement(LandingShowcase, {
        benchmark: bench,
        mcpEndpointUrl: 'http://localhost:4001/mcp',
        initialStepId: 2,
      }),
    );
    expect(landingHtml).toContain('synthetic example, modeled');
    expect(landingHtml).toContain('$3,139.81');
    expect(landingHtml).not.toContain('$3,140.54');

    // A3 stale banner + A8 receipt IDs in RunwayRealityCard
    const sampleOutcome = makeOkEvaluationOutcome(50_000, 'devnet');
    const runwayHtml = renderToStaticMarkup(
      createElement(RunwayRealityCard, {
        evaluation: sampleOutcome.result,
        poolNamesByMint: {},
        unavailableReason: 'Solana RPC unreachable',
        unavailableEndpoint: 'solana.rpc.devnet',
        unavailableRetryAfterMs: 15_000,
        isStale: true,
        lastGoodAtUtc: '2026-12-09T12:00:00.000Z',
        isLoading: false,
        mode: 'devnet',
      }),
    );
    expect(runwayHtml).toContain('UNAVAILABLE — Showing Stale Last-Good Snapshot');
    expect(runwayHtml).toContain('chain_000111222333');
    expect(runwayHtml).toContain('rcpt_spot11122233');

    // A1 EXEMPT + A2 UNVERIFIED in PolicyRulesPanel
    const rulesHtml = renderToStaticMarkup(
      createElement(PolicyRulesPanel, {
        evaluation: sampleOutcome.result,
        unsignedProposalPreview: null,
        mode: 'devnet',
        onSelectReceiptId: () => {},
      }),
    );
    expect(rulesHtml).toContain('EXEMPT');
    expect(rulesHtml).toContain('UNVERIFIED');
    expect(rulesHtml).toContain('gtScore=79.2');

    // A5 guardrail proof card + A7 disabled button 3 when no proposal + A11 Read-only on Mainnet
    const consoleDevnetNoPropHtml = renderToStaticMarkup(
      createElement(AgentTraceConsole, {
        mode: 'devnet',
        evaluation: sampleOutcome.result,
        actionLogs: [],
        daemonRuns: [],
        proposals: [],
        guardrailProof: {
          passed: true,
          agentPubkey: 'Agent11111111111111111111111111111111111111',
          multisigPda: '7T4ez5ZeAbZD1W3P2MVnDEM3JQVmMFFCavVwsQ86SNyE',
          proposalPda: 'Prop111111111111111111111111111111111111111',
          transactionIndex: 1,
          permissionsMask: 1,
          hasInitiate: true,
          hasVote: false,
          hasExecute: false,
          errorName: 'Unauthorized',
          errorCode: 6004,
          programId: 'SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf',
          preflightUsed: true,
          rejectedInPreflight: true,
          txSignature: null,
          rejectionSummary:
            'Rejected in preflight simulation (preflight enabled) by SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf with Unauthorized (code 6004) — zero fees burned.',
          errorMessage: 'Unauthorized',
          logs: [],
          verifiedAtUtc: '2026-12-09T12:00:00.000Z',
        },
        activeProposalTxIndex: null,
        isEvaluating: false,
        isProposing: false,
        isTestingGuardrail: false,
        isTestingTelegram: false,
        onRunPolicyCheck: () => {},
        onDraftProposal: () => {},
        onTestGuardrail: () => {},
        onSendTelegramPing: () => {},
        onRefreshRuns: () => {},
        onSelectReceiptId: () => {},
      }),
    );
    expect(consoleDevnetNoPropHtml).toContain('SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf');
    expect(consoleDevnetNoPropHtml).toContain('Preflight: used');
    expect(consoleDevnetNoPropHtml).toMatch(/disabled=""[^>]*title="Draft a proposal first/);

    const consoleMainnetHtml = renderToStaticMarkup(
      createElement(AgentTraceConsole, {
        mode: 'mainnet',
        evaluation: sampleOutcome.result,
        actionLogs: [],
        daemonRuns: [],
        proposals: [],
        guardrailProof: null,
        activeProposalTxIndex: 1,
        isEvaluating: false,
        isProposing: false,
        isTestingGuardrail: false,
        isTestingTelegram: false,
        onRunPolicyCheck: () => {},
        onDraftProposal: () => {},
        onTestGuardrail: () => {},
        onSendTelegramPing: () => {},
        onRefreshRuns: () => {},
        onSelectReceiptId: () => {},
      }),
    );
    expect(consoleMainnetHtml).toContain('Read-only on Mainnet');

    const proposalsMainnetHtml = renderToStaticMarkup(
      createElement(ProposalsList, {
        mode: 'mainnet',
        multisigPda: '7T4ez5ZeAbZD1W3P2MVnDEM3JQVmMFFCavVwsQ86SNyE',
        proposals: [
          {
            transactionIndex: 1,
            proposalPda: '7T4ez5ZeAbZD1W3P2MVnDEM3JQVmMFFCavVwsQ86SNyE',
            transactionPda: '7T4ez5ZeAbZD1W3P2MVnDEM3JQVmMFFCavVwsQ86SNyE',
            status: 'Active',
            threshold: 2,
            approvedCount: 0,
            approvedMembers: [],
            rejectedMembers: [],
            cancelledMembers: [],
            creator: null,
            memo: null,
            accountKeys: [],
            squadsBackupUrl: 'https://backup.app.squads.so',
            explorerProposalUrl: 'https://explorer.solana.com/address/7T4ez5ZeAbZD1W3P2MVnDEM3JQVmMFFCavVwsQ86SNyE',
          },
        ],
        isDirectVaultOnly: false,
        proposalsNote: null,
        isLoading: false,
        executingTxIndex: null,
        lastExecution: null,
        onRefreshProposals: () => {},
        onExecuteAsHumans: () => {},
      }),
    );
    expect(proposalsMainnetHtml).toContain('Read-only on Mainnet');
  });
});
