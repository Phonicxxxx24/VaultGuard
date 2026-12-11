import fs from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { findWorkspaceRootDir, type TreasuryEvaluationResult } from '@vaultguard/core';
import { AgentTraceConsole } from '@/components/AgentTraceConsole';
import { ConsoleSummaryBanner } from '@/components/ConsoleSummaryBanner';
import { LandingShowcase } from '@/components/LandingShowcase';
import { PolicyRulesPanel } from '@/components/PolicyRulesPanel';
import { ProposalsList } from '@/components/ProposalsList';
import { RunwayRealityCard } from '@/components/RunwayRealityCard';
import { H1_TOOLTIP_TERMS } from '@/components/TermTooltip';
import { TreasuryStatusHeader } from '@/components/TreasuryStatusHeader';
import { buildConsolePlainEnglishSummary } from '@/lib/consoleSummary';
import type { AgentPermissionInfo, ConsoleProposalSummary } from '@/lib/consoleTypes';
import { computeStage2Benchmark } from '@/lib/stage2Benchmark';

const SAMPLE_MULTISIG = '7T4ez5ZeAbZD1W3P2MVnDEM3JQVmMFFCavVwsQ86SNyE';
const SAMPLE_VAULT = '9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin';

function makeSampleAgentPermission(): AgentPermissionInfo {
  return {
    checkedOnchain: true,
    mode: 'devnet',
    multisigPda: SAMPLE_MULTISIG,
    vaultPda: SAMPLE_VAULT,
    threshold: 2,
    memberCount: 3,
    agentPubkey: 'Agent11111111111111111111111111111111111111',
    permissionsMask: 1,
    canInitiate: true,
    canVote: false,
    canExecute: false,
    isInitiateOnly: true,
    label: 'Initiate-only (Mask 1)',
    members: [],
  };
}

