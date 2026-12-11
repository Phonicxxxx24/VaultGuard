'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, ExternalLink } from 'lucide-react';
import { AgentTraceConsole } from '@/components/AgentTraceConsole';
import { ConsoleSummaryBanner } from '@/components/ConsoleSummaryBanner';
import { DataReceiptsDrawer } from '@/components/DataReceiptsDrawer';
import { PolicyRulesPanel } from '@/components/PolicyRulesPanel';
import { ProposalsList } from '@/components/ProposalsList';
import { RunwayRealityCard } from '@/components/RunwayRealityCard';
import { TreasuryStatusHeader } from '@/components/TreasuryStatusHeader';
import {
  COINGECKO_ATTRIBUTION_URL,
  SQUADS_V4_PROGRAM_ID,
  type AdminResetApiResponse,
  type AgentPermissionInfo,
  type ConsoleActionLogEntry,
  type ConsoleProposalSummary,
  type DaemonRunRecord,
  type DataReceipt,
  type DevnetFeedMapping,
  type EvaluateApiResponse,
  type ExecuteSignersApiResponse,
  type GuardrailApiResponse,
  type GuardrailProofResult,
  type HumanApproveExecuteResult,
  type OperatingMode,
  type OperatorStatusApiResponse,
  type ProposalsApiResponse,
  type ProposeApiResponse,
  type PublicActionsMode,
  type RunsApiResponse,
  type TelegramTestApiResponse,
  type TreasuryEvaluationResult,
  type UnsignedProposalPreview,
  type VaultHolding,
} from '@/lib/consoleTypes';

function parseMonthlyBurn(raw: string): number | undefined {
  const num = Number(raw);
  return Number.isFinite(num) && num > 0 ? num : undefined;
}

