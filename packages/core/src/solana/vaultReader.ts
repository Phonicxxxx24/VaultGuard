import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from '@solana/spl-token';
import { LAMPORTS_PER_SOL, PublicKey, type Connection } from '@solana/web3.js';
import * as multisig from '@sqds/multisig';
import { buildDataReceipt } from '../receipts';
import type { DataReceipt, DevnetFeedMapping, OperatingMode, RuntimePolicyConfig } from '../types';
import { withSolanaRpcErrorHandling } from './connection';
import { fetchSquadsMultisigAccount } from './squadsClient';

export const WSOL_MINT = 'So11111111111111111111111111111111111111112';
export const MAINNET_USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
export const MAINNET_USDT_MINT = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB';

const WELL_KNOWN_MAINNET_SYMBOLS: Record<string, { symbol: string; name: string }> = {
  [WSOL_MINT]: { symbol: 'SOL', name: 'Solana' },
  [MAINNET_USDC_MINT]: { symbol: 'USDC', name: 'USD Coin' },
  [MAINNET_USDT_MINT]: { symbol: 'USDT', name: 'Tether USD' },
  JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN: { symbol: 'JUP', name: 'Jupiter' },
  DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263: { symbol: 'BONK', name: 'Bonk' },
  J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn: { symbol: 'JitoSOL', name: 'Jito Staked SOL' },
  mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So: { symbol: 'mSOL', name: 'Marinade Staked SOL' },
};

export interface MultisigMemberSummary {
  pubkey: string;
  permissionsMask: number;
  canInitiate: boolean;
  canVote: boolean;
  canExecute: boolean;
}

export interface MultisigAccountSummary {
  multisigPda: string;
  vaultPda: string;
  threshold: number;
  timeLockSeconds: number;
  transactionIndex: number;
  staleTransactionIndex: number;
  members: MultisigMemberSummary[];
}

export interface VaultHolding {
  onchainMint: string;
  feedMint: string;
  symbol: string;
  name: string;
  decimals: number;
  balance: number;
  rawAmount: string;
  isNativeSol: boolean;
  isStablecoin: boolean;
  tokenProgramId: string;
  tokenAccountAddress: string | null;
  mappedFromDevnet: boolean;
}

export interface VaultHoldingsSnapshot {
  mode: OperatingMode;
  inputAddress: string;
  multisigPda: string | null;
  vaultPda: string;
  slot: number;
  multisigSummary: MultisigAccountSummary | null;
  holdings: VaultHolding[];
  chainReceipt: DataReceipt;
  readAtUtc: string;
}

function buildDevnetMappingLookup(
  config: RuntimePolicyConfig,
): Map<string, DevnetFeedMapping> {
  const byMint = new Map<string, DevnetFeedMapping>();
  const envUsdcMint = process.env['DEVNET_USDC_MINT']?.trim();
  const envVolatileMint = process.env['DEVNET_VOLATILE_MINT']?.trim();

  for (const mapping of config.devnetFeedMappings) {
    let effectiveMint = mapping.devnetMint.trim();
    if (!effectiveMint && mapping.isStablecoin && envUsdcMint) {
      effectiveMint = envUsdcMint;
    } else if (!effectiveMint && !mapping.isStablecoin && mapping.symbol !== 'SOL' && envVolatileMint) {
      effectiveMint = envVolatileMint;
    }

    if (effectiveMint) {
      byMint.set(effectiveMint, { ...mapping, devnetMint: effectiveMint });
    }
  }

  return byMint;
}

/**
 * Validates a Squads v4 Multisig PDA, derives Vault 0 PDA, and reads native SOL +
 * SPL Token & Token-2022 balances alongside a SHA-256 chain receipt (slot, vault, accounts).
 */
