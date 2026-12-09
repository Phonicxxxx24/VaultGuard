import type {
  AssetTranchePlan,
  AssetValuation,
  DataReceipt,
  DevnetFeedMapping,
  GuardrailProofResult,
  HumanApproveExecuteResult,
  MultisigAccountSummary,
  MultisigMemberSummary,
  OperatingMode,
  OverallPolicyStatus,
  PolicyConfig,
  PolicyEvaluation,
  PolicyRuleResult,
  PortfolioValuation,
  ProposeTrancheResult,
  ResetDevnetDemoResult,
  SquadsProposalSummary,
  TraceStep,
  TranchePlanSummary,
  TreasuryBrief,
  TreasuryEvaluationResult,
  UnsignedProposalPreview,
  VaultHolding,
} from '@vaultguard/core';

export type {
  AssetTranchePlan,
  AssetValuation,
  DataReceipt,
  DevnetFeedMapping,
  GuardrailProofResult,
  HumanApproveExecuteResult,
  MultisigAccountSummary,
  MultisigMemberSummary,
  OperatingMode,
  OverallPolicyStatus,
  PolicyConfig,
  PolicyEvaluation,
  PolicyRuleResult,
  PortfolioValuation,
  ProposeTrancheResult,
  ResetDevnetDemoResult,
  SquadsProposalSummary,
  TraceStep,
  TranchePlanSummary,
  TreasuryBrief,
  TreasuryEvaluationResult,
  UnsignedProposalPreview,
  VaultHolding,
};

export const COINGECKO_ATTRIBUTION_URL = 'https://www.coingecko.com/en/api';
export const SQUADS_BACKUP_APP_URL = 'https://backup.app.squads.so';
export const SQUADS_V4_PROGRAM_ID = 'SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf';

export interface ProposalTxSignatureLink {
  label: string;
  signature: string;
  explorerUrl: string;
}

export type ConsoleProposalSummary = SquadsProposalSummary & {
  txSignatures?: ProposalTxSignatureLink[];
};

export interface AgentPermissionInfo {
  checkedOnchain: boolean;
  mode: OperatingMode;
  multisigPda: string | null;
  vaultPda: string | null;
  threshold: number | null;
  memberCount: number;
  agentPubkey: string | null;
  permissionsMask: number | null;
  canInitiate: boolean;
  canVote: boolean;
  canExecute: boolean;
  isInitiateOnly: boolean;
  label: string;
  members: MultisigMemberSummary[];
}

export interface EvaluateApiResponse {
  status: 'OK' | 'UNAVAILABLE' | 'ERROR';
  mode: OperatingMode;
  evaluatedAtUtc: string;
  cached?: boolean;
  stale?: boolean;
  lastGoodAtUtc?: string;
  retryAfterMs?: number;
  code?: string;
  result?: TreasuryEvaluationResult;
  holdings?: VaultHolding[];
  devnetFeedMappings?: DevnetFeedMapping[];
  poolNamesByMint?: Record<string, string>;
  agentPermission?: AgentPermissionInfo;
  unsignedProposalPreview?: UnsignedProposalPreview | null;
  traceSteps: TraceStep[];
  receipts: DataReceipt[];
  endpoint?: string;
  reason?: string;
  error?: string;
}

export type PublicActionsMode = 'readonly' | 'limited' | 'full';

export interface ProposeApiResponse {
  status: 'PROPOSED' | 'SKIPPED' | 'UNAVAILABLE' | 'ERROR';
  reason?: string;
  code?: string;
  retryAfterMs?: number;
  evaluation?: TreasuryEvaluationResult;
  selectedPlan?: AssetTranchePlan | null;
  proposal?: Extract<ProposeTrancheResult, { skipped: false }>;
  existingTransactionIndex?: number;
  existingProposalPda?: string;
  memoTag?: string;
  endpoint?: string;
  traceSteps: TraceStep[];
  receipts: DataReceipt[];
  proposals?: ConsoleProposalSummary[];
  error?: string;
}