export default function VaultGuardConsolePage() {
  const [mode, setMode] = useState<OperatingMode>('devnet');
  const [mainnetPdaInput, setMainnetPdaInput] = useState('');
  const [monthlyBurnInput, setMonthlyBurnInput] = useState('50000');

  const [evaluation, setEvaluation] = useState<TreasuryEvaluationResult | null>(null);
  const [holdings, setHoldings] = useState<VaultHolding[]>([]);
  const [devnetFeedMappings, setDevnetFeedMappings] = useState<DevnetFeedMapping[]>([]);
  const [poolNamesByMint, setPoolNamesByMint] = useState<Record<string, string>>({});
  const [agentPermission, setAgentPermission] = useState<AgentPermissionInfo | null>(null);
  const [unsignedProposalPreview, setUnsignedProposalPreview] =
    useState<UnsignedProposalPreview | null>(null);
  const [receipts, setReceipts] = useState<DataReceipt[]>([]);
  const [evaluatedAtUtc, setEvaluatedAtUtc] = useState<string | null>(null);
  const [unavailableReason, setUnavailableReason] = useState<string | null>(null);
  const [unavailableEndpoint, setUnavailableEndpoint] = useState<string | null>(null);
  const [unavailableRetryAfterMs, setUnavailableRetryAfterMs] = useState<number | null>(null);
  const [isStale, setIsStale] = useState(false);
  const [lastGoodAtUtc, setLastGoodAtUtc] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [proposals, setProposals] = useState<ConsoleProposalSummary[]>([]);
  const [proposalsMultisigPda, setProposalsMultisigPda] = useState<string | null>(null);
  const [isDirectVaultOnly, setIsDirectVaultOnly] = useState(false);
  const [proposalsNote, setProposalsNote] = useState<string | null>(null);
  const [proposalsUnavailableReason, setProposalsUnavailableReason] = useState<string | null>(null);
  const [proposalsRetryAfterMs, setProposalsRetryAfterMs] = useState<number | null>(null);
  const [proposalsLastGoodAtUtc, setProposalsLastGoodAtUtc] = useState<string | null>(null);

  const [daemonRuns, setDaemonRuns] = useState<DaemonRunRecord[]>([]);
  const [actionLogs, setActionLogs] = useState<ConsoleActionLogEntry[]>([]);
  const [guardrailProof, setGuardrailProof] = useState<GuardrailProofResult | null>(null);
  const [lastExecution, setLastExecution] = useState<HumanApproveExecuteResult | null>(null);

  const [isEvaluating, setIsEvaluating] = useState(false);
  const [isProposing, setIsProposing] = useState(false);
  const [isTestingGuardrail, setIsTestingGuardrail] = useState(false);
  const [isTestingTelegram, setIsTestingTelegram] = useState(false);
  const [isLoadingProposals, setIsLoadingProposals] = useState(false);
  const [executingTxIndex, setExecutingTxIndex] = useState<number | null>(null);

  const [publicActions, setPublicActions] = useState<PublicActionsMode>('readonly');
  const [operatorToken, setOperatorToken] = useState<string>('');
  const [operatorUnlocked, setOperatorUnlocked] = useState(false);
  const [operatorUnlockError, setOperatorUnlockError] = useState<string | null>(null);
  const [isUnlockingOperator, setIsUnlockingOperator] = useState(false);
  const [isResettingDemo, setIsResettingDemo] = useState(false);
  const [devnetConfigured, setDevnetConfigured] = useState(true);

  const [isReceiptsOpen, setIsReceiptsOpen] = useState(false);
  const [highlightedReceiptId, setHighlightedReceiptId] = useState<string | null>(null);

  const initialLoadedRef = useRef(false);

  const appendActionLog = useCallback((entry: Omit<ConsoleActionLogEntry, 'id'>) => {
    const id = `act_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    setActionLogs((prev) => [{ id, ...entry }, ...prev].slice(0, 25));
  }, []);

  const fetchOperatorStatus = useCallback(async (tokenOverride?: string): Promise<OperatorStatusApiResponse | null> => {
    try {
      const headers: Record<string, string> = {};
      if (tokenOverride && tokenOverride.trim().length > 0) {
        headers['x-demo-token'] = tokenOverride.trim();
      }
      const res = await fetch('/api/operator', { cache: 'no-store', headers });
      const data = (await res.json()) as OperatorStatusApiResponse;
      if (data.publicActions) {
        setPublicActions(data.publicActions);
      }
      if (typeof data.devnetConfigured === 'boolean') {
        setDevnetConfigured(data.devnetConfigured);
      }
      if (res.ok && data.status === 'OK') {
        setOperatorUnlocked(Boolean(data.unlocked));
      }
      return data;
    } catch {
      return null;
    }
  }, []);

  const handleUnlockOperator = async (rawToken: string): Promise<boolean> => {
    const trimmed = rawToken.trim();
    if (!trimmed) {
      return false;
    }
    setIsUnlockingOperator(true);
    setOperatorUnlockError(null);
    try {
      const res = await fetch('/api/operator', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-demo-token': trimmed,
        },
      });
      const data = (await res.json()) as OperatorStatusApiResponse;
      if (data.publicActions) {
        setPublicActions(data.publicActions);
      }
      if (!res.ok || data.status !== 'OK' || !data.unlocked) {
        setOperatorUnlocked(false);
        setOperatorUnlockError(data.error ?? `Operator unlock failed (HTTP ${res.status}).`);
        return false;
      }
      setOperatorToken(trimmed);
      setOperatorUnlocked(true);
      setOperatorUnlockError(null);
      return true;
    } catch (err) {
      setOperatorUnlocked(false);
      setOperatorUnlockError(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      setIsUnlockingOperator(false);
    }
  };

  const handleLockOperator = () => {
    setOperatorToken('');
    setOperatorUnlocked(false);
    setOperatorUnlockError(null);
  };

  const fetchRuns = useCallback(async () => {
    try {
      const res = await fetch('/api/runs?limit=20', { cache: 'no-store' });
      const data = (await res.json()) as RunsApiResponse;
      if (res.ok && data.status === 'OK') {
        setDaemonRuns(data.runs);
      }
    } catch {
      // Non-fatal on initial load
    }
  }, []);

  const fetchProposals = useCallback(
    async (targetMode: OperatingMode, pda?: string, forceRefresh = false) => {
      if (targetMode === 'mainnet' && (!pda || pda.trim().length === 0)) {
        setProposals([]);
        setProposalsMultisigPda(null);
        setIsDirectVaultOnly(false);
        setProposalsNote(null);
        return;
      }

      setIsLoadingProposals(true);
      try {
        const params = new URLSearchParams({ mode: targetMode, limit: '15' });
        if (pda && pda.trim().length > 0) {
          params.set('multisigPda', pda.trim());
        }
        if (forceRefresh) {
          params.set('forceRefresh', 'true');
        }
        const res = await fetch(`/api/proposals?${params.toString()}`, { cache: 'no-store' });
        const data = (await res.json()) as ProposalsApiResponse;
        if (res.status === 503 || data.status === 'UNAVAILABLE') {
          if (data.stale && data.proposals.length > 0) {
            setProposals(data.proposals);
            setProposalsMultisigPda(data.multisigPda);
          }
          setProposalsUnavailableReason(data.reason ?? 'Solana RPC temporarily unavailable.');
          setProposalsRetryAfterMs(data.retryAfterMs ?? null);
          setProposalsLastGoodAtUtc(data.lastGoodAtUtc ?? null);
          setProposalsNote(null);
        } else if (res.ok && data.status === 'OK') {
          setProposalsUnavailableReason(null);
          setProposalsRetryAfterMs(null);
          setProposalsLastGoodAtUtc(new Date().toISOString());
          setProposals(data.proposals);
          setProposalsMultisigPda(data.multisigPda);
          setIsDirectVaultOnly(data.isDirectVaultOnly);
          setProposalsNote(data.note ?? null);
        } else if (targetMode === 'devnet' && data.code === 'MISSING_MULTISIG_PDA') {
          setDevnetConfigured(false);
          setProposalsUnavailableReason(null);
          setProposalsRetryAfterMs(null);
          setProposals([]);
          setProposalsNote(null);
        } else {
          setProposalsUnavailableReason(null);
          setProposalsRetryAfterMs(null);
          setProposals([]);
          setProposalsNote(data.error ?? 'Unable to load Squads v4 proposals.');
        }
      } catch (err) {
        setProposals([]);
        setProposalsNote(err instanceof Error ? err.message : String(err));
      } finally {
        setIsLoadingProposals(false);
      }
    },
    [],
  );

  const runEvaluate = useCallback(
    async (
      targetMode: OperatingMode,
      targetPda?: string,
      monthlyBurnUsd?: number,
      forceRefresh = false,
    ) => {
      if (targetMode === 'mainnet' && (!targetPda || targetPda.trim().length === 0)) {
        setActionError('Enter a Mainnet Squads v4 Multisig PDA or Vault PDA to inspect.');
        return;
      }

      setIsEvaluating(true);
      setActionError(null);

      try {
        const res = await fetch('/api/evaluate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mode: targetMode,
            multisigPda: targetPda && targetPda.trim().length > 0 ? targetPda.trim() : undefined,
            monthlyBurnUsd,
            forceRefresh,
          }),
        });
        const data = (await res.json()) as EvaluateApiResponse;

        if (res.status === 503 || data.status === 'UNAVAILABLE') {
          if (data.stale && data.result) {
            setEvaluation(data.result);
            setHoldings(data.holdings ?? []);
            setDevnetFeedMappings(data.devnetFeedMappings ?? []);
            setPoolNamesByMint(data.poolNamesByMint ?? {});
            setAgentPermission(data.agentPermission ?? null);
            setUnsignedProposalPreview(data.unsignedProposalPreview ?? null);
            setReceipts(data.receipts ?? []);
            setIsStale(true);
            setLastGoodAtUtc(data.lastGoodAtUtc ?? data.result.evaluatedAtUtc);
          } else {
            setIsStale((prev) => prev || evaluation !== null);
          }
          setUnavailableReason(data.reason ?? 'Upstream data unavailable.');
          setUnavailableEndpoint(data.endpoint ?? 'upstream');
          setUnavailableRetryAfterMs(data.retryAfterMs ?? null);
          setEvaluatedAtUtc(data.evaluatedAtUtc);
          appendActionLog({
            mode: targetMode,
            timestampUtc: data.evaluatedAtUtc,
            action: 'EVALUATE',
            status: 'UNAVAILABLE',
            title: `Market/Vault Data Unavailable (${targetMode})`,
            detail: `${data.endpoint ?? 'upstream'}: ${data.reason ?? 'Unavailable'}`,
            steps: data.traceSteps ?? [],
          });
          return;
        }

        if (!res.ok || data.status === 'ERROR') {
          if (targetMode === 'devnet' && data.code === 'MISSING_MULTISIG_PDA') {
            setDevnetConfigured(false);
            setActionError(null);
            return;
          }
          const errMsg = data.error ?? `Evaluation failed (HTTP ${res.status}).`;
          setActionError(errMsg);
          appendActionLog({
            mode: targetMode,
            timestampUtc: new Date().toISOString(),
            action: 'EVALUATE',
            status: 'ERROR',
            title: `Policy Evaluation Failed (${targetMode})`,
            detail: errMsg,
            steps: data.traceSteps ?? [],
          });
          return;
        }

        setUnavailableReason(null);
        setUnavailableEndpoint(null);
        setUnavailableRetryAfterMs(null);
        setIsStale(false);
        setLastGoodAtUtc(data.evaluatedAtUtc);
        setEvaluation(data.result ?? null);
        setHoldings(data.holdings ?? []);
        setDevnetFeedMappings(data.devnetFeedMappings ?? []);
        setPoolNamesByMint(data.poolNamesByMint ?? {});
        setAgentPermission(data.agentPermission ?? null);
        setUnsignedProposalPreview(data.unsignedProposalPreview ?? null);
        setReceipts(data.receipts ?? []);
        setEvaluatedAtUtc(data.evaluatedAtUtc);

        appendActionLog({
          mode: targetMode,
          timestampUtc: data.evaluatedAtUtc,
          action: 'EVALUATE',
          status: data.result?.policyEvaluation.overallStatus === 'COMPLIANT' ? 'OK' : 'WARN',
          title: `1. Policy Check (${targetMode.toUpperCase()})`,
          detail:
            data.result?.brief.headline ??
            `Evaluated ${data.holdings?.length ?? 0} Vault 0 holding(s).`,
          steps: data.traceSteps ?? [],
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setActionError(msg);
      } finally {
        setIsEvaluating(false);
      }
    },
    [appendActionLog, evaluation],
  );

  useEffect(() => {
    if (initialLoadedRef.current) {
      return;
    }
    initialLoadedRef.current = true;
    void (async () => {
      const op = await fetchOperatorStatus();
      await fetchRuns();
      if (op?.devnetConfigured === false) {
        setDevnetConfigured(false);
        return;
      }
      await runEvaluate('devnet', undefined, parseMonthlyBurn('50000'), false);
      await fetchProposals('devnet', undefined, false);
    })();
  }, [fetchOperatorStatus, fetchProposals, fetchRuns, runEvaluate]);

  const handleModeChange = (nextMode: OperatingMode) => {
    if (nextMode === mode) {
      return;
    }
    setMode(nextMode);
    setActionError(null);
    setUnavailableReason(null);
    setUnavailableEndpoint(null);
    setUnavailableRetryAfterMs(null);
    setIsStale(false);
    setLastGoodAtUtc(null);
    setProposalsUnavailableReason(null);
    setProposalsRetryAfterMs(null);
    setProposalsLastGoodAtUtc(null);
    setEvaluation(null);
    setHoldings([]);
    setGuardrailProof(null);
    setLastExecution(null);

    if (nextMode === 'devnet') {
      if (!devnetConfigured) {
        setProposals([]);
        setProposalsMultisigPda(null);
        setProposalsNote(null);
        return;
      }
      const burn = parseMonthlyBurn(monthlyBurnInput);
      void (async () => {
        await runEvaluate('devnet', undefined, burn, false);
        await fetchProposals('devnet', undefined, false);
      })();
    } else if (mainnetPdaInput.trim().length > 0) {
      const burn = parseMonthlyBurn(monthlyBurnInput);
      const pda = mainnetPdaInput.trim();
      void (async () => {
        await runEvaluate('mainnet', pda, burn, false);
        await fetchProposals('mainnet', pda, false);
      })();
    } else {
      setEvaluation(null);
      setHoldings([]);
      setAgentPermission(null);
      setUnsignedProposalPreview(null);
      setProposals([]);
      setProposalsMultisigPda(null);
      setProposalsNote(null);
    }
  };

  const handleEvaluateSubmit = () => {
    const burn = parseMonthlyBurn(monthlyBurnInput);
    const pda = mode === 'mainnet' ? mainnetPdaInput.trim() : undefined;
    void (async () => {
      await runEvaluate(mode, pda, burn, true);
      await fetchProposals(mode, pda, true);
      if (mode === 'devnet') {
        await fetchRuns();
      }
    })();
  };

  const handleDraftProposal = async () => {
    if (mode !== 'devnet') {
      return;
    }
    setIsProposing(true);
    setActionError(null);

    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (operatorToken) {
        headers['x-demo-token'] = operatorToken;
      }
      const res = await fetch('/api/propose', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          mode: 'devnet',
          monthlyBurnUsd: parseMonthlyBurn(monthlyBurnInput),
        }),
      });
      const data = (await res.json()) as ProposeApiResponse;

      if (res.status === 503 || data.status === 'UNAVAILABLE') {
        setUnavailableReason(data.reason ?? 'Market data unavailable.');
        setUnavailableEndpoint(data.endpoint ?? 'upstream');
        setIsStale((prev) => prev || evaluation !== null);
        appendActionLog({
          mode: 'devnet',
          timestampUtc: new Date().toISOString(),
          action: 'PROPOSE',
          status: 'UNAVAILABLE',
          title: '2. Proposal Draft Halted (Data Unavailable)',
          detail: data.reason ?? 'Upstream unavailable',
          steps: data.traceSteps ?? [],
        });
        return;
      }

      if (!res.ok || data.status === 'ERROR') {
        const msg = data.error ?? `Proposal draft failed (HTTP ${res.status}).`;
        setActionError(msg);
        appendActionLog({
          mode: 'devnet',
          timestampUtc: new Date().toISOString(),
          action: 'PROPOSE',
          status: 'ERROR',
          title: '2. Draft Tranche 1 Proposal Failed',
          detail: msg,
          steps: data.traceSteps ?? [],
        });
        return;
      }

      if (data.evaluation) {
        setEvaluation(data.evaluation);
        setReceipts(data.receipts ?? data.evaluation.receipts);
        setEvaluatedAtUtc(data.evaluation.evaluatedAtUtc);
      }
      if (data.proposals) {
        setProposals(data.proposals);
      }

      if (data.status === 'SKIPPED') {
        const skipDetail =
          data.reason === 'ACTIVE_PROPOSAL_EXISTS'
            ? `Cooldown active: Proposal #${String(data.existingTransactionIndex ?? '?')} (${data.existingProposalPda ?? ''}) is already Active on Devnet.`
            : `Skipped proposal draft (${data.reason ?? 'SKIPPED'}).`;

        appendActionLog({
          mode: 'devnet',
          timestampUtc: new Date().toISOString(),
          action: 'PROPOSE',
          status: 'SKIPPED',
          title: `2. Draft Skipped (${data.reason ?? 'SKIPPED'})`,
          detail: skipDetail,
          proposalPda: data.existingProposalPda,
          steps: data.traceSteps ?? [],
        });
        return;
      }

      const prop = data.proposal;
      appendActionLog({
        mode: 'devnet',
        timestampUtc: new Date().toISOString(),
        action: 'PROPOSE',
        status: 'OK',
        title: `2. Drafted Squads v4 Proposal #${String(prop?.transactionIndex ?? '?')}`,
        detail: `Initiate-only agent submitted VaultTransaction + Proposal (${prop?.memoTag ?? ''}) for ${data.selectedPlan?.symbol ?? 'volatile asset'}.`,
        proposalPda: prop?.proposalPda,
        vaultTxSignature: prop?.vaultTxSignature,
        proposalSignature: prop?.proposalSignature,
        steps: data.traceSteps ?? [],
      });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsProposing(false);
    }
  };

  const activeProposal = proposals.find((p) => p.status === 'Active') ?? null;

  const handleTestGuardrail = async () => {
    if (mode !== 'devnet') {
      return;
    }
    setIsTestingGuardrail(true);
    setActionError(null);

    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (operatorToken) {
        headers['x-demo-token'] = operatorToken;
      }
      const res = await fetch('/api/test-guardrail', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          mode: 'devnet',
          transactionIndex: activeProposal?.transactionIndex,
        }),
      });
      const data = (await res.json()) as GuardrailApiResponse;

      if (!res.ok || data.status === 'ERROR' || !data.guardrailProof) {
        const msg = data.error ?? `Guardrail test failed (HTTP ${res.status}).`;
        setActionError(msg);
        appendActionLog({
          timestampUtc: new Date().toISOString(),
          action: 'GUARDRAIL_PROOF',
          status: 'ERROR',
          title: '3. Agent Self-Approval Test Not Run',
          detail: msg,
          steps: [],
        });
        return;
      }

      const proof = data.guardrailProof;
      setGuardrailProof(proof);
      const proofDetail =
        proof.rejectionSummary ||
        `Agent mask=${proof.permissionsMask} rejected by ${proof.programId ?? 'unknown program'} with ${proof.errorName}${proof.errorCode !== null ? ` (code ${proof.errorCode})` : ''}.`;
      appendActionLog({
        mode: 'devnet',
        timestampUtc: proof.verifiedAtUtc,
        action: 'GUARDRAIL_PROOF',
        status: 'OK',
        title: `3. Onchain Guardrail Proven (Proposal #${proof.transactionIndex})`,
        detail: proofDetail,
        proposalPda: proof.proposalPda,
        steps: [
          {
            step: 'Guardrail Proof',
            status: 'OK',
            detail: `${proof.errorName} (${proof.errorCode !== null ? String(proof.errorCode) : 'no code'}): ${proof.errorMessage}`,
            durationMs: 0,
            timestampUtc: proof.verifiedAtUtc,
          },
        ],
      });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsTestingGuardrail(false);
    }
  };

  const handleExecuteAsHumans = async (transactionIndex: number) => {
    if (mode !== 'devnet') {
      return;
    }
    setExecutingTxIndex(transactionIndex);
    setActionError(null);

    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (operatorToken) {
        headers['x-demo-token'] = operatorToken;
      }
      const res = await fetch('/api/signers/execute', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          mode: 'devnet',
          transactionIndex,
        }),
      });
      const data = (await res.json()) as ExecuteSignersApiResponse;

      if (!res.ok || data.status === 'ERROR' || !data.execution) {
        const msg = data.error ?? `2/2 Human execution failed (HTTP ${res.status}).`;
        setActionError(msg);
        appendActionLog({
          timestampUtc: new Date().toISOString(),
          action: 'SIGNERS_EXECUTE',
          status: 'ERROR',
          title: `2/2 Human Approve & Execute Failed (#${transactionIndex})`,
          detail: msg,
          steps: [],
        });
        return;
      }

      const exec = data.execution;
      setLastExecution(exec);
      if (data.proposals) {
        setProposals(data.proposals);
      }

      appendActionLog({
        mode: 'devnet',
        timestampUtc: new Date().toISOString(),
        action: 'SIGNERS_EXECUTE',
        status: 'OK',
        title: `2/2 Human Signers Approved & Executed Proposal #${exec.transactionIndex}`,
        detail: `Vault 0 rebalance transfer confirmed on Devnet (${exec.executeSignature.slice(0, 14)}...). Re-evaluating Vault 0 balances.`,
        proposalPda: exec.proposalPda,
        approve1Signature: exec.approve1Signature || undefined,
        approve2Signature: exec.approve2Signature || undefined,
        executeSignature: exec.executeSignature,
        steps: [],
      });

      await runEvaluate('devnet', undefined, parseMonthlyBurn(monthlyBurnInput), false);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setExecutingTxIndex(null);
    }
  };

  const handleSendTelegramPing = async () => {
    setIsTestingTelegram(true);
    setActionError(null);

    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (operatorToken) {
        headers['x-demo-token'] = operatorToken;
      }
      const res = await fetch('/api/notify/test', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          mode,
          summary: evaluation?.brief.headline,
        }),
      });
      const data = (await res.json()) as TelegramTestApiResponse;

      if (!res.ok || data.status === 'ERROR') {
        const msg = data.error ?? `Telegram test ping failed (HTTP ${res.status}).`;
        setActionError(msg);
        appendActionLog({
          timestampUtc: new Date().toISOString(),
          action: 'TELEGRAM_PING',
          status: 'ERROR',
          title: 'Telegram Test Ping Failed',
          detail: msg,
          steps: [],
        });
        return;
      }

      if (data.status === 'SKIPPED') {
        appendActionLog({
          timestampUtc: new Date().toISOString(),
          action: 'TELEGRAM_PING',
          status: 'SKIPPED',
          title: 'Telegram Test Ping Skipped',
          detail: data.reason ?? 'Telegram bot credentials are not configured on the server.',
          steps: [],
        });
        return;
      }

      appendActionLog({
        timestampUtc: new Date().toISOString(),
        action: 'TELEGRAM_PING',
        status: 'OK',
        title: 'Telegram Test Ping Delivered',
        detail: `Sent HTML alert to configured Telegram chat (messageId=${String(data.messageId ?? 'ok')}).`,
        steps: [],
      });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsTestingTelegram(false);
    }
  };

  const handleResetDemo = async () => {
    if (mode !== 'devnet' || !operatorToken) {
      return;
    }
    setIsResettingDemo(true);
    setActionError(null);
    setOperatorUnlockError(null);

    try {
      const res = await fetch('/api/admin/reset', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-demo-token': operatorToken,
        },
        body: JSON.stringify({ mode: 'devnet' }),
      });
      const data = (await res.json()) as AdminResetApiResponse;
      if (!res.ok || data.status !== 'OK' || !data.resetResult) {
        const msg = data.error ?? `Devnet demo reset failed (HTTP ${res.status}).`;
        setActionError(msg);
        setOperatorUnlockError(msg);
        return;
      }
      await runEvaluate('devnet', undefined, parseMonthlyBurn(monthlyBurnInput), true);
      await fetchProposals('devnet', undefined, true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setActionError(msg);
      setOperatorUnlockError(msg);
    } finally {
      setIsResettingDemo(false);
    }
  };

  const handleSelectReceiptId = (receiptId: string) => {
    setHighlightedReceiptId(receiptId);
    setIsReceiptsOpen(true);
  };

  const activeMultisigPda =
    evaluation?.multisigPda ?? agentPermission?.multisigPda ?? proposalsMultisigPda ?? null;
  const activeVaultPda = evaluation?.vaultPda ?? agentPermission?.vaultPda ?? null;

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-[1380px] flex-col gap-5 px-4 py-6 sm:px-6 lg:px-8">
      <TreasuryStatusHeader
        mode={mode}
        onModeChange={handleModeChange}
        mainnetPdaInput={mainnetPdaInput}
        onMainnetPdaInputChange={setMainnetPdaInput}
        monthlyBurnInput={monthlyBurnInput}
        onMonthlyBurnInputChange={setMonthlyBurnInput}
        onEvaluateSubmit={handleEvaluateSubmit}
        isEvaluating={isEvaluating}
        multisigPda={activeMultisigPda}
        vaultPda={activeVaultPda}
        agentPermission={agentPermission}
        holdings={holdings}
        devnetFeedMappings={devnetFeedMappings}
        receiptsCount={receipts.length}
        bundleSha256={evaluation?.brief.receiptBundleSha256}
        evaluatedAtUtc={evaluatedAtUtc}
        onOpenReceipts={() => {
          setHighlightedReceiptId(null);
          setIsReceiptsOpen(true);
        }}
        publicActions={publicActions}
        operatorUnlocked={operatorUnlocked}
        operatorUnlockError={operatorUnlockError}
        isUnlockingOperator={isUnlockingOperator}
        isResettingDemo={isResettingDemo}
        onUnlockOperator={handleUnlockOperator}
        onLockOperator={handleLockOperator}
        onResetDemo={() => void handleResetDemo()}
        devnetConfigured={devnetConfigured}
      />

      <ConsoleSummaryBanner
        evaluation={evaluation}
        proposals={proposals}
        mode={mode}
        isEvaluating={isEvaluating}
        isStale={isStale || Boolean(unavailableReason)}
      />

      {mode === 'devnet' && !devnetConfigured ? (
        <div
          role="status"
          className="vg-glass-panel flex flex-col gap-3 border-2 border-[var(--vg-border)] px-4 py-3 text-xs sm:flex-row sm:items-center sm:justify-between"
        >
          <div>
            <div className="font-bold text-[var(--vg-ink)]">
              Devnet Sandbox Not Initialized — Mainnet Read Mode Ready
            </div>
            <p className="mt-1 text-[var(--vg-ink-secondary)]">
              Devnet Squads v4 environment variables are not configured yet. Run{' '}
              <code className="vg-card px-1.5 py-0.5 font-mono font-semibold text-[var(--vg-ink)]">
                npm run setup:devnet
              </code>{' '}
              (setup:devnet) to bootstrap a Devnet treasury, or inspect any live Mainnet Squads v4
              Multisig PDA immediately in Mainnet Read Mode.
            </p>
          </div>
          <button
            type="button"
            onClick={() => handleModeChange('mainnet')}
            className="vg-btn-mint shrink-0 px-3 py-1.5 text-xs font-bold"
          >
            Switch to Mainnet Read Mode
          </button>
        </div>
      ) : null}

      {actionError ? (
        <div
          role="alert"
          className="vg-status-block flex items-start justify-between gap-3 border-2 px-4 py-3 text-xs font-medium"
        >
          <div className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{actionError}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionError(null)}
            className="vg-btn-cream shrink-0 px-2 py-0.5 text-[11px] font-semibold"
          >
            Dismiss
          </button>
        </div>
      ) : null}

      <RunwayRealityCard
        evaluation={evaluation}
        poolNamesByMint={poolNamesByMint}
        unavailableReason={unavailableReason}
        unavailableEndpoint={unavailableEndpoint}
        unavailableRetryAfterMs={unavailableRetryAfterMs}
        isStale={isStale}
        lastGoodAtUtc={lastGoodAtUtc}
        isLoading={isEvaluating}
        mode={mode}
        onSelectReceiptId={handleSelectReceiptId}
      />

      <PolicyRulesPanel
        evaluation={evaluation}
        unsignedProposalPreview={unsignedProposalPreview}
        mode={mode}
        onSelectReceiptId={handleSelectReceiptId}
      />

      <AgentTraceConsole
        mode={mode}
        evaluation={evaluation}
        actionLogs={actionLogs}
        daemonRuns={daemonRuns}
        proposals={proposals}
        guardrailProof={guardrailProof}
        activeProposalTxIndex={activeProposal?.transactionIndex ?? null}
        isEvaluating={isEvaluating}
        isProposing={isProposing}
        isTestingGuardrail={isTestingGuardrail}
        isTestingTelegram={isTestingTelegram}
        onRunPolicyCheck={handleEvaluateSubmit}
        onDraftProposal={() => void handleDraftProposal()}
        onTestGuardrail={() => void handleTestGuardrail()}
        onSendTelegramPing={() => void handleSendTelegramPing()}
        onRefreshRuns={() => void fetchRuns()}
        onSelectReceiptId={handleSelectReceiptId}
        publicActions={publicActions}
        operatorUnlocked={operatorUnlocked}
        devnetConfigured={devnetConfigured}
      />

      <ProposalsList
        mode={mode}
        multisigPda={activeMultisigPda}
        proposals={proposals}
        isDirectVaultOnly={isDirectVaultOnly}
        proposalsNote={proposalsNote}
        proposalsUnavailableReason={proposalsUnavailableReason}
        proposalsRetryAfterMs={proposalsRetryAfterMs}
        proposalsLastGoodAtUtc={proposalsLastGoodAtUtc}
        isLoading={isLoadingProposals}
        executingTxIndex={executingTxIndex}
        lastExecution={lastExecution}
        publicActions={publicActions}
        operatorUnlocked={operatorUnlocked}
        devnetConfigured={devnetConfigured}
        onRefreshProposals={() =>
          void fetchProposals(mode, mode === 'mainnet' ? mainnetPdaInput.trim() : undefined, true)
        }
        onExecuteAsHumans={(txIdx) => void handleExecuteAsHumans(txIdx)}
      />

      <footer className="flex flex-col items-start justify-between gap-2 border-t-2 border-[var(--vg-border-soft)] px-1 pt-4 pb-6 text-xs text-[var(--vg-ink-secondary)] sm:flex-row sm:items-center">
        <div className="font-mono text-[11px] font-medium">
          Squads v4 Program: {SQUADS_V4_PROGRAM_ID} · Agent Permission: Initiate-Only (Mask 1)
        </div>
        <a
          href={COINGECKO_ATTRIBUTION_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 font-semibold text-[var(--vg-ink)] underline decoration-[var(--vg-border)] underline-offset-2"
        >
          <span>Market &amp; onchain data powered by CoinGecko API</span>
          <ExternalLink className="h-3 w-3" />
        </a>
      </footer>

      <DataReceiptsDrawer
        isOpen={isReceiptsOpen}
        onClose={() => setIsReceiptsOpen(false)}
        receipts={receipts}
        bundleSha256={evaluation?.brief.receiptBundleSha256}
        highlightedReceiptId={highlightedReceiptId}
      />
    </main>
  );
}
