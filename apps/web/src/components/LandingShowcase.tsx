'use client';

import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import {
  ArrowRight,
  Bot,
  Check,
  Copy,
  Database,
  ExternalLink,
  Lock,
  MessageSquare,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import { ThemeToggle } from '@/components/ThemeToggle';
import {
  COINGECKO_ATTRIBUTION_URL,
  SQUADS_BACKUP_APP_URL,
  SQUADS_V4_PROGRAM_ID,
} from '@/lib/consoleTypes';
import { formatUsd } from '@/lib/formatters';
import type { Stage2BenchmarkMetrics } from '@/lib/stage2Benchmark';

interface FlowStep {
  id: number;
  tabLabel: string;
  title: string;
  inputTitle: string;
  inputItems: ReactNode[];
  ruleTitle: string;
  ruleItems: ReactNode[];
  outputTitle: string;
  outputItems: ReactNode[];
}

function buildFlowSteps(benchmark: Stage2BenchmarkMetrics): FlowStep[] {
  const trimFormatted = formatUsd(benchmark.targetTrimUsd, 0);
  const savedFormatted = formatUsd(benchmark.slippageSavedUsd);

  return [
    {
      id: 1,
      tabLabel: '1. Liquidity & Security Audit',
      title: 'Audit Vault 0 Holdings Against Live CoinGecko Pools & Security',
      inputTitle: 'Live Inputs (Solana & CoinGecko)',
      inputItems: [
        <>Vault 0 SOL, SPL, and Token-2022 balances via rate-limited Solana RPC</>,
        <>Spot USD prices across treasury tokens via CoinGecko Onchain Token Price API</>,
        <>
          Deepest Solana DEX pool liquidity (<span className="font-mono font-semibold">L<sub>i</sub></span>)
          and 24-hour pool volume
        </>,
        <>Token security metadata (holders, score, mint authority) &amp; 7-day OHLCV candles</>,
      ],
      ruleTitle: 'Formulations & Risk Gates',
      ruleItems: [
        <div
          key="f1"
          className="border border-[var(--vg-mint-border)] bg-[var(--vg-card)] px-2.5 py-1.5 font-mono text-[13px] font-semibold"
        >
          R<sub>i</sub> = L<sub>i</sub> ÷ 2 &nbsp;·&nbsp; Haircut<sub>i</sub> = V<sub>i</sub> × [ V
          <sub>i</sub> ÷ ( R<sub>i</sub> + V<sub>i</sub> ) ]
        </div>,
        <>
          Exit Risk Gate: Top-10 Holders <span className="font-mono font-semibold">≤ 60.0%</span> ·
          GT Score <span className="font-mono font-semibold">≥ 40</span> · Mint Authority Revoked
          (Reference assets EXEMPT; missing telemetry UNVERIFIED &amp; blocks)
        </>,
        <div
          key="f2"
          className="border border-[var(--vg-mint-border)] bg-[var(--vg-card)] px-2.5 py-1.5 font-mono text-[13px] font-semibold"
        >
          | p<sub>spot</sub> − p<sub>pool</sub> | ÷ p<sub>spot</sub> ≤ 5.0% &nbsp;·&nbsp; L<sub>i</sub>{' '}
          ≥ $50,000
        </div>,
      ],
      outputTitle: 'Receipt-Backed Output',
      outputItems: [
        <>Paper Runway vs. Realizable Liquidity-Adjusted Runway &amp; Hidden Haircut ($)</>,
        <>Canonical JSON SHA-256 DataReceipt IDs attached to Vault 0 chain read, prices, pools, and security</>,
        <>Zero fabricated fallbacks: halts with typed UNAVAILABLE (HTTP 503) &amp; stale snapshot banner if upstream fails</>,
      ],
    },
    {
      id: 2,
      tabLabel: '2. Deterministic Tranche Sizer',
      title: 'Split Breached Positions into Slippage-Capped Execution Tranches',
      inputTitle: 'Policy Triggers & Volume Basis',
      inputItems: [
        <>
          Triggers when Stablecoin Runway <span className="font-mono font-semibold">&lt; 6.0 mo</span>{' '}
          or any single volatile weight <span className="font-mono font-semibold">&gt; 35.0%</span>
        </>,
        <div
          key="v1"
          className="border border-[var(--vg-border-soft)] bg-[var(--vg-card)] px-2.5 py-1.5 font-mono text-[13px] font-semibold text-[var(--vg-ink)]"
        >
          Effective Daily Vol = min( 24h Pool Vol , 7d Median Daily Vol )
        </div>,
        <>
          Target trims assigned from concentration excess{' '}
          <span className="font-mono font-semibold">E<sub>i</sub></span> first, then deepest{' '}
          <span className="font-mono font-semibold">R<sub>i</sub></span> downward
        </>,
      ],
      ruleTitle: 'Pure TypeScript Sizing Equations',
      ruleItems: [
        <div
          key="s1"
          className="border border-[var(--vg-mint-border)] bg-[var(--vg-card)] px-2.5 py-1.5 font-mono text-[13px] font-semibold"
        >
          ΔV<sub>impact</sub> = [ s<sub>max</sub> ÷ ( 1 − s<sub>max</sub> ) ] × R<sub>i</sub>{' '}
          &nbsp;(s<sub>max</sub> = 1.50%)
        </div>,
        <div
          key="s2"
          className="border border-[var(--vg-mint-border)] bg-[var(--vg-card)] px-2.5 py-1.5 font-mono text-[13px] font-semibold"
        >
          ΔV<sub>vol</sub> = γ<sub>max</sub> × Effective Daily Vol &nbsp;(γ<sub>max</sub> = 5.00%)
        </div>,
        <div
          key="s3"
          className="border border-[var(--vg-mint-border)] bg-[var(--vg-card)] px-2.5 py-1.5 font-mono text-[13px] font-semibold"
        >
          ΔV<sub>max,i</sub> = min( ΔV<sub>impact</sub> , ΔV<sub>vol</sub> ) &nbsp;(chunked in $1,000
          steps)
        </div>,
        <>
          Benchmark (synthetic example, modeled): Splitting a {trimFormatted} trim into{' '}
          {benchmark.trancheCount} tranches saves {savedFormatted} in AMM slippage
        </>,
      ],
      outputTitle: 'Execution Plan Output',
      outputItems: [
        <>Naive Single-Shot Loss ($) vs. Tranched Loss ($) &amp; Net Slippage Saved ($)</>,
        <>Exact Tranche 1 token amount converted to SPL base units for Vault 0 transfer</>,
        <>Auto-drafting halted whenever Exit Risk, Price Divergence, or Illiquid Pool flags trigger</>,
      ],
    },
    {
      id: 3,
      tabLabel: '3. Squads Draft & Guardrail',
      title: 'Draft Tranche 1 Onchain under Initiate-Only Custody Bounds',
      inputTitle: 'Squads v4 Multisig Role',
      inputItems: [
        <>
          Multisig Program:{' '}
          <span className="font-mono text-xs font-semibold text-[var(--vg-ink)]">
            SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf
          </span>
        </>,
        <>
          Agent Member Permission: <span className="font-mono font-semibold">Initiate Only</span>{' '}
          (Mask = 1; cannot Vote or Execute)
        </>,
        <>Active-proposal cooldown deduplication prevents duplicate onchain drafts</>,
      ],
      ruleTitle: 'Two-Step Draft & Guardrail Proof',
      ruleItems: [
        <>Step 1: Create Vault Transaction (Tranche 1 transfer + SPL Memo receipt proof)</>,
        <>Step 2: Create Proposal (status = Active, 0 / 2 human approvals)</>,
        <div
          key="m1"
          className="border border-[var(--vg-mint-border)] bg-[var(--vg-card)] px-2.5 py-1.5 font-mono text-xs font-semibold"
        >
          Memo Proof: VG | T1/N | RECEIPT:&lt;sha256 prefix&gt;
        </div>,
        <>
          Guardrail Proof: Agent self-approval fails with{' '}
          <span className="font-mono font-semibold">Unauthorized (6004)</span>
        </>,
      ],
      outputTitle: 'Verifiable Onchain Artifacts',
      outputItems: [
        <>Proposal PDA, Vault Transaction PDA, and clickable Solana Explorer links</>,
        <>Inspectable directly in backup.app.squads.so using Devnet Custom RPC</>,
        <>Mainnet Read Mode produces an unsigned transaction preview requiring zero private keys</>,
      ],
    },
    {
      id: 4,
      tabLabel: '4. Human 2/2 Execution & Sync',
      title: '2-of-2 Human Signers Execute While MCP & Telegram Stay Synchronized',
      inputTitle: 'Human Custody & Monitoring',
      inputItems: [
        <>Human signers (Mask = 7) hold exclusive 2 / 2 Vote and Execute authority</>,
        <>Autonomous daemon writes JSONL trace logs with cooldown deduplication</>,
        <>Daemon &amp; Console push HTML alerts automatically to authorized Telegram chat</>,
      ],
      ruleTitle: 'Execution & Query Surfaces',
      ruleItems: [
        <>Human 2/2 Flow: Signer 1 Approve -&gt; Signer 2 Approve -&gt; Vault Transaction Execute</>,
        <>
          Telegram Slash Commands:{' '}
          <span className="font-mono font-semibold">/status · /news · /tranches · /proposals</span>
        </>,
        <>
          MCP Server: 6 tools (including <span className="font-mono font-semibold">get_agent_activity</span>)
          + <span className="font-mono font-semibold">receipt://{'{id}'}</span>
        </>,
      ],
      outputTitle: 'Closed-Loop Audit Trail',
      outputItems: [
        <>Vault 0 balances update onchain and /console recalculates runway immediately</>,
        <>External AI chatbots inspect live daemon runs, proposals, and DataReceipts via MCP</>,
        <>Every number across Web, Telegram, and MCP traces back to SHA-256 DataReceipts</>,
      ],
    },
  ];
}

const EXAMPLE_MCP_PROMPTS = [
  "What's new with VaultGuard?",
  'Evaluate our Squads v4 treasury policy and cite every DataReceipt ID.',
  'Simulate splitting a $50,000 exit into liquidity-safe tranches.',
  'Verify the agent Initiate-only guardrail against the latest Active proposal.',
];

interface LandingShowcaseProps {
  benchmark: Stage2BenchmarkMetrics;
  mcpEndpointUrl: string;
  initialStepId?: number;
}

export function LandingShowcase({
  benchmark,
  mcpEndpointUrl,
  initialStepId = 1,
}: LandingShowcaseProps) {
  const [activeStepId, setActiveStepId] = useState<number>(initialStepId);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const flowSteps = buildFlowSteps(benchmark);
  const activeStep = flowSteps.find((s) => s.id === activeStepId) ?? flowSteps[0]!;

  const mcpConfigJson = JSON.stringify(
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

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1500);
    } catch {
      // Clipboard unavailable
    }
  };

  return (
    <div className="min-h-screen bg-[var(--vg-bg)] text-[var(--vg-ink)]">
      {/* Top Square Navigation Bar */}
      <nav className="border-b-2 border-[var(--vg-border)] bg-[var(--vg-panel)]">
        <div className="mx-auto flex w-full max-w-[1280px] flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-6 lg:px-8">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center border-2 border-[var(--vg-border)] bg-[var(--vg-mint-accent)] text-[var(--vg-mint-ink)]">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div className="flex items-center gap-2.5">
              <span className="text-xl font-bold tracking-tight text-[var(--vg-ink)]">
                VaultGuard
              </span>
              <span className="vg-mint-surface px-2 py-0.5 font-mono text-xs font-bold uppercase text-[var(--vg-ink)]">
                Squads v4 Agent
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <a href="#flow" className="vg-btn-cream px-3.5 py-2 text-xs font-bold sm:text-sm">
              Flow
            </a>
            <a href="#connect" className="vg-btn-cream px-3.5 py-2 text-xs font-bold sm:text-sm">
              MCP &amp; Telegram
            </a>
            <a
              href={COINGECKO_ATTRIBUTION_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="vg-btn-cream inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold sm:text-sm"
            >
              <span>Powered by CoinGecko API</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
            <ThemeToggle />
            <Link
              href="/console"
              className="vg-btn-mint inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold sm:text-sm"
            >
              <span>Open Console</span>
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </div>
      </nav>

      <main className="mx-auto flex w-full max-w-[1280px] flex-col gap-8 px-4 py-8 sm:px-6 lg:px-8">
        {/* a) HERO SECTION */}
        <section className="vg-glass-panel p-6 sm:p-8">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="border border-[var(--vg-border)] bg-[var(--vg-mint-accent)] px-3 py-1 font-mono text-xs font-bold uppercase tracking-wider text-[var(--vg-mint-ink)]">
              Superteam Earn × CoinGecko · AI Agents Track
            </span>
            <span className="border border-[var(--vg-border-soft)] bg-[var(--vg-bg)] px-3 py-1 font-mono text-xs font-semibold text-[var(--vg-ink-secondary)]">
              Solana Squads v4 · Mask 1 Custody Guardrail
            </span>
          </div>

          <h1 className="mt-4 max-w-4xl text-3xl font-bold tracking-tight text-[var(--vg-ink)] sm:text-4xl lg:text-[42px] lg:leading-[1.15]">
            Liquidity-Aware Autonomous Treasury Policy Agent for Solana Squads v4
          </h1>

          <p className="mt-3.5 max-w-3xl text-base leading-relaxed text-[var(--vg-ink-secondary)] sm:text-lg">
            VaultGuard audits Squads v4 Vault 0 holdings against live CoinGecko DEX pool depth and
            token security telemetry to compute realizable operating runway and draft
            slippage-capped rebalance proposals using an Initiate-only onchain agent keypair.
          </p>

          <div className="mt-6 flex flex-wrap items-center gap-3">
            <Link
              href="/console"
              className="vg-btn-mint inline-flex items-center gap-2 px-5 py-3 text-sm font-bold sm:text-base"
            >
              <span>Launch Live Devnet Sandbox -&gt;</span>
            </Link>

            <a
              href={COINGECKO_ATTRIBUTION_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="vg-btn-cream inline-flex items-center gap-1.5 px-4 py-3 text-sm font-bold"
            >
              <span>Powered by CoinGecko API</span>
              <ExternalLink className="h-4 w-4" />
            </a>

            <a
              href={SQUADS_BACKUP_APP_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="vg-btn-cream inline-flex items-center gap-1.5 px-4 py-3 text-sm font-semibold"
            >
              <span>Squads v4 UI (backup.app.squads.so)</span>
              <ExternalLink className="h-4 w-4" />
            </a>
          </div>

          {/* 3 Boxy Guarantee Strips */}
          <div className="mt-6 grid grid-cols-1 gap-4 border-t-2 border-[var(--vg-border-soft)] pt-6 md:grid-cols-3">
            <div className="vg-mint-surface p-4">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[var(--vg-ink)] sm:text-sm">
                <Lock className="h-4 w-4 shrink-0" />
                <span>Initiate-Only Custody (Mask 1)</span>
              </div>
              <p className="mt-2 text-sm leading-relaxed text-[var(--vg-ink-secondary)]">
                Solana Squads v4 cryptographically blocks the AI agent from voting or executing
                transfers (Unauthorized / 6004). Humans retain 2/2 execution authority.
              </p>
            </div>

            <div className="border border-[var(--vg-border)] bg-[var(--vg-card)] p-4">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[var(--vg-ink)] sm:text-sm">
                <Database className="h-4 w-4 shrink-0" />
                <span>Zero LLM Math · SHA-256 Receipts</span>
              </div>
              <p className="mt-2 text-sm leading-relaxed text-[var(--vg-ink-secondary)]">
                All AMM impact, 7-day median volume capping, and security checks run in pure
                TypeScript, citing canonical JSON SHA-256 DataReceipt hashes.
              </p>
            </div>

            <div className="border border-[var(--vg-border)] bg-[var(--vg-card)] p-4">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[var(--vg-ink)] sm:text-sm">
                <Terminal className="h-4 w-4 shrink-0" />
                <span>Devnet Live + Mainnet Read Mode</span>
              </div>
              <p className="mt-2 text-sm leading-relaxed text-[var(--vg-ink-secondary)]">
                Test live proposals and 2/2 human execution on Devnet, or inspect any real Mainnet
                Squads v4 Multisig PDA with unsigned transaction previews.
              </p>
            </div>
          </div>
        </section>

        {/* b) FLOW SHOWCASE */}
        <section id="flow" className="vg-glass-panel p-6 sm:p-8">
          <div className="flex flex-col gap-2 border-b-2 border-[var(--vg-border-soft)] pb-4 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <div className="font-mono text-xs font-bold uppercase tracking-wider text-[var(--vg-ink-secondary)]">
                How It Works
              </div>
              <h2 className="mt-1 text-2xl font-bold text-[var(--vg-ink)]">
                VaultGuard Autonomous Policy Flow
              </h2>
            </div>
            <span className="font-mono text-xs font-medium text-[var(--vg-ink-secondary)]">
              Select a stage to inspect inputs, formulations, and outputs
            </span>
          </div>

          {/* 4 Square Step Tabs */}
          <div className="mt-5 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            {flowSteps.map((step) => {
              const isActive = step.id === activeStep.id;
              return (
                <button
                  key={step.id}
                  type="button"
                  onClick={() => setActiveStepId(step.id)}
                  className={`border-2 px-4 py-3 text-left text-sm font-bold transition ${
                    isActive
                      ? 'border-[var(--vg-border)] bg-[var(--vg-mint-accent)] text-[var(--vg-mint-ink)] shadow-[var(--vg-shadow-btn)]'
                      : 'border-[var(--vg-border-soft)] bg-[var(--vg-card)] text-[var(--vg-ink-secondary)] hover:border-[var(--vg-border)] hover:bg-[var(--vg-mint-soft)] hover:text-[var(--vg-ink)]'
                  }`}
                >
                  {step.tabLabel}
                </button>
              );
            })}
          </div>

          {/* Active Step Detail Box */}
          <div className="mt-5 border-2 border-[var(--vg-border)] bg-[var(--vg-card)] p-5 sm:p-6">
            <div className="border-b border-[var(--vg-border-soft)] pb-3">
              <div className="font-mono text-xs font-bold uppercase tracking-wider text-[var(--vg-ink-secondary)]">
                Stage {activeStep.id} of 4
              </div>
              <h3 className="mt-1 text-lg font-bold text-[var(--vg-ink)]">{activeStep.title}</h3>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-3">
              <div className="border border-[var(--vg-border-soft)] bg-[var(--vg-bg)] p-4">
                <div className="border-b border-[var(--vg-border-soft)] pb-2 font-mono text-xs font-bold uppercase tracking-wider text-[var(--vg-ink)]">
                  {activeStep.inputTitle}
                </div>
                <ul className="mt-3 space-y-2.5 text-sm leading-relaxed text-[var(--vg-ink-secondary)]">
                  {activeStep.inputItems.map((item, i) => (
                    <li key={i} className="flex items-start gap-2">
                      <span className="font-mono font-bold text-[var(--vg-ink)]">-&gt;</span>
                      <div className="min-w-0 flex-1">{item}</div>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="vg-mint-surface p-4">
                <div className="border-b border-[var(--vg-mint-border)] pb-2 font-mono text-xs font-bold uppercase tracking-wider text-[var(--vg-ink)]">
                  {activeStep.ruleTitle}
                </div>
                <ul className="mt-3 space-y-2.5 text-sm leading-relaxed text-[var(--vg-ink)]">
                  {activeStep.ruleItems.map((item, i) => (
                    <li key={i} className="flex items-start gap-2">
                      <span className="font-mono font-bold text-[var(--vg-pass-text)]">#</span>
                      <div className="min-w-0 flex-1">{item}</div>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="border border-[var(--vg-border)] bg-[var(--vg-panel)] p-4">
                <div className="border-b border-[var(--vg-border-soft)] pb-2 font-mono text-xs font-bold uppercase tracking-wider text-[var(--vg-ink)]">
                  {activeStep.outputTitle}
                </div>
                <ul className="mt-3 space-y-2.5 text-sm leading-relaxed text-[var(--vg-ink)]">
                  {activeStep.outputItems.map((item, i) => (
                    <li key={i} className="flex items-start gap-2">
                      <span className="font-mono font-bold text-[var(--vg-pass-text)]">✓</span>
                      <div className="min-w-0 flex-1">{item}</div>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        </section>

        {/* c) CONNECT TO YOUR CHAT (MCP & TELEGRAM) + 3-STEP DAO GUIDE */}
        <section id="connect" className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {/* Card 1: MCP Server Integration */}
          <div className="vg-glass-panel flex flex-col justify-between p-6">
            <div>
              <div className="flex items-center justify-between gap-2 border-b border-[var(--vg-border-soft)] pb-3">
                <div className="flex items-center gap-2">
                  <Bot className="h-5 w-5 text-[var(--vg-ink)]" />
                  <h2 className="text-lg font-bold text-[var(--vg-ink)]">
                    Connect AI Chatbot via MCP
                  </h2>
                </div>
                <span className="border border-[var(--vg-border)] bg-[var(--vg-mint-accent)] px-2.5 py-0.5 font-mono text-xs font-bold text-[var(--vg-mint-ink)]">
                  6 TOOLS + receipt://
                </span>
              </div>

              <p className="mt-3 text-sm leading-relaxed text-[var(--vg-ink-secondary)]">
                Connect Claude Code, Cursor, or Antigravity to the Streamable HTTP MCP server (
                <code className="border border-[var(--vg-border-soft)] bg-[var(--vg-card)] px-1.5 py-0.5 font-mono text-xs font-semibold text-[var(--vg-ink)]">
                  {mcpEndpointUrl}
                </code>
                ) or local stdio transport.
              </p>

              <div className="mt-4 border border-[var(--vg-border)] bg-[var(--vg-card)] p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs font-bold text-[var(--vg-ink)]">
                    MCP Client Config JSON
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopy('landing-mcp-json', mcpConfigJson)}
                    className="vg-btn-mint inline-flex items-center gap-1.5 px-3 py-1 font-mono text-xs font-bold"
                  >
                    {copiedKey === 'landing-mcp-json' ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    <span>{copiedKey === 'landing-mcp-json' ? 'Copied' : 'Copy JSON'}</span>
                  </button>
                </div>
                <pre className="mt-2.5 overflow-x-auto border border-[var(--vg-border-soft)] bg-[var(--vg-bg)] p-3 font-mono text-xs text-[var(--vg-ink)]">
                  {mcpConfigJson}
                </pre>
              </div>

              <div className="mt-4">
                <div className="font-mono text-xs font-bold uppercase tracking-wider text-[var(--vg-ink-secondary)]">
                  Example Prompts
                </div>
                <div className="mt-2 space-y-2">
                  {EXAMPLE_MCP_PROMPTS.map((promptText, idx) => (
                    <div
                      key={idx}
                      className="flex items-center justify-between gap-2 border border-[var(--vg-border-soft)] bg-[var(--vg-card)] px-3 py-2 text-sm"
                    >
                      <span className="font-medium text-[var(--vg-ink)]">
                        &ldquo;{promptText}&rdquo;
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleCopy(`landing-prompt-${idx}`, promptText)}
                        className="vg-btn-cream shrink-0 p-1.5"
                        title="Copy example prompt"
                      >
                        {copiedKey === `landing-prompt-${idx}` ? (
                          <Check className="h-3.5 w-3.5 text-[var(--vg-pass-text)]" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="mt-4 border-t border-[var(--vg-border-soft)] pt-3 font-mono text-xs leading-relaxed text-[var(--vg-ink-secondary)]">
              Includes <strong className="text-[var(--vg-ink)]">get_agent_activity</strong>,{' '}
              <strong className="text-[var(--vg-ink)]">evaluate_treasury_policy</strong>,{' '}
              <strong className="text-[var(--vg-ink)]">simulate_liquidity_tranches</strong>,{' '}
              <strong className="text-[var(--vg-ink)]">draft_squads_rebalance_proposal</strong>,{' '}
              <strong className="text-[var(--vg-ink)]">verify_agent_guardrail</strong>, and{' '}
              <strong className="text-[var(--vg-ink)]">list_squads_proposals</strong>.
            </div>
          </div>

          {/* Card 2: Two-Way Telegram Bot */}
          <div className="vg-glass-panel flex flex-col justify-between p-6">
            <div>
              <div className="flex items-center justify-between gap-2 border-b border-[var(--vg-border-soft)] pb-3">
                <div className="flex items-center gap-2">
                  <MessageSquare className="h-5 w-5 text-[var(--vg-ink)]" />
                  <h2 className="text-lg font-bold text-[var(--vg-ink)]">
                    Two-Way Telegram Push &amp; Query Bot
                  </h2>
                </div>
                <span className="vg-mint-surface px-2.5 py-0.5 font-mono text-xs font-bold text-[var(--vg-ink)]">
                  HTML ALERTS + COMMANDS
                </span>
              </div>

              <p className="mt-3 text-sm leading-relaxed text-[var(--vg-ink-secondary)]">
                Push alerts fire automatically when the daemon detects a new breach or drafts a
                Squads v4 proposal, and when proposals are drafted or executed in the console.
                Long-polling strictly verifies the authorized chat ID.
              </p>

              <div className="mt-4 space-y-2.5">
                {[
                  {
                    cmd: '/status',
                    desc: 'Live Paper vs. Realizable Runway, Hidden Haircut ($), and BREACH/HEALTHY status citing DataReceipts.',
                  },
                  {
                    cmd: '/news',
                    desc: 'Latest daemon runs, recent Squads v4 proposals, and live onchain agent Mask: 1 guardrail state.',
                  },
                  {
                    cmd: '/tranches',
                    desc: 'Active slippage-capped tranche breakdown, min(24h, 7d Median) volume cap, and slippage saved.',
                  },
                  {
                    cmd: '/proposals',
                    desc: 'Live onchain Squads v4 proposals with approval counts, memos, and Devnet Explorer links.',
                  },
                  {
                    cmd: '/help',
                    desc: 'Lists all authorized VaultGuard Telegram bot commands.',
                  },
                ].map((item) => (
                  <div
                    key={item.cmd}
                    className="flex items-start gap-3 border border-[var(--vg-border-soft)] bg-[var(--vg-card)] px-3.5 py-2.5 text-sm"
                  >
                    <code className="shrink-0 border border-[var(--vg-border)] bg-[var(--vg-mint-accent)] px-2.5 py-0.5 font-mono text-xs font-bold text-[var(--vg-mint-ink)]">
                      {item.cmd}
                    </code>
                    <span className="leading-snug text-[var(--vg-ink-secondary)]">{item.desc}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--vg-border-soft)] pt-3 text-sm">
              <span className="font-mono text-xs text-[var(--vg-ink-secondary)]">
                Test live in Console via{' '}
                <strong className="text-[var(--vg-ink)]">Send Test Telegram Ping</strong>
              </span>
              <Link
                href="/console"
                className="vg-btn-ink inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold"
              >
                <span>Open Console</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          </div>
        </section>

        {/* Concise 3-Step Guide for Any DAO */}
        <section className="vg-glass-panel p-6 sm:p-8">
          <div className="border-b-2 border-[var(--vg-border-soft)] pb-3">
            <div className="font-mono text-xs font-bold uppercase tracking-wider text-[var(--vg-ink-secondary)]">
              Self-Hosted DAO Onboarding
            </div>
            <h2 className="mt-1 text-xl font-bold text-[var(--vg-ink)]">
              Point VaultGuard at Any Squads v4 Multisig in 3 Steps
            </h2>
          </div>

          <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-3">
            <div className="border border-[var(--vg-border)] bg-[var(--vg-card)] p-5">
              <div className="inline-block border border-[var(--vg-border)] bg-[var(--vg-mint-accent)] px-2.5 py-0.5 font-mono text-xs font-bold text-[var(--vg-mint-ink)]">
                STEP 1
              </div>
              <h3 className="mt-2.5 text-base font-bold text-[var(--vg-ink)]">
                Configure Policy &amp; Multisig Target
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-[var(--vg-ink-secondary)]">
                Set your monthly burn, stablecoin runway floor, volatile weight cap, and security
                thresholds in <code className="font-mono font-semibold">policy.config.json</code>{' '}
                and target multisig PDA in <code className="font-mono font-semibold">.env</code> —
                or paste any Mainnet <code className="font-mono font-semibold">multisigPda</code>{' '}
                into <strong>Mainnet Read Mode</strong> on{' '}
                <code className="font-mono font-semibold">/console</code>.
              </p>
            </div>

            <div className="border border-[var(--vg-border)] bg-[var(--vg-card)] p-5">
              <div className="inline-block border border-[var(--vg-border)] bg-[var(--vg-mint-accent)] px-2.5 py-0.5 font-mono text-xs font-bold text-[var(--vg-mint-ink)]">
                STEP 2
              </div>
              <h3 className="mt-2.5 text-base font-bold text-[var(--vg-ink)]">
                Add Initiate-Only Agent Member (Mask 1)
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-[var(--vg-ink-secondary)]">
                Grant your agent keypair{' '}
                <code className="font-mono font-semibold">Permission.Initiate</code> only on your
                Squads v4 multisig. Human council signers retain exclusive Vote and Execute
                permissions, ensuring zero unilateral asset movement.
              </p>
            </div>

            <div className="border border-[var(--vg-border)] bg-[var(--vg-card)] p-5">
              <div className="inline-block border border-[var(--vg-border)] bg-[var(--vg-mint-accent)] px-2.5 py-0.5 font-mono text-xs font-bold text-[var(--vg-mint-ink)]">
                STEP 3
              </div>
              <h3 className="mt-2.5 text-base font-bold text-[var(--vg-ink)]">
                Run Console, Daemon &amp; MCP Server
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-[var(--vg-ink-secondary)]">
                Run <code className="font-mono font-semibold">npm run dev:web</code>,{' '}
                <code className="font-mono font-semibold">npm run dev:daemon</code>, and{' '}
                <code className="font-mono font-semibold">npm run dev:mcp</code> for autonomous
                monitoring, Telegram alerts/queries, and external AI agent integration.
              </p>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t-2 border-[var(--vg-border-soft)] bg-[var(--vg-panel)]">
        <div className="mx-auto flex w-full max-w-[1280px] flex-col items-start justify-between gap-2 px-4 py-5 text-sm text-[var(--vg-ink-secondary)] sm:flex-row sm:items-center sm:px-6 lg:px-8">
          <div className="font-mono text-xs font-medium">
            Squads v4 Program: {SQUADS_V4_PROGRAM_ID} · VaultGuard Agent Operations
          </div>
          <a
            href={COINGECKO_ATTRIBUTION_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 font-semibold text-[var(--vg-ink)] underline decoration-[var(--vg-border)] underline-offset-2"
          >
            <span>Market &amp; onchain data powered by CoinGecko API</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>
      </footer>
    </div>
  );
}
