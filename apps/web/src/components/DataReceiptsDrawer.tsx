'use client';

import { useEffect, useState } from 'react';
import { Check, Copy, Database, ExternalLink, Search, X } from 'lucide-react';
import { COINGECKO_ATTRIBUTION_URL, type DataReceipt } from '@/lib/consoleTypes';
import { formatUtcTimestamp } from '@/lib/formatters';

interface DataReceiptsDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  receipts: DataReceipt[];
  bundleSha256: string | null | undefined;
  highlightedReceiptId: string | null;
}

export function DataReceiptsDrawer({
  isOpen,
  onClose,
  receipts,
  bundleSha256,
  highlightedReceiptId,
}: DataReceiptsDrawerProps) {
  const [query, setQuery] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) {
    return null;
  }

  const normalizedQuery = query.trim().toLowerCase();
  const filtered = normalizedQuery
    ? receipts.filter(
        (r) =>
          r.id.toLowerCase().includes(normalizedQuery) ||
          r.endpoint.toLowerCase().includes(normalizedQuery) ||
          r.summaryValue.toLowerCase().includes(normalizedQuery) ||
          r.sha256.toLowerCase().includes(normalizedQuery),
      )
    : receipts;

  const handleCopy = async (id: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1500);
    } catch {
      // Clipboard unavailable
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-[var(--vg-overlay)]">
      <div className="fixed inset-0" onClick={onClose} aria-hidden="true" />
      <aside className="relative z-10 flex h-full w-full max-w-2xl flex-col border-l-2 border-[var(--vg-border)] bg-[var(--vg-panel)] shadow-2xl">
        {/* Drawer Header */}
        <div className="flex items-start justify-between gap-4 border-b-2 border-[var(--vg-border)] bg-[var(--vg-mint-soft)] p-5">
          <div>
            <div className="flex items-center gap-2">
              <Database className="h-4 w-4 text-[var(--vg-ink)]" />
              <h2 className="text-base font-bold text-[var(--vg-ink)]">
                DataReceipts Provenance ({receipts.length})
              </h2>
            </div>
            <p className="mt-1 text-xs text-[var(--vg-ink-secondary)]">
              Every Solana Vault 0 chain read, market price, pool depth, security score, and OHLCV
              figure is hashed with canonical JSON SHA-256 — zero fabricated numbers.
            </p>
            {bundleSha256 ? (
              <div className="mt-2 flex items-center gap-2 font-mono text-[11px] text-[var(--vg-ink)]">
                <span className="font-semibold text-[var(--vg-ink-secondary)]">Bundle SHA-256:</span>
                <span className="vg-card truncate px-2 py-0.5 font-semibold">
                  {bundleSha256}
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopy('bundle', bundleSha256)}
                  className="vg-btn-cream p-1"
                >
                  {copiedId === 'bundle' ? (
                    <Check className="h-3 w-3 text-[var(--vg-pass-text)]" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                </button>
              </div>
            ) : null}
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Data Receipts Drawer"
            className="vg-btn-cream p-2"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Search Filter */}
        <div className="border-b border-[var(--vg-border-soft)] bg-[var(--vg-bg)] px-5 py-3">
          <div className="relative">
            <Search className="pointer-events-none absolute top-2.5 left-3 h-3.5 w-3.5 text-[var(--vg-ink-muted)]" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter by receipt ID, endpoint, token, or SHA-256..."
              className="w-full border border-[var(--vg-border)] bg-[var(--vg-card)] py-2 pr-3 pl-8 font-mono text-xs text-[var(--vg-ink)] placeholder:text-[var(--vg-ink-muted)] focus:bg-[var(--vg-subpanel)] focus:outline-none"
            />
          </div>
        </div>

        {/* Receipt Cards */}
        <div className="flex-1 space-y-3 overflow-y-auto p-5">
          {filtered.length === 0 ? (
            <div className="vg-card p-6 text-center text-xs text-[var(--vg-ink-muted)]">
              No DataReceipts match the current filter.
            </div>
          ) : (
            filtered.map((receipt) => {
              const isHighlighted = highlightedReceiptId === receipt.id;
              return (
                <div
                  key={receipt.id}
                  className={`p-4 text-xs transition ${
                    isHighlighted ? 'vg-status-pass border-2' : 'vg-card'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="vg-mint-surface px-2 py-0.5 font-mono text-[11px] font-bold text-[var(--vg-ink)]">
                      {receipt.id}
                    </span>
                    <span className="font-mono text-[11px] text-[var(--vg-ink-muted)]">
                      {formatUtcTimestamp(receipt.fetchedAtUtc)}
                    </span>
                  </div>

                  <div className="mt-2 font-mono text-[11px] text-[var(--vg-ink-secondary)]">
                    <span>endpoint: </span>
                    <span className="font-bold text-[var(--vg-ink)]">{receipt.endpoint}</span>
                  </div>

                  <div className="mt-1.5 border border-[var(--vg-border-soft)] bg-[var(--vg-bg)] px-2.5 py-2 font-medium text-[var(--vg-ink)]">
                    {receipt.summaryValue}
                  </div>

                  <div className="mt-2">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--vg-ink-muted)]">
                      Parameters
                    </div>
                    <pre className="mt-1 overflow-x-auto border border-[var(--vg-border-soft)] bg-[var(--vg-bg)] p-2 font-mono text-[10px] text-[var(--vg-ink-secondary)]">
                      {JSON.stringify(receipt.params, null, 2)}
                    </pre>
                  </div>

                  <div className="mt-2 flex items-center justify-between gap-2 border-t border-[var(--vg-border-soft)] pt-2 font-mono text-[10px]">
                    <span className="truncate font-medium text-[var(--vg-ink-secondary)]">
                      sha256: {receipt.sha256}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopy(receipt.id, receipt.sha256)}
                      className="vg-btn-cream inline-flex shrink-0 items-center gap-1 px-2 py-0.5 font-semibold"
                    >
                      {copiedId === receipt.id ? (
                        <Check className="h-3 w-3 text-[var(--vg-pass-text)]" />
                      ) : (
                        <Copy className="h-3 w-3" />
                      )}
                      <span>{copiedId === receipt.id ? 'Copied' : 'Copy Hash'}</span>
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer Attribution */}
        <div className="flex items-center justify-between border-t-2 border-[var(--vg-border)] bg-[var(--vg-bg)] px-5 py-3 text-xs text-[var(--vg-ink-secondary)]">
          <span className="font-semibold">Deterministic SHA-256 verification</span>
          <a
            href={COINGECKO_ATTRIBUTION_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 font-semibold text-[var(--vg-ink)] underline decoration-[var(--vg-border)] underline-offset-2"
          >
            <span>Market &amp; onchain data powered by CoinGecko API</span>
            <ExternalLink className="h-3 w-3" />
          </a>
        </div>
      </aside>
    </div>
  );
}
