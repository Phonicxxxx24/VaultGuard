import type {
  ConsoleProposalSummary,
  OperatingMode,
  TreasuryEvaluationResult,
} from '@/lib/consoleTypes';
import { formatUsd } from '@/lib/formatters';

export interface PlainEnglishConsoleSummary {
  statusBadge: 'HEALTHY' | 'ACTION NEEDED' | 'EXIT BLOCKED' | 'PENDING';
  tone: 'pass' | 'warn' | 'block' | 'neutral';
  brokenRulesCount: number;
  sentence: string;
}

export function buildConsolePlainEnglishSummary(input: {
  evaluation: TreasuryEvaluationResult | null;
  proposals: readonly ConsoleProposalSummary[];
  mode: OperatingMode;
  isEvaluating?: boolean;
}): PlainEnglishConsoleSummary {
  const { evaluation, proposals, mode, isEvaluating = false } = input;

  if (!evaluation) {
    return {
      statusBadge: 'PENDING',
      tone: 'neutral',
      brokenRulesCount: 0,
      sentence: isEvaluating
        ? 'Evaluating Squads Vault 0 holdings against live CoinGecko liquidity pools to compare paper vs. realizable USD, count broken rules, and check what the agent should propose.'
        : 'Run a live evaluation to compare paper vs. realizable treasury USD, see broken policy rules, and review what the agent proposed.',
    };
  }

  const paperUsd = formatUsd(evaluation.valuation.paperTotalUsd, 0);
  const realizableUsd = formatUsd(evaluation.valuation.realizableTotalUsd, 0);
  const brokenRulesCount = evaluation.policyEvaluation.rules.filter(
    (r) => r.status === 'BREACH' || r.status === 'BLOCKED' || r.status === 'UNVERIFIED',
  ).length;
  const rulesPhrase = `${brokenRulesCount} broken policy ${brokenRulesCount === 1 ? 'rule' : 'rules'}`;

  const activeProposals = proposals.filter((p) => p.status === 'Active');
  const firstPlan = evaluation.trancheSummary?.plans[0];
  const firstTranche = firstPlan?.tranches[0];

  if (evaluation.policyEvaluation.overallStatus === 'COMPLIANT' && brokenRulesCount === 0) {
    return {
      statusBadge: 'HEALTHY',
      tone: 'pass',
      brokenRulesCount,
      sentence: `Vault 0 holds ${paperUsd} on paper vs. ${realizableUsd} realizable after AMM slippage with ${rulesPhrase}, so the agent proposed no rebalance.`,
    };
  }

  if (activeProposals.length > 0) {
    const active = activeProposals[0]!;
    const trancheText =
      firstPlan && firstTranche
        ? ` to sell ${formatUsd(firstTranche.usdAmount, 0)} of ${firstPlan.symbol} in Tranche 1`
        : '';
    return {
      statusBadge: evaluation.policyEvaluation.overallStatus === 'BLOCKED' ? 'EXIT BLOCKED' : 'ACTION NEEDED',
      tone: evaluation.policyEvaluation.overallStatus === 'BLOCKED' ? 'block' : 'warn',
      brokenRulesCount,
      sentence: `Vault 0 holds ${paperUsd} on paper vs. ${realizableUsd} realizable with ${rulesPhrase}, and the agent has ${activeProposals.length} Active Squads v4 proposal (#${active.transactionIndex})${trancheText} awaiting human 2-of-2 approval.`,
    };
  }

  if (evaluation.policyEvaluation.overallStatus === 'BLOCKED') {
    const blockedRuleReasons = Array.from(
      new Set(
        evaluation.policyEvaluation.rules
          .filter((r) => r.status === 'BLOCKED' || r.status === 'UNVERIFIED')
          .map((r) => r.ruleId),
      ),
    );
    const reason =
      blockedRuleReasons.length > 0
        ? blockedRuleReasons.join(', ')
        : evaluation.policyEvaluation.blockedAssets.length > 0
          ? `blocked assets (${evaluation.policyEvaluation.blockedAssets.join(', ')})`
          : 'safety guardrails';
    return {
      statusBadge: 'EXIT BLOCKED',
      tone: 'block',
      brokenRulesCount,
      sentence: `Vault 0 holds ${paperUsd} on paper vs. ${realizableUsd} realizable with ${rulesPhrase}, and autonomous proposing is blocked (${reason}) so the agent drafted no proposal.`,
    };
  }

  if (firstPlan && firstTranche) {
    const modeNote =
      mode === 'mainnet'
        ? `staged a read-only Tranche 1 plan to sell ${formatUsd(firstTranche.usdAmount, 0)} of ${firstPlan.symbol} (${firstPlan.tranches.length} tranches total) without signing`
        : `staged Tranche 1 to sell ${formatUsd(firstTranche.usdAmount, 0)} of ${firstPlan.symbol} (${firstPlan.tranches.length} tranches total) for Initiate-only proposal drafting`;
    return {
      statusBadge: 'ACTION NEEDED',
      tone: 'warn',
      brokenRulesCount,
      sentence: `Vault 0 holds ${paperUsd} on paper vs. ${realizableUsd} realizable with ${rulesPhrase}, and the agent ${modeNote}.`,
    };
  }

  return {
    statusBadge: 'ACTION NEEDED',
    tone: 'warn',
    brokenRulesCount,
    sentence: `Vault 0 holds ${paperUsd} on paper vs. ${realizableUsd} realizable with ${rulesPhrase}, and no onchain rebalance proposal is active.`,
  };
}
