import type { OperatingMode } from './consoleTypes';

export function formatUsd(value: number | null | undefined, maximumFractionDigits = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return 'N/A';
  }
  return `$${value.toLocaleString('en-US', {
    minimumFractionDigits: maximumFractionDigits === 2 ? 2 : 0,
    maximumFractionDigits,
  })}`;
}

export function formatPriceUsd(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return 'N/A';
  }
  if (value >= 1) {
    return `$${value.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 4,
    })}`;
  }
  return `$${value.toLocaleString('en-US', {
    minimumFractionDigits: 4,
    maximumFractionDigits: 6,
  })}`;
}

export function formatTokenAmount(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return 'N/A';
  }
  return value.toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 4,
  });
}

export function formatMonths(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return 'N/A';
  }
  return `${value.toFixed(2)} mo`;
}

export function formatPct(value: number | null | undefined, fractionDigits = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return 'N/A';
  }
  return `${value.toFixed(fractionDigits)}%`;
}

export function shortenAddress(address: string | null | undefined, chars = 6): string {
  if (!address) {
    return '—';
  }
  if (address.length <= chars * 2 + 3) {
    return address;
  }
  return `${address.slice(0, chars)}...${address.slice(-chars)}`;
}

export function formatUtcTimestamp(iso: string | null | undefined): string {
  if (!iso) {
    return '—';
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return date.toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
}

export type ExplorerEntityKind = 'tx' | 'address';

export function explorerUrl(
  kind: ExplorerEntityKind,
  id: string,
  mode: OperatingMode,
): string {
  const cleanId = encodeURIComponent(id.trim());
  const segment = kind === 'tx' ? 'tx' : 'address';
  return `https://explorer.solana.com/${segment}/${cleanId}${mode === 'devnet' ? '?cluster=devnet' : ''}`;
}

export function getExplorerAddressUrl(address: string, mode: OperatingMode): string {
  return explorerUrl('address', address, mode);
}

export function getExplorerTxUrl(signature: string, mode: OperatingMode): string {
  return explorerUrl('tx', signature, mode);
}
