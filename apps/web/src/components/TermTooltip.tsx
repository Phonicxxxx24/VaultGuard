'use client';

import { useState } from 'react';

export const H1_TOOLTIP_TERMS = {
  BREACH:
    'BREACH: A treasury policy limit was crossed (for example, stablecoin runway fell below 6 months or one volatile token exceeds 35% weight), so the agent evaluates an exit.',
  Realizable:
    'Realizable: Estimated USD proceeds actually recoverable when selling into live DEX pool reserves (R_i = L_i / 2 constant-product depth), rather than optimistic spot value.',
  Haircut:
    'Haircut: Dollar value lost to AMM slippage and shallow DEX pool depth relative to paper q x p spot valuation.',
  'Stablecoin Runway':
    'Stablecoin Runway: Months of monthly operating burn covered solely by stablecoins already held in Vault 0 without selling volatile tokens.',
  EXIT_RISK:
    'EXIT_RISK: Safety gate verifying CoinGecko GT Score, top-10 holder concentration, and mint authority before allowing autonomous exit proposals.',
  'Price Divergence':
    'Price Divergence: Percentage gap between CoinGecko spot price and the deepest Solana DEX pool spot price; blocks proposing above threshold.',
  Tranche:
    'Tranche: One slippage-capped slice of an exit swap sized so simulated AMM price impact and share of daily DEX volume stay below policy caps.',
  'Initiate-only':
    'Initiate-only: Squads v4 Permission Mask 1. The agent keypair can draft proposals onchain, while Solana rejects any attempt by the agent to vote or execute transfers.',
  Receipt:
    'Receipt: Canonical sorted JSON SHA-256 record linking every balance, spot price, pool reserve, and policy threshold back to its exact RPC or CoinGecko response.',
  'Devnet feed mapping':
    'Devnet feed mapping: In Devnet sandbox mode, Vault 0 holds Devnet test SPL mints mapped to real Mainnet CoinGecko liquidity feeds; Mainnet Read Mode reads Mainnet mints directly.',
} as const;

export type TooltipTermKey = keyof typeof H1_TOOLTIP_TERMS;

interface TermTooltipProps {
  term: TooltipTermKey;
  label?: string;
}

export function TermTooltip({ term, label }: TermTooltipProps) {
  const [isOpen, setIsOpen] = useState(false);
  const definition = H1_TOOLTIP_TERMS[term];
  const displayLabel = label ?? term;

  return (
    <span className="relative inline-flex items-center align-middle">
      <button
        type="button"
        data-tooltip-term={term}
        aria-label={`Explain ${displayLabel}: ${definition}`}
        aria-expanded={isOpen}
        title={definition}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setIsOpen((prev) => !prev);
        }}
        onBlur={() => setIsOpen(false)}
        className="ml-1 inline-flex h-4 w-4 shrink-0 cursor-pointer items-center justify-center border border-[var(--vg-border)] bg-[var(--vg-panel)] font-mono text-[10px] font-bold leading-none text-[var(--vg-ink)] hover:bg-[var(--vg-mint-soft)] focus:outline-none"
      >
        ?
      </button>
      {isOpen ? (
        <span
          role="tooltip"
          className="absolute bottom-full left-1/2 z-50 mb-1.5 w-64 -translate-x-1/2 border-2 border-[var(--vg-border)] bg-[var(--vg-panel)] p-2.5 text-left text-[11px] font-normal normal-case tracking-normal text-[var(--vg-ink)] shadow-lg"
        >
          <span className="block font-mono text-[10px] font-bold uppercase tracking-wider text-[var(--vg-ink-secondary)]">
            {displayLabel}
          </span>
          <span className="mt-1 block leading-snug">{definition}</span>
        </span>
      ) : null}
    </span>
  );
}