function makeSampleEvaluation(overallStatus: 'BREACH' | 'COMPLIANT' | 'BLOCKED'): TreasuryEvaluationResult {
  const brokenStatus = overallStatus === 'COMPLIANT' ? 'PASS' : 'BREACH';

  return {
    evaluatedAtUtc: '2026-12-09T12:00:00.000Z',
    mode: 'devnet',
    multisigPda: SAMPLE_MULTISIG,
    vaultPda: SAMPLE_VAULT,
    policy: {
      minStableRunwayMonths: 6,
      maxSingleVolatileWeight: 0.35,
      maxImpactPerTranche: 0.015,
      maxDailyVolumeShare: 0.05,
      minPoolLiquidityUsd: 50_000,
      minGtScore: 40,
      maxTop10HolderPct: 60,
      maxSpotPoolDivergencePct: 0.05,
      activeProposalCooldownSec: 600,
      tokenMappings: {},
    },
    valuation: {
      paperTotalUsd: 448_963,
      realizableTotalUsd: 421_120,
      liquidityHaircutUsd: 27_843,
      liquidityHaircutPct: 6.2,
      stablePaperUsd: 120_000,
      volatilePaperUsd: 328_963,
      assets: [
        {
          mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
          symbol: 'USDC',
          name: 'USD Coin',
          decimals: 6,
          balance: 120_000,
          priceUsd: 1,
          paperValueUsd: 120_000,
          realizableValueUsd: 120_000,
          liquidityHaircutUsd: 0,
          fullLiquidationImpact: 0,
          isIlliquidExitBlocked: false,
          portfolioWeight: 0.267,
          poolLiquidityUsd: 5_000_000,
          quoteReserveUsd: 2_500_000,
          poolVolume24hUsd: 2_000_000,
          effectiveDailyVolumeUsd: 2_000_000,
          volumeBasis: 'min(vol24h, median7d)',
          isStablecoin: true,
          weightReceiptIds: ['chain_vault1'],
          haircutReceiptIds: ['rcpt_pool1'],
          receiptIds: ['chain_vault1', 'rcpt_spot1'],
        },
        {
          mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
          symbol: 'JUP',
          name: 'Jupiter',
          decimals: 6,
          balance: 328_963,
          priceUsd: 1,
          paperValueUsd: 328_963,
          realizableValueUsd: 301_120,
          liquidityHaircutUsd: 27_843,
          fullLiquidationImpact: 0.084,
          isIlliquidExitBlocked: false,
          portfolioWeight: 0.733,
          poolLiquidityUsd: 1_200_000,
          quoteReserveUsd: 600_000,
          poolVolume24hUsd: 450_000,
          effectiveDailyVolumeUsd: 400_000,
          volumeBasis: 'min(vol24h, median7d)',
          isStablecoin: false,
          weightReceiptIds: ['chain_vault1'],
          haircutReceiptIds: ['rcpt_pool1'],
          receiptIds: ['chain_vault1', 'rcpt_spot1', 'rcpt_pool1'],
        },
      ],
      paperTotalReceiptIds: ['rcpt_spot1'],
      stablePaperReceiptIds: ['rcpt_spot1'],
      realizableTotalReceiptIds: ['rcpt_pool1'],
      liquidityHaircutReceiptIds: ['rcpt_pool1'],
    },
    policyEvaluation: {
      overallStatus,
      monthlyBurnUsd: 50_000,
      burnValid: true,
      stableRunwayMonths: 2.4,
      paperRunwayMonths: 8.98,
      realizableRunwayMonths: 8.42,
      stableRunwayDeficitUsd: 180_000,
      unallocatedDeficitUsd: 0,
      hasBlockedExit: overallStatus === 'BLOCKED',
      blockedAssets: overallStatus === 'BLOCKED' ? ['JUP'] : [],
      rules: [
        {
          ruleId: 'MIN_STABLE_RUNWAY',
          label: 'Minimum Stablecoin Runway',
          status: brokenStatus,
          actualValue: 2.4,
          thresholdValue: 6,
          unit: 'months',
          detail: 'Stablecoin runway is 2.40 months.',
        },
        {
          ruleId: 'MAX_SINGLE_VOLATILE_WEIGHT',
          label: 'Single Volatile Concentration',
          status: brokenStatus,
          actualValue: 0.733,
          thresholdValue: 0.35,
          unit: 'ratio',
          detail: 'JUP weight exceeds 35%.',
        },
        ...(overallStatus === 'BLOCKED'
          ? [
              {
                ruleId: 'PRICE_DIVERGENCE' as const,
                label: 'Spot vs Pool Price Divergence',
                status: 'BLOCKED' as const,
                actualValue: 9.2,
                thresholdValue: 5.0,
                unit: 'percent' as const,
                detail: 'Spot vs pool divergence exceeds 5.0%.',
              },
            ]
          : []),
      ],
      trimAllocations: [],
      stableRunwayReceiptIds: ['rcpt_spot1'],
      paperRunwayReceiptIds: ['rcpt_spot1'],
      realizableRunwayReceiptIds: ['rcpt_pool1'],
    },
    trancheSummary: {
      totalTargetTrimUsd: overallStatus === 'COMPLIANT' ? 0 : 171_826,
      totalNaiveSlippageUsd: 12_500,
      totalTranchedSlippageUsd: 3_100,
      totalSlippageSavedUsd: 9_400,
      hasBlockedPlan: overallStatus === 'BLOCKED',
      plans:
        overallStatus === 'COMPLIANT'
          ? []
          : [
              {
                mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
                symbol: 'JUP',
                priceUsd: 1,
                targetTrimUsd: 171_826,
                targetTrimTokens: 171_826,
                quoteReserveUsd: 600_000,
                poolLiquidityUsd: 1_200_000,
                poolVolume24hUsd: 450_000,
                effectiveDailyVolumeUsd: 400_000,
                volumeBasis: 'min(vol24h, median7d)',
                naiveImpact: 0.223,
                naiveImpactPct: 22.3,
                naiveBlockedByImpact: true,
                naiveSlippageUsd: 12_500,
                maxSafeTrancheUsd: 17_860,
                chunkSizeUsd: 17_860,
                trancheCount: 10,
                maxTrancheImpact: 0.0148,
                maxTrancheImpactPct: 1.48,
                tranchedSlippageUsd: 3_100,
                slippageSavedUsd: 9_400,
                blocked: false,
                citedReceiptIds: ['rcpt_pool1'],
                tranches: [
                  {
                    trancheNumber: 1,
                    totalTranches: 10,
                    usdAmount: 17_860,
                    tokenAmount: 17_860,
                    estimatedImpact: 0.0148,
                    estimatedImpactPct: 1.48,
                    estimatedSlippageUsd: 310,
                    volumeShare: 0.0446,
                  },
                ],
              },
            ],
    },
    brief: {
      headline: 'Treasury Policy Evaluation',
      summary: 'Summary',
      bulletPoints: ['Bullet 1'],
      receiptBundleSha256: 'abc123def4567890abc123def4567890',
      citedReceiptIds: ['chain_vault1', 'rcpt_spot1'],
    },
    receipts: [],
  };
}