export async function readSquadsVaultHoldings(params: {
  connection: Connection;
  mode: OperatingMode;
  address: PublicKey;
  config: RuntimePolicyConfig;
}): Promise<VaultHoldingsSnapshot> {
  const { connection, mode, address, config } = params;

  const info = await fetchSquadsMultisigAccount(connection, address, mode);
  const multisigPda = address;
  const [vaultPda] = multisig.getVaultPda({ multisigPda: address, index: 0 });
  const multisigSummary: MultisigAccountSummary = {
    multisigPda: address.toBase58(),
    vaultPda: vaultPda.toBase58(),
    threshold: info.threshold,
    timeLockSeconds: info.timeLock,
    transactionIndex: Number(info.transactionIndex),
    staleTransactionIndex: Number(info.staleTransactionIndex),
    members: info.members.map((member) => ({
      pubkey: member.key.toBase58(),
      permissionsMask: member.permissions.mask,
      canInitiate: multisig.types.Permissions.has(
        member.permissions,
        multisig.types.Permission.Initiate,
      ),
      canVote: multisig.types.Permissions.has(
        member.permissions,
        multisig.types.Permission.Vote,
      ),
      canExecute: multisig.types.Permissions.has(
        member.permissions,
        multisig.types.Permission.Execute,
      ),
    })),
  };

  const [slot, lamports, tokenAccountsStd, tokenAccounts2022] = await withSolanaRpcErrorHandling(
    mode,
    'readVaultBalances',
    () =>
      Promise.all([
        connection.getSlot('confirmed'),
        connection.getBalance(vaultPda),
        connection.getParsedTokenAccountsByOwner(vaultPda, { programId: TOKEN_PROGRAM_ID }),
        connection.getParsedTokenAccountsByOwner(vaultPda, { programId: TOKEN_2022_PROGRAM_ID }),
      ]),
  );

  const devnetLookup = mode === 'devnet' ? buildDevnetMappingLookup(config) : null;
  const stablecoinSet = new Set(config.stablecoinMints);
  const holdingsByKey = new Map<string, VaultHolding>();
  const chainTokenAccounts: Array<{
    account: string;
    mint: string;
    programId: string;
    rawAmount: string;
    decimals: number;
  }> = [];

  const solBalance = lamports / LAMPORTS_PER_SOL;
  chainTokenAccounts.push({
    account: vaultPda.toBase58(),
    mint: WSOL_MINT,
    programId: '11111111111111111111111111111111',
    rawAmount: String(lamports),
    decimals: 9,
  });
  if (solBalance > 0) {
    const solMapping = devnetLookup?.get(WSOL_MINT);
    holdingsByKey.set(`native:${WSOL_MINT}`, {
      onchainMint: WSOL_MINT,
      feedMint: solMapping?.mainnetCoinGeckoMint ?? WSOL_MINT,
      symbol: solMapping?.symbol ?? 'SOL',
      name: solMapping?.name ?? 'Solana',
      decimals: 9,
      balance: solBalance,
      rawAmount: String(lamports),
      isNativeSol: true,
      isStablecoin: false,
      tokenProgramId: '11111111111111111111111111111111',
      tokenAccountAddress: null,
      mappedFromDevnet: mode === 'devnet',
    });
  }

  const parsedGroups = [
    { programId: TOKEN_PROGRAM_ID.toBase58(), accounts: tokenAccountsStd.value },
    { programId: TOKEN_2022_PROGRAM_ID.toBase58(), accounts: tokenAccounts2022.value },
  ];

  for (const group of parsedGroups) {
    for (const entry of group.accounts) {
      const parsed = entry.account.data.parsed as {
        info?: {
          mint?: string;
          tokenAmount?: {
            amount?: string;
            decimals?: number;
            uiAmount?: number | null;
            uiAmountString?: string;
          };
        };
      };

      const mint = parsed.info?.mint;
      const tokenAmount = parsed.info?.tokenAmount;
      if (!mint || !tokenAmount) {
        continue;
      }

      const decimals = tokenAmount.decimals ?? 0;
      const rawAmountBigInt = BigInt(tokenAmount.amount ?? '0');
      const uiAmount =
        typeof tokenAmount.uiAmount === 'number'
          ? tokenAmount.uiAmount
          : Number(tokenAmount.uiAmountString ?? '0');

      chainTokenAccounts.push({
        account: entry.pubkey.toBase58(),
        mint,
        programId: group.programId,
        rawAmount: tokenAmount.amount ?? '0',
        decimals,
      });

      if (rawAmountBigInt <= 0n || !Number.isFinite(uiAmount) || uiAmount <= 0) {
        continue;
      }

      const mapping = devnetLookup?.get(mint);
      const feedMint = mapping?.mainnetCoinGeckoMint ?? mint;
      const known = WELL_KNOWN_MAINNET_SYMBOLS[feedMint];
      const isStablecoin = mapping
        ? mapping.isStablecoin
        : stablecoinSet.has(feedMint) || stablecoinSet.has(mint);

      const mapKey = `spl:${mint}`;
      const existing = holdingsByKey.get(mapKey);
      if (existing) {
        existing.balance += uiAmount;
        existing.rawAmount = (BigInt(existing.rawAmount) + rawAmountBigInt).toString();
      } else {
        holdingsByKey.set(mapKey, {
          onchainMint: mint,
          feedMint,
          symbol: mapping?.symbol ?? known?.symbol ?? `${mint.slice(0, 4)}..${mint.slice(-4)}`,
          name: mapping?.name ?? known?.name ?? mint,
          decimals,
          balance: uiAmount,
          rawAmount: rawAmountBigInt.toString(),
          isNativeSol: false,
          isStablecoin,
          tokenProgramId: group.programId,
          tokenAccountAddress: entry.pubkey.toBase58(),
          mappedFromDevnet: Boolean(mapping),
        });
      }
    }
  }

  chainTokenAccounts.sort((a, b) => a.account.localeCompare(b.account));
  const readAtUtc = new Date().toISOString();
  const holdings = Array.from(holdingsByKey.values());
  const chainReceipt = buildDataReceipt({
    endpoint: 'solana.rpc.vaultRead',
    params: {
      mode,
      slot,
      multisigPda: multisigPda.toBase58(),
      vault: vaultPda.toBase58(),
    },
    payload: {
      slot,
      vault: vaultPda.toBase58(),
      lamports: String(lamports),
      tokenAccounts: chainTokenAccounts,
    },
    summaryValue: `slot=${slot}, vault=${vaultPda.toBase58()}, accounts=${chainTokenAccounts.length}, holdings=${holdings.length}`,
    fetchedAtUtc: readAtUtc,
    idPrefix: 'chain',
  });

  return {
    mode,
    inputAddress: address.toBase58(),
    multisigPda: multisigPda.toBase58(),
    vaultPda: vaultPda.toBase58(),
    slot,
    multisigSummary,
    holdings,
    chainReceipt,
    readAtUtc,
  };
}
