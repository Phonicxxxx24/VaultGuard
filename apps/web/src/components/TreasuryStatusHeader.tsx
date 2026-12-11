'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Bot,
  Check,
  Copy,
  Database,
  ExternalLink,
  KeyRound,
  Lock,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Unlock,
  X,
} from 'lucide-react';
import { TermTooltip } from '@/components/TermTooltip';
import { ThemeToggle } from '@/components/ThemeToggle';
import {
  COINGECKO_ATTRIBUTION_URL,
  type AgentPermissionInfo,
  type DevnetFeedMapping,
  type OperatingMode,
  type PublicActionsMode,
  type VaultHolding,
} from '@/lib/consoleTypes';
import {
  formatUtcTimestamp,
  getExplorerAddressUrl,
  shortenAddress,
} from '@/lib/formatters';

interface TreasuryStatusHeaderProps {
  mode: OperatingMode;
  onModeChange: (mode: OperatingMode) => void;
  mainnetPdaInput: string;
  onMainnetPdaInputChange: (value: string) => void;
  monthlyBurnInput: string;
  onMonthlyBurnInputChange: (value: string) => void;
  onEvaluateSubmit: () => void;
  isEvaluating: boolean;
  multisigPda: string | null | undefined;
  vaultPda: string | null | undefined;
  agentPermission: AgentPermissionInfo | null | undefined;
  holdings: VaultHolding[];
  devnetFeedMappings: DevnetFeedMapping[];
  receiptsCount: number;
  bundleSha256: string | null | undefined;
  evaluatedAtUtc: string | null | undefined;
  onOpenReceipts: () => void;
  publicActions?: PublicActionsMode;
  operatorUnlocked?: boolean;
  operatorUnlockError?: string | null;
  isUnlockingOperator?: boolean;
  isResettingDemo?: boolean;
  onUnlockOperator?: (token: string) => Promise<boolean>;
  onLockOperator?: () => void;
  onResetDemo?: () => void;
  defaultUnlockOpen?: boolean;
  devnetConfigured?: boolean;
}

const EXAMPLE_MCP_PROMPTS = [
  "What's new with VaultGuard? Call get_agent_activity to summarize recent daemon runs, active proposals, and guardrail status.",
  'Evaluate our Squads v4 treasury policy and show Paper vs. Realizable Runway with cited CoinGecko receipt IDs.',
  'Simulate splitting a $50,000 exit into liquidity-safe tranches using effectiveDailyVolume = min(24h, 7d median).',
  "Verify the agent's Initiate-only onchain guardrail against the latest Active Devnet proposal.",
];