describe('Part 7 E1 & H1 Console & Attribution Checks', () => {
  it('H1: ConsoleSummaryBanner produces a plain-English one-sentence summary citing paper vs realizable, broken rules, and proposal state', () => {
    const proposals: ConsoleProposalSummary[] = [
      {
        transactionIndex: 12,
        proposalPda: 'Prop111111111111111111111111111111111111111',
        transactionPda: 'Tx11111111111111111111111111111111111111111',
        status: 'Active',
        threshold: 2,
        approvedCount: 0,
        approvedMembers: [],
        rejectedMembers: [],
        cancelledMembers: [],
        creator: null,
        memo: 'VG|T1/10|RECEIPT:abc',
        squadsBackupUrl: 'https://backup.app.squads.so',
        explorerProposalUrl: 'https://explorer.solana.com/address/test?cluster=devnet',
      },
    ];

    const breachSummary = buildConsolePlainEnglishSummary({
      evaluation: makeSampleEvaluation('BREACH'),
      proposals,
      mode: 'devnet',
    });
    expect(breachSummary.brokenRulesCount).toBe(2);
    expect(breachSummary.sentence).toContain('$448,963');
    expect(breachSummary.sentence).toContain('$421,120');
    expect(breachSummary.sentence).toContain('2 broken policy rules');
    expect(breachSummary.sentence).toContain('proposal (#12)');
    expect(breachSummary.sentence).toContain('$17,860');

    const healthySummary = buildConsolePlainEnglishSummary({
      evaluation: makeSampleEvaluation('COMPLIANT'),
      proposals: [],
      mode: 'mainnet',
    });
    expect(healthySummary.brokenRulesCount).toBe(0);
    expect(healthySummary.sentence).toContain('0 broken policy rules');
    expect(healthySummary.sentence).toContain('proposed no rebalance');

    const blockedSummary = buildConsolePlainEnglishSummary({
      evaluation: makeSampleEvaluation('BLOCKED'),
      proposals: [],
      mode: 'devnet',
    });
    expect(blockedSummary.statusBadge).toBe('EXIT BLOCKED');
    expect(blockedSummary.sentence).toContain('PRICE_DIVERGENCE');

    const bannerHtml = renderToStaticMarkup(
      createElement(ConsoleSummaryBanner, {
        evaluation: makeSampleEvaluation('BREACH'),
        proposals,
        mode: 'devnet',
      }),
    );
    expect(bannerHtml).toContain('Plain-English Summary');
    expect(bannerHtml).toContain('Broken rules: 2');
    expect(bannerHtml).toContain(breachSummary.sentence);
  });

  it('H1: renders "?" tooltips for all 10 required terms and collapses all 4 console tables by default', () => {
    const evalData = makeSampleEvaluation('BREACH');
    const agentPermission = makeSampleAgentPermission();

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
        multisigPda: evalData.multisigPda,
        vaultPda: evalData.vaultPda,
        agentPermission,
        holdings: [],
        devnetFeedMappings: [],
        receiptsCount: 2,
        bundleSha256: evalData.brief.receiptBundleSha256,
        evaluatedAtUtc: evalData.evaluatedAtUtc,
        onOpenReceipts: () => undefined,
      }),
    );

    const runwayHtml = renderToStaticMarkup(
      createElement(RunwayRealityCard, {
        evaluation: evalData,
        poolNamesByMint: {},
        unavailableReason: null,
        unavailableEndpoint: null,
        isLoading: false,
        mode: 'devnet',
      }),
    );

    const rulesHtml = renderToStaticMarkup(
      createElement(PolicyRulesPanel, {
        evaluation: evalData,
        unsignedProposalPreview: null,
        mode: 'devnet',
        onSelectReceiptId: () => undefined,
      }),
    );

    const traceHtml = renderToStaticMarkup(
      createElement(AgentTraceConsole, {
        mode: 'devnet',
        evaluation: evalData,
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
      }),
    );

    const proposalsHtml = renderToStaticMarkup(
      createElement(ProposalsList, {
        mode: 'devnet',
        multisigPda: evalData.multisigPda ?? null,
        proposals: [],
        isDirectVaultOnly: false,
        proposalsNote: null,
        isLoading: false,
        executingTxIndex: null,
        lastExecution: null,
        onRefreshProposals: () => undefined,
        onExecuteAsHumans: () => undefined,
      }),
    );

    const combinedConsoleHtml = [
      headerHtml,
      runwayHtml,
      rulesHtml,
      traceHtml,
      proposalsHtml,
    ].join('\n');

    for (const termKey of Object.keys(H1_TOOLTIP_TERMS)) {
      expect(combinedConsoleHtml).toContain(`data-tooltip-term="${termKey}"`);
    }
    expect(combinedConsoleHtml).toContain('>?<');

    // Every table wrapper uses <details> without open attribute (collapsed by default)
    expect(runwayHtml).toContain('data-collapsible-table="holdings"');
    expect(rulesHtml).toContain('data-collapsible-table="policy-rules"');
    expect(rulesHtml).toContain('data-collapsible-table="tranche-plan"');
    expect(proposalsHtml).toContain('data-collapsible-table="proposals"');
    expect(combinedConsoleHtml).not.toMatch(/<details[^>]*\bopen(?=[=\s>])/i);

    // No neon glows or CSS gradients
    expect(combinedConsoleHtml.toLowerCase()).not.toContain('gradient');
    expect(combinedConsoleHtml.toLowerCase()).not.toContain('neon');
  });

  it('E1: displays Powered by CoinGecko API attribution on / and /console and avoids gradients in CSS', () => {
    const bench = computeStage2Benchmark();
    const landingHtml = renderToStaticMarkup(
      createElement(LandingShowcase, {
        benchmark: bench,
        mcpEndpointUrl: 'http://localhost:4001/mcp',
      }),
    );
    expect(landingHtml).toContain('Powered by CoinGecko API');
    expect(landingHtml).toContain('https://www.coingecko.com/en/api');

    const headerHtml = renderToStaticMarkup(
      createElement(TreasuryStatusHeader, {
        mode: 'mainnet',
        onModeChange: () => undefined,
        mainnetPdaInput: '',
        onMainnetPdaInputChange: () => undefined,
        monthlyBurnInput: '50000',
        onMonthlyBurnInputChange: () => undefined,
        onEvaluateSubmit: () => undefined,
        isEvaluating: false,
        multisigPda: null,
        vaultPda: null,
        agentPermission: null,
        holdings: [],
        devnetFeedMappings: [],
        receiptsCount: 0,
        bundleSha256: null,
        evaluatedAtUtc: null,
        onOpenReceipts: () => undefined,
      }),
    );
    expect(headerHtml).toContain('Powered by CoinGecko API');
    expect(headerHtml).toContain('https://www.coingecko.com/en/api');

    const globalsCss = fs.readFileSync(
      path.join(findWorkspaceRootDir(), 'apps', 'web', 'src', 'app', 'globals.css'),
      'utf8',
    );
    expect(globalsCss.toLowerCase()).not.toContain('gradient');
    expect(globalsCss.toLowerCase()).not.toContain('neon');
  });
});