export interface GuardrailApiResponse {
  status: 'OK' | 'ERROR';
  guardrailProof?: GuardrailProofResult;
  code?: string;
  retryAfterMs?: number;
  error?: string;
}

export interface ExecuteSignersApiResponse {
  status: 'OK' | 'ERROR';
  execution?: HumanApproveExecuteResult;
  updatedHoldings?: VaultHolding[];
  vaultPda?: string;
  readAtUtc?: string;
  proposals?: ConsoleProposalSummary[];
  code?: string;
  retryAfterMs?: number;
  error?: string;
}

export interface ProposalsApiResponse {
  status: 'OK' | 'UNAVAILABLE' | 'ERROR';
  mode: OperatingMode;
  multisigPda: string | null;
  vaultPda: string | null;
  threshold: number | null;
  transactionIndex: number | null;
  isDirectVaultOnly: boolean;
  squadsBackupUrl: string;
  cached?: boolean;
  stale?: boolean;
  lastGoodAtUtc?: string;
  retryAfterMs?: number;
  endpoint?: string;
  reason?: string;
  code?: string;
  proposals: ConsoleProposalSummary[];
  note?: string;
  error?: string;
}

export interface DaemonRunRecord {
  runId: string;
  timestampUtc: string;
  mode: 'devnet';
  multisigPda: string | null;
  vaultPda: string | null;
  outcomeStatus:
    | 'COMPLIANT'
    | 'PROPOSED'
    | 'SKIPPED_COOLDOWN'
    | 'BLOCKED'
    | 'UNAVAILABLE'
    | 'ERROR';
  overallPolicyStatus: string | null;
  paperTotalUsd: number | null;
  realizableTotalUsd: number | null;
  liquidityHaircutUsd: number | null;
  stableRunwayMonths: number | null;
  cooldown: {
    checked: boolean;
    inCooldown: boolean;
    existingTransactionIndex?: number;
    existingProposalPda?: string;
    existingMemo?: string | null;
  };
  proposal: {
    transactionIndex: number;
    proposalPda: string;
    transactionPda: string;
    vaultTxSignature: string;
    proposalSignature: string;
    memoTag: string;
  } | null;
  receiptCount: number;
  receiptBundleSha256: string | null;
  briefHeadline: string | null;
  errorMessage?: string;
  traceSteps: TraceStep[];
}

export interface RunsApiResponse {
  status: 'OK' | 'ERROR';
  runs: DaemonRunRecord[];
  totalCount: number;
  logPath: string;
  error?: string;
}

export interface TelegramTestApiResponse {
  status: 'OK' | 'SKIPPED' | 'ERROR';
  sent: boolean;
  messageId?: number;
  reason?: string;
  code?: string;
  retryAfterMs?: number;
  error?: string;
}

export interface OperatorStatusApiResponse {
  status: 'OK' | 'ERROR';
  publicActions: PublicActionsMode;
  tokenConfigured: boolean;
  unlocked: boolean;
  devnetConfigured?: boolean;
  code?: string;
  error?: string;
}

export interface AdminResetApiResponse {
  status: 'OK' | 'ERROR';
  resetResult?: ResetDevnetDemoResult;
  code?: string;
  retryAfterMs?: number;
  error?: string;
}

export interface ConsoleActionLogEntry {
  id: string;
  mode?: OperatingMode;
  timestampUtc: string;
  action: 'EVALUATE' | 'PROPOSE' | 'GUARDRAIL_PROOF' | 'SIGNERS_EXECUTE' | 'TELEGRAM_PING';
  status: 'OK' | 'SKIPPED' | 'WARN' | 'UNAVAILABLE' | 'ERROR';
  title: string;
  detail: string;
  steps: TraceStep[];
  proposalPda?: string;
  vaultTxSignature?: string;
  proposalSignature?: string;
  approve1Signature?: string;
  approve2Signature?: string;
  executeSignature?: string;
  links?: Array<{ label: string; url: string }>;
}