export function TreasuryStatusHeader({
  mode,
  onModeChange,
  mainnetPdaInput,
  onMainnetPdaInputChange,
  monthlyBurnInput,
  onMonthlyBurnInputChange,
  onEvaluateSubmit,
  isEvaluating,
  multisigPda,
  vaultPda,
  agentPermission,
  holdings,
  devnetFeedMappings,
  receiptsCount,
  bundleSha256,
  evaluatedAtUtc,
  onOpenReceipts,
  publicActions = 'full',
  operatorUnlocked = false,
  operatorUnlockError = null,
  isUnlockingOperator = false,
  isResettingDemo = false,
  onUnlockOperator,
  onLockOperator,
  onResetDemo,
  defaultUnlockOpen = false,
  devnetConfigured = true,
}: TreasuryStatusHeaderProps) {
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [showMembers, setShowMembers] = useState(false);
  const [isMcpDrawerOpen, setIsMcpDrawerOpen] = useState(false);
  const [isUnlockPopoverOpen, setIsUnlockPopoverOpen] = useState(defaultUnlockOpen);
  const [tokenInput, setTokenInput] = useState('');

  const handleOperatorUnlockSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onUnlockOperator) {
      return;
    }
    const ok = await onUnlockOperator(tokenInput);
    if (ok) {
      setTokenInput('');
    }
  };

  useEffect(() => {
    if (!isMcpDrawerOpen) {
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsMcpDrawerOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isMcpDrawerOpen]);

  const mcpEndpointUrl =
    process.env['NEXT_PUBLIC_MCP_PUBLIC_URL']?.trim() || 'http://localhost:4001/mcp';
  const llmsTxtUrl = mcpEndpointUrl.replace(/\/mcp\/?$/, '') + '/llms.txt';

  const httpConfigSnippet = JSON.stringify(
    {
      mcpServers: {
        vaultguard: {
          type: 'http',
          url: mcpEndpointUrl,
        },
      },
    },
    null,
    2,
  );

  const stdioConfigSnippet = JSON.stringify(
    {
      mcpServers: {
        vaultguard: {
          command: 'npm',
          args: ['run', 'stdio', '--workspace=apps/mcp-server'],
        },
      },
    },
    null,
    2,
  );

  const handleCopy = async (field: string, value: string | null | undefined) => {
    if (!value) {
      return;
    }
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      setTimeout(() => setCopiedField((prev) => (prev === field ? null : prev)), 1600);
    } catch {
      // Clipboard write unavailable in non-secure context
    }
  };

  const activeMappings = devnetFeedMappings.filter((m) =>
    holdings.some((h) => h.feedMint === m.mainnetCoinGeckoMint || h.onchainMint === m.devnetMint),
  );
  const displayMappings = activeMappings.length > 0 ? activeMappings : devnetFeedMappings;

  const isInitiateMaskOne = Boolean(agentPermission?.isInitiateOnly);

  return (
    <>
      <header className="vg-glass-panel p-5 sm:p-6">
        {/* Top Row: Overview Link, Brand, Attribution, ThemeToggle, MCP Drawer & Data Receipts */}
        <div className="flex flex-col gap-4 border-b border-[var(--vg-border-soft)] pb-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-start gap-3.5">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center border-2 border-[var(--vg-border)] bg-[var(--vg-mint-accent)] text-[var(--vg-mint-ink)]">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <Link
                  href="/"
                  className="vg-btn-cream inline-flex items-center gap-1 px-2 py-1 font-mono text-[11px] font-semibold uppercase tracking-wide"
                >
                  <ArrowLeft className="h-3 w-3" />
                  <span>Overview</span>
                </Link>
                <h1 className="text-xl font-bold tracking-tight text-[var(--vg-ink)] sm:text-2xl">
                  VaultGuard
                </h1>
                <span className="vg-mint-surface px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--vg-ink)]">
                  Agent Operations Console
                </span>
                <span className="border border-[var(--vg-border-soft)] bg-[var(--vg-bg)] px-2 py-0.5 font-mono text-[11px] font-medium text-[var(--vg-ink-secondary)]">
                  Squads v4
                </span>
              </div>
              <p className="mt-1.5 text-sm text-[var(--vg-ink-secondary)]">
                Liquidity-aware autonomous treasury policy monitor, deterministic tranche sizer
                &amp; Initiate-only onchain proposer.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <a
              href={COINGECKO_ATTRIBUTION_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="vg-btn-cream inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold"
            >
              <span>Powered by CoinGecko API</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </a>

            <ThemeToggle />

            <div className="relative">
              <button
                type="button"
                onClick={() => setIsUnlockPopoverOpen((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold ${
                  operatorUnlocked ? 'vg-btn-mint' : 'vg-btn-cream'
                }`}
              >
                {operatorUnlocked ? (
                  <Unlock className="h-3.5 w-3.5" />
                ) : (
                  <Lock className="h-3.5 w-3.5" />
                )}
                <span>Operator Unlock</span>
                <span className="border border-[var(--vg-border-soft)] bg-[var(--vg-panel)] px-1.5 py-0.5 font-mono text-[10px] uppercase text-[var(--vg-ink)]">
                  {operatorUnlocked ? 'Unlocked' : publicActions}
                </span>
              </button>

              {isUnlockPopoverOpen ? (
                <div
                  role="dialog"
                  aria-label="Operator Unlock"
                  className="vg-glass-panel absolute right-0 z-40 mt-2 w-80 p-4 shadow-lg"
                >
                  <div className="flex items-center justify-between gap-2 border-b border-[var(--vg-border-soft)] pb-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--vg-ink)]">
                      <KeyRound className="h-3.5 w-3.5" />
                      <span>Operator Unlock</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setIsUnlockPopoverOpen(false)}
                      aria-label="Close Operator Unlock"
                      className="vg-btn-cream p-1"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>

                  <p className="mt-2 text-[11px] leading-relaxed text-[var(--vg-ink-secondary)]">
                    Mode:{' '}
                    <span className="font-mono font-bold text-[var(--vg-ink)]">
                      {publicActions}
                    </span>{' '}
                    ·{' '}
                    {operatorUnlocked
                      ? 'Operator session active (in-memory only).'
                      : publicActions === 'readonly'
                        ? 'Operator token required — see demo video or run locally.'
                        : 'Optional token unlocks unrestricted Devnet operations & demo reset.'}
                  </p>

                  {!operatorUnlocked ? (
                    <form onSubmit={(e) => void handleOperatorUnlockSubmit(e)} className="mt-3 space-y-2">
                      <label
                        htmlFor="operator-token-input"
                        className="block text-[11px] font-semibold uppercase tracking-wider text-[var(--vg-ink-secondary)]"
                      >
                        Operator Token
                      </label>
                      <input
                        id="operator-token-input"
                        type="password"
                        autoComplete="off"
                        value={tokenInput}
                        onChange={(e) => setTokenInput(e.target.value)}
                        placeholder="Enter operator token..."
                        className="vg-input w-full px-2.5 py-1.5 font-mono text-xs"
                      />
                      <button
                        type="submit"
                        disabled={isUnlockingOperator || tokenInput.trim().length === 0}
                        className="vg-btn-mint w-full px-3 py-1.5 text-xs font-bold disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {isUnlockingOperator ? 'Verifying...' : 'Unlock Operator Actions'}
                      </button>
                    </form>
                  ) : (
                    <div className="mt-3 flex flex-col gap-2">
                      {onResetDemo ? (
                        <button
                          type="button"
                          onClick={onResetDemo}
                          disabled={mode !== 'devnet' || !devnetConfigured || isResettingDemo}
                          title={
                            mode !== 'devnet'
                              ? 'Read-only on Mainnet'
                              : !devnetConfigured
                                ? 'Run setup:devnet first (npm run setup:devnet)'
                                : 'Reset Devnet demo treasury (settle Active proposals & top up balances)'
                          }
                          className="vg-btn-cream inline-flex w-full items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          <RotateCcw className={`h-3.5 w-3.5 ${isResettingDemo ? 'animate-spin' : ''}`} />
                          <span>{isResettingDemo ? 'Resetting Devnet Demo...' : 'Reset Devnet Demo'}</span>
                        </button>
                      ) : null}
                      {onLockOperator ? (
                        <button
                          type="button"
                          onClick={() => {
                            setTokenInput('');
                            onLockOperator();
                          }}
                          className="vg-btn-cream w-full px-3 py-1.5 text-xs font-semibold"
                        >
                          Lock Operator Session
                        </button>
                      ) : null}
                    </div>
                  )}

                  {operatorUnlockError ? (
                    <p role="alert" className="mt-2 text-[11px] font-semibold text-[var(--vg-block-text)]">
                      {operatorUnlockError}
                    </p>
                  ) : null}
                </div>
              ) : null}
            </div>

            <button
              type="button"
              onClick={() => setIsMcpDrawerOpen(true)}
              className="vg-btn-cream inline-flex items-center gap-2 px-3 py-1.5 text-xs font-semibold"
            >
              <Bot className="h-3.5 w-3.5" />
              <span>Connect AI Chatbot (MCP)</span>
            </button>

            <div className="inline-flex items-center gap-1">
              <button
                type="button"
                onClick={onOpenReceipts}
                className="vg-btn-mint inline-flex items-center gap-2 px-3 py-1.5 text-xs font-bold"
              >
                <Database className="h-3.5 w-3.5" />
                <span>Data Receipts ({receiptsCount})</span>
                {bundleSha256 ? (
                  <span className="border border-[var(--vg-border)] bg-[var(--vg-panel)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--vg-ink)]">
                    {bundleSha256.slice(0, 8)}
                  </span>
                ) : null}
              </button>
              <TermTooltip term="Receipt" label="Receipt" />
            </div>
          </div>
        </div>

        {/* Mode Switcher, Mainnet Input, Monthly Burn */}
        <div className="mt-4 flex flex-col gap-3 xl:flex-row xl:items-end xl:justify-between">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className="inline-flex border-2 border-[var(--vg-border)] bg-[var(--vg-bg)] p-0.5">
              <button
                type="button"
                onClick={() => onModeChange('devnet')}
                className={`px-3 py-1.5 text-xs font-semibold transition ${
                  mode === 'devnet'
                    ? 'bg-[var(--vg-mint-accent)] text-[var(--vg-mint-ink)]'
                    : 'text-[var(--vg-ink-secondary)] hover:bg-[var(--vg-mint-soft)] hover:text-[var(--vg-ink)]'
                }`}
              >
                Devnet Live Sandbox
              </button>
              <button
                type="button"
                onClick={() => onModeChange('mainnet')}
                className={`px-3 py-1.5 text-xs font-semibold transition ${
                  mode === 'mainnet'
                    ? 'bg-[var(--vg-mint-accent)] text-[var(--vg-mint-ink)]'
                    : 'text-[var(--vg-ink-secondary)] hover:bg-[var(--vg-mint-soft)] hover:text-[var(--vg-ink)]'
                }`}
              >
                Mainnet Read Mode
              </button>
            </div>

            {mode === 'mainnet' ? (
              <div className="flex flex-1 flex-col gap-2 sm:flex-row sm:items-center">
                <input
                  type="text"
                  value={mainnetPdaInput}
                  onChange={(e) => onMainnetPdaInputChange(e.target.value)}
                  placeholder="Enter Mainnet Squads v4 Multisig PDA..."
                  className="w-full min-w-[280px] border-2 border-[var(--vg-border)] bg-[var(--vg-card)] px-3 py-1.5 font-mono text-xs text-[var(--vg-ink)] placeholder:text-[var(--vg-ink-muted)] focus:bg-[var(--vg-subpanel)] focus:outline-none sm:w-[370px]"
                />
              </div>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <label className="flex items-center gap-2 border border-[var(--vg-border)] bg-[var(--vg-card)] px-3 py-1.5 text-xs font-medium text-[var(--vg-ink-secondary)]">
              <span>Monthly Burn ($)</span>
              <input
                type="number"
                min={1}
                step={1000}
                value={monthlyBurnInput}
                onChange={(e) => onMonthlyBurnInputChange(e.target.value)}
                className="w-24 bg-transparent text-right font-mono text-xs font-bold text-[var(--vg-ink)] focus:outline-none"
              />
            </label>

            <button
              type="button"
              onClick={onEvaluateSubmit}
              disabled={isEvaluating || (mode === 'mainnet' && mainnetPdaInput.trim().length === 0)}
              className="vg-btn-ink inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isEvaluating ? 'animate-spin' : ''}`} />
              <span>{mode === 'mainnet' ? 'Inspect Mainnet PDA' : 'Refresh Live State'}</span>
            </button>
          </div>
        </div>

        {/* PDAs & Live Onchain Agent Permission Badge */}
        <div className="mt-4 grid grid-cols-1 gap-3 lg:grid-cols-3">
          <div className="vg-glass-subpanel flex items-center justify-between gap-2 px-3.5 py-2.5">
            <div className="min-w-0">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--vg-ink-secondary)]">
                Squads Multisig PDA ({mode === 'devnet' ? 'Devnet' : 'Mainnet'})
              </div>
              <div className="mt-0.5 truncate font-mono text-xs font-semibold text-[var(--vg-ink)]">
                {multisigPda ? shortenAddress(multisigPda, 8) : 'Not resolved / Direct Vault'}
              </div>
            </div>
            {multisigPda ? (
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleCopy('multisig', multisigPda)}
                  title="Copy Squads Multisig PDA"
                  className="vg-btn-cream p-1.5"
                >
                  {copiedField === 'multisig' ? (
                    <Check className="h-3.5 w-3.5 text-[var(--vg-pass-text)]" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                </button>
                <a
                  href={getExplorerAddressUrl(multisigPda, mode)}
                  target="_blank"
                  rel="noopener noreferrer"
                  title="View Multisig PDA on Solana Explorer"
                  className="vg-btn-cream p-1.5"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </div>
            ) : null}
          </div>

          <div className="vg-glass-subpanel flex items-center justify-between gap-2 px-3.5 py-2.5">
            <div className="min-w-0">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--vg-ink-secondary)]">
                Vault 0 PDA (Treasury Custody)
              </div>
              <div className="mt-0.5 truncate font-mono text-xs font-semibold text-[var(--vg-ink)]">
                {vaultPda ? shortenAddress(vaultPda, 8) : '—'}
              </div>
            </div>
            {vaultPda ? (
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleCopy('vault', vaultPda)}
                  title="Copy Vault 0 PDA"
                  className="vg-btn-cream p-1.5"
                >
                  {copiedField === 'vault' ? (
                    <Check className="h-3.5 w-3.5 text-[var(--vg-pass-text)]" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                </button>
                <a
                  href={getExplorerAddressUrl(vaultPda, mode)}
                  target="_blank"
                  rel="noopener noreferrer"
                  title="View Vault 0 PDA on Solana Explorer"
                  className="vg-btn-cream p-1.5"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </div>
            ) : null}
          </div>

          {/* Live Onchain Agent Permission Badge */}
          <div className="vg-glass-subpanel flex items-center justify-between gap-2 px-3.5 py-2.5">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--vg-ink-secondary)]">
                <span>Live Onchain Agent Permission</span>
                <TermTooltip term="Initiate-only" label="Initiate-only" />
                {agentPermission?.checkedOnchain ? (
                  <span className="border border-[var(--vg-border-soft)] bg-[var(--vg-panel)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--vg-ink)]">
                    Solana RPC
                  </span>
                ) : null}
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                {agentPermission ? (
                  <span
                    className={`inline-flex items-center gap-1.5 border px-2 py-0.5 text-xs font-semibold ${
                      isInitiateMaskOne
                        ? 'border-[var(--vg-border)] bg-[var(--vg-mint-accent)] text-[var(--vg-mint-ink)]'
                        : mode === 'mainnet'
                          ? 'border-[var(--vg-border-soft)] bg-[var(--vg-panel)] text-[var(--vg-ink)]'
                          : 'vg-status-warn'
                    }`}
                  >
                    {isInitiateMaskOne ? (
                      <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                    ) : (
                      <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                    )}
                    <span className="truncate">{agentPermission.label}</span>
                  </span>
                ) : (
                  <span className="font-mono text-xs text-[var(--vg-ink-secondary)]">
                    Waiting for evaluation...
                  </span>
                )}
              </div>
            </div>

            {agentPermission && agentPermission.members.length > 0 ? (
              <button
                type="button"
                onClick={() => setShowMembers((v) => !v)}
                className="vg-btn-cream shrink-0 px-2 py-1 font-mono text-[11px] font-semibold"
              >
                {showMembers
                  ? 'Hide'
                  : `${agentPermission.threshold ?? '?'}-of-${agentPermission.memberCount}`}
              </button>
            ) : null}
          </div>
        </div>

        {/* Expandable Onchain Multisig Members List */}
        {showMembers && agentPermission && agentPermission.members.length > 0 ? (
          <div className="vg-glass-subpanel mt-3 p-3">
            <div className="mb-2 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-[var(--vg-ink-secondary)]">
              <span>
                Onchain Squads v4 Members (Threshold {agentPermission.threshold}/
                {agentPermission.memberCount})
              </span>
              <span className="font-mono">
                Mask 1 = Initiate | Mask 7 = Initiate+Vote+Execute
              </span>
            </div>
            <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
              {agentPermission.members.map((member) => {
                const isAgent = agentPermission.agentPubkey === member.pubkey;
                return (
                  <div
                    key={member.pubkey}
                    className="vg-card flex items-center justify-between px-2.5 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono font-semibold text-[var(--vg-ink)]">
                          {shortenAddress(member.pubkey, 5)}
                        </span>
                        {isAgent ? (
                          <span className="border border-[var(--vg-border)] bg-[var(--vg-mint-accent)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--vg-mint-ink)]">
                            AGENT
                          </span>
                        ) : (
                          <span className="border border-[var(--vg-border-soft)] bg-[var(--vg-bg)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--vg-ink-secondary)]">
                            SIGNER
                          </span>
                        )}
                      </div>
                    </div>
                    <span className="font-mono text-[11px] font-semibold text-[var(--vg-ink-secondary)]">
                      mask={member.permissionsMask}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}

        {/* Devnet-to-Mainnet Feed Mapping Transparency Badge & Last Evaluated */}
        <div className="mt-3 flex flex-col gap-2 border-t border-[var(--vg-border-soft)] pt-3 sm:flex-row sm:items-center sm:justify-between">
          {mode === 'devnet' ? (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="vg-mint-surface inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold text-[var(--vg-ink)]">
                <span>Devnet-to-Mainnet Feed Mapping</span>
                <TermTooltip term="Devnet feed mapping" label="Devnet feed mapping" />
              </span>
              {displayMappings.map((mapping) => (
                <span
                  key={`${mapping.symbol}-${mapping.mainnetCoinGeckoMint}`}
                  className="vg-card inline-flex items-center gap-1.5 px-2 py-0.5 font-mono text-[11px] text-[var(--vg-ink)]"
                >
                  <span className="font-bold">{mapping.symbol}</span>
                  <span className="text-[var(--vg-ink-muted)]">
                    ({mapping.devnetMint ? shortenAddress(mapping.devnetMint, 4) : 'Native'})
                  </span>
                  <span className="text-[var(--vg-ink-muted)]">-&gt;</span>
                  <span className="text-[var(--vg-ink-secondary)]">
                    Mainnet CG ({shortenAddress(mapping.mainnetCoinGeckoMint, 4)})
                  </span>
                </span>
              ))}
            </div>
          ) : (
            <div className="text-xs text-[var(--vg-ink-secondary)]">
              <span className="vg-mint-surface px-2 py-0.5 text-[11px] font-semibold text-[var(--vg-ink)]">
                Mainnet Read-Only Mode
              </span>{' '}
              <span className="ml-1.5 inline-flex items-center gap-1">
                <span>
                  Reads live Mainnet Squads Vault 0 holdings + direct Mainnet CoinGecko pools (no
                  Devnet feed mapping or signing keys required).
                </span>
                <TermTooltip term="Devnet feed mapping" label="Devnet feed mapping" />
              </span>
            </div>
          )}

          <div className="shrink-0 font-mono text-[11px] font-medium text-[var(--vg-ink-secondary)]">
            {evaluatedAtUtc
              ? `Evaluated: ${formatUtcTimestamp(evaluatedAtUtc)}`
              : 'Initializing...'}
          </div>
        </div>
      </header>

      {/* Connect AI Chatbot (MCP) Slide-Over Drawer */}
      {isMcpDrawerOpen ? (
        <div className="fixed inset-0 z-50 flex justify-end bg-[var(--vg-overlay)]">
          <div
            className="fixed inset-0"
            onClick={() => setIsMcpDrawerOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 flex h-full w-full max-w-xl flex-col border-l-2 border-[var(--vg-border)] bg-[var(--vg-panel)] shadow-2xl">
            <div className="flex items-start justify-between gap-4 border-b-2 border-[var(--vg-border)] bg-[var(--vg-mint-soft)] p-5">
              <div>
                <div className="flex items-center gap-2">
                  <Bot className="h-4 w-4 text-[var(--vg-ink)]" />
                  <h2 className="text-base font-bold text-[var(--vg-ink)]">
                    Connect AI Chatbot (MCP Server)
                  </h2>
                </div>
                <p className="mt-1 text-xs text-[var(--vg-ink-secondary)]">
                  Expose VaultGuard&apos;s 6 deterministic treasury tools and{' '}
                  <code className="border border-[var(--vg-border-soft)] bg-[var(--vg-panel)] px-1 font-mono text-[var(--vg-ink)]">
                    receipt://{'{id}'}
                  </code>{' '}
                  evidence to Claude Code, Cursor, Antigravity, or any MCP-compatible agent.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsMcpDrawerOpen(false)}
                aria-label="Close MCP Connection Drawer"
                className="vg-btn-cream p-2"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-5 text-xs">
              {/* Endpoint Summary */}
              <div className="border border-[var(--vg-border)] bg-[var(--vg-subpanel)] p-4">
                <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--vg-ink-secondary)]">
                  Streamable HTTP MCP Endpoint
                </div>
                <div className="mt-1.5 flex items-center justify-between gap-2">
                  <code className="truncate font-mono font-semibold text-[var(--vg-ink)]">
                    {mcpEndpointUrl}
                  </code>
                  <button
                    type="button"
                    onClick={() => void handleCopy('mcp-url', mcpEndpointUrl)}
                    className="vg-btn-mint inline-flex shrink-0 items-center gap-1 px-2.5 py-1 font-mono text-[11px] font-semibold"
                  >
                    {copiedField === 'mcp-url' ? (
                      <Check className="h-3 w-3" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                    <span>{copiedField === 'mcp-url' ? 'Copied' : 'Copy URL'}</span>
                  </button>
                </div>
                <div className="mt-2 font-mono text-[11px] text-[var(--vg-ink-secondary)]">
                  Manifest:{' '}
                  <span className="font-semibold text-[var(--vg-ink)]">{llmsTxtUrl}</span>
                </div>
              </div>

              {/* Streamable HTTP JSON Config */}
              <div className="vg-card p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-[var(--vg-ink)]">
                    Streamable HTTP Config (Claude Code / Cursor / Remote MCP)
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopy('mcp-http-json', httpConfigSnippet)}
                    className="vg-btn-cream inline-flex items-center gap-1 px-2 py-1 font-mono text-[11px] font-semibold"
                  >
                    {copiedField === 'mcp-http-json' ? (
                      <Check className="h-3 w-3 text-[var(--vg-pass-text)]" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                    <span>{copiedField === 'mcp-http-json' ? 'Copied' : 'Copy JSON'}</span>
                  </button>
                </div>
                <pre className="mt-2.5 overflow-x-auto border border-[var(--vg-border-soft)] bg-[var(--vg-bg)] p-3 font-mono text-[11px] text-[var(--vg-ink)]">
                  {httpConfigSnippet}
                </pre>
              </div>

              {/* Local Stdio JSON Config */}
              <div className="vg-card p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-[var(--vg-ink)]">
                    Local Stdio Config (Antigravity / Desktop MCP)
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopy('mcp-stdio-json', stdioConfigSnippet)}
                    className="vg-btn-cream inline-flex items-center gap-1 px-2 py-1 font-mono text-[11px] font-semibold"
                  >
                    {copiedField === 'mcp-stdio-json' ? (
                      <Check className="h-3 w-3 text-[var(--vg-pass-text)]" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                    <span>{copiedField === 'mcp-stdio-json' ? 'Copied' : 'Copy JSON'}</span>
                  </button>
                </div>
                <pre className="mt-2.5 overflow-x-auto border border-[var(--vg-border-soft)] bg-[var(--vg-bg)] p-3 font-mono text-[11px] text-[var(--vg-ink)]">
                  {stdioConfigSnippet}
                </pre>
              </div>

              {/* Registered Tools List */}
              <div className="vg-card p-4">
                <div className="font-bold text-[var(--vg-ink)]">
                  Registered MCP Tools (6) &amp; Receipt Resource
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5 font-mono text-[11px]">
                  {[
                    'evaluate_treasury_policy',
                    'simulate_liquidity_tranches',
                    'draft_squads_rebalance_proposal',
                    'verify_agent_guardrail',
                    'list_squads_proposals',
                    'get_agent_activity',
                    'receipt://{id}',
                  ].map((tool) => (
                    <span
                      key={tool}
                      className="vg-mint-surface px-2 py-0.5 font-semibold text-[var(--vg-ink)]"
                    >
                      {tool}
                    </span>
                  ))}
                </div>
              </div>

              {/* Example Prompts */}
              <div className="vg-card p-4">
                <div className="font-bold text-[var(--vg-ink)]">Example Agent Prompts</div>
                <div className="mt-2.5 space-y-2">
                  {EXAMPLE_MCP_PROMPTS.map((promptText, idx) => (
                    <div
                      key={idx}
                      className="flex items-start justify-between gap-2 border border-[var(--vg-border-soft)] bg-[var(--vg-bg)] p-2.5"
                    >
                      <span className="text-[var(--vg-ink)]">{promptText}</span>
                      <button
                        type="button"
                        onClick={() => void handleCopy(`prompt-${idx}`, promptText)}
                        className="vg-btn-cream shrink-0 p-1"
                        title="Copy prompt"
                      >
                        {copiedField === `prompt-${idx}` ? (
                          <Check className="h-3 w-3 text-[var(--vg-pass-text)]" />
                        ) : (
                          <Copy className="h-3 w-3" />
                        )}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between border-t-2 border-[var(--vg-border)] bg-[var(--vg-bg)] px-5 py-3 text-xs text-[var(--vg-ink-secondary)]">
              <span className="font-mono">Run HTTP server: npm run dev:mcp</span>
              <a
                href={COINGECKO_ATTRIBUTION_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-semibold text-[var(--vg-ink)] underline decoration-[var(--vg-border)] underline-offset-2"
              >
                <span>Powered by CoinGecko API</span>
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          </aside>
        </div>
      ) : null}
    </>
  );
}
