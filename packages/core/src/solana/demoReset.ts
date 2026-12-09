import fs from 'node:fs';
import path from 'node:path';
import {
  createAssociatedTokenAccountIdempotent,
  mintTo,
} from '@solana/spl-token';
import {
  LAMPORTS_PER_SOL,
  SystemProgram,
  Transaction,
  sendAndConfirmTransaction,
} from '@solana/web3.js';
import * as multisig from '@sqds/multisig';
import { evaluateTreasury } from '../engine';
import { findWorkspaceRootDir, atomicWriteFileSync } from '../storage/runStore';
import type { TreasuryEvaluationResult } from '../types';
import {
  confirmSignature,
  createSolanaConnection,
  parsePublicKey,
  parseSecretKeyFromEnv,
} from './connection';
import { listSquadsProposals } from './squadsClient';

const TARGET_USDC_BASE_UNITS = 200_000n * 1_000_000n;
const TARGET_VOLATILE_BASE_UNITS = 2_500_000n * 1_000_000n;

export interface ResetDevnetDemoOptions {
  workspaceRoot?: string;
  keepActive?: boolean;
  onProgress?: (message: string) => void;
}

export interface ResetDevnetDemoResult {
  workspaceRoot: string;
  multisigPda: string;
  vaultPda: string;
  mintedUsdcBaseUnits: string;
  mintedVolatileBaseUnits: string;
  rejectedProposalIndices: number[];
  evaluation: TreasuryEvaluationResult;
}

export function syncDevnetPolicyConfig(
  workspaceRoot: string,
  devnetUsdcMint: string,
  devnetVolatileMint: string,
): void {
  const examplePath = path.join(workspaceRoot, 'policy.config.example.json');
  const outPath = path.join(workspaceRoot, 'policy.config.json');
  const base = JSON.parse(fs.readFileSync(examplePath, 'utf8')) as {
    schemaVersion: number;
    mode: string;
    monthlyBurnUsd: number;
    policy: Record<string, number>;
    stablecoinMints: string[];
    devnetFeedMappings: Array<{
      symbol: string;
      name: string;
      devnetMint: string;
      mainnetCoinGeckoMint: string;
      decimals: number;
      isStablecoin: boolean;
    }>;
  };

  base.mode = 'devnet';
  base.devnetFeedMappings = base.devnetFeedMappings.map((entry) => {
    if (entry.isStablecoin) {
      return { ...entry, devnetMint: devnetUsdcMint };
    }
    if (entry.symbol !== 'SOL') {
      return { ...entry, devnetMint: devnetVolatileMint };
    }
    return entry;
  });

  atomicWriteFileSync(outPath, `${JSON.stringify(base, null, 2)}\n`);
}

/**
 * Shared idempotent Devnet demo reset logic (used by both `npm run demo:reset`
 * and `POST /api/admin/reset`).
 */
export async function resetDevnetDemoTreasury(
  options: ResetDevnetDemoOptions = {},
): Promise<ResetDevnetDemoResult> {
  const workspaceRoot = options.workspaceRoot ?? findWorkspaceRootDir();
  const keepActive = options.keepActive ?? false;
  const log = options.onProgress ?? (() => undefined);

  const multisigAddr = process.env['SQUADS_DEVNET_MULTISIG_PDA']?.trim();
  const vaultAddr = process.env['SQUADS_DEVNET_VAULT_PDA']?.trim();
  const usdcMintAddr = process.env['DEVNET_USDC_MINT']?.trim();
  const volatileMintAddr = process.env['DEVNET_VOLATILE_MINT']?.trim();

  if (!multisigAddr || !vaultAddr || !usdcMintAddr || !volatileMintAddr) {
    throw new Error('Missing Devnet config in environment. Run npm run setup:devnet first.');
  }

  const connection = createSolanaConnection('devnet', 'confirmed');
  const multisigPda = parsePublicKey(multisigAddr, 'SQUADS_DEVNET_MULTISIG_PDA');
  const vaultPda = parsePublicKey(vaultAddr, 'SQUADS_DEVNET_VAULT_PDA');
  const usdcMint = parsePublicKey(usdcMintAddr, 'DEVNET_USDC_MINT');
  const volatileMint = parsePublicKey(volatileMintAddr, 'DEVNET_VOLATILE_MINT');

  const signer1 = parseSecretKeyFromEnv('DEMO_SIGNER_1_SECRET_KEY');
  const signer2 = parseSecretKeyFromEnv('DEMO_SIGNER_2_SECRET_KEY');
  const agent = parseSecretKeyFromEnv('AGENT_PROPOSER_SECRET_KEY');

  let signer1Sol = await connection.getBalance(signer1.publicKey);
  const signer2Sol = await connection.getBalance(signer2.publicKey);
  const agentSol = await connection.getBalance(agent.publicKey);
  const vaultSol = await connection.getBalance(vaultPda);

  log(
    `SOL balances -> signer1=${(signer1Sol / LAMPORTS_PER_SOL).toFixed(4)}, signer2=${(signer2Sol / LAMPORTS_PER_SOL).toFixed(4)}, agent=${(agentSol / LAMPORTS_PER_SOL).toFixed(4)}, vault0=${(vaultSol / LAMPORTS_PER_SOL).toFixed(4)}`,
  );

  const topUps = [
    {
      label: 'agentProposer',
      pubkey: agent.publicKey,
      min: Math.round(0.05 * LAMPORTS_PER_SOL),
      target: Math.round(0.08 * LAMPORTS_PER_SOL),
      current: agentSol,
    },
    {
      label: 'humanSigner2',
      pubkey: signer2.publicKey,
      min: Math.round(0.03 * LAMPORTS_PER_SOL),
      target: Math.round(0.05 * LAMPORTS_PER_SOL),
      current: signer2Sol,
    },
    {
      label: 'vaultPda',
      pubkey: vaultPda,
      min: Math.round(0.03 * LAMPORTS_PER_SOL),
      target: Math.round(0.05 * LAMPORTS_PER_SOL),
      current: vaultSol,
    },
  ];

  for (const item of topUps) {
    if (item.current < item.min) {
      const delta = item.target - item.current;
      if (signer1Sol > delta + Math.round(0.1 * LAMPORTS_PER_SOL)) {
        log(`Topping up ${item.label} with ${(delta / LAMPORTS_PER_SOL).toFixed(4)} SOL...`);
        const tx = new Transaction().add(
          SystemProgram.transfer({
            fromPubkey: signer1.publicKey,
            toPubkey: item.pubkey,
            lamports: delta,
          }),
        );
        await sendAndConfirmTransaction(connection, tx, [signer1], { commitment: 'confirmed' });
        signer1Sol -= delta;
      } else {
        log(`Low SOL on signer1; cannot top up ${item.label}.`);
      }
    }
  }

  const vaultUsdcAta = await createAssociatedTokenAccountIdempotent(
    connection,
    signer1,
    usdcMint,
    vaultPda,
    undefined,
    undefined,
    undefined,
    true,
  );
  const vaultVolatileAta = await createAssociatedTokenAccountIdempotent(
    connection,
    signer1,
    volatileMint,
    vaultPda,
    undefined,
    undefined,
    undefined,
    true,
  );

  const usdcBal = BigInt((await connection.getTokenAccountBalance(vaultUsdcAta)).value.amount);
  const volatileBal = BigInt(
    (await connection.getTokenAccountBalance(vaultVolatileAta)).value.amount,
  );

  let mintedUsdc = 0n;
  if (usdcBal < TARGET_USDC_BASE_UNITS) {
    mintedUsdc = TARGET_USDC_BASE_UNITS - usdcBal;
    log(`Minting ${(Number(mintedUsdc) / 1e6).toLocaleString('en-US')} Devnet USDC to Vault 0...`);
    await mintTo(connection, signer1, usdcMint, vaultUsdcAta, signer1, mintedUsdc);
  }

  let mintedVolatile = 0n;
  if (volatileBal < TARGET_VOLATILE_BASE_UNITS) {
    mintedVolatile = TARGET_VOLATILE_BASE_UNITS - volatileBal;
    log(
      `Minting ${(Number(mintedVolatile) / 1e6).toLocaleString('en-US')} Devnet volatile tokens to Vault 0...`,
    );
    await mintTo(connection, signer1, volatileMint, vaultVolatileAta, signer1, mintedVolatile);
  }

  const rejectedProposalIndices: number[] = [];
  if (!keepActive) {
    const proposals = await listSquadsProposals(connection, multisigPda, 'devnet', 15);
    const active = proposals.filter((p) => p.status === 'Active');
    for (const p of active) {
      log(`Rejecting stale Active proposal #${p.transactionIndex} (${p.proposalPda})...`);
      const sig = await multisig.rpc.proposalReject({
        connection,
        feePayer: signer1,
        member: signer1,
        multisigPda,
        transactionIndex: BigInt(p.transactionIndex),
        memo: 'Demo reset cleanup',
      });
      await confirmSignature(connection, sig, 'confirmed');
      rejectedProposalIndices.push(p.transactionIndex);
    }
  }

  syncDevnetPolicyConfig(workspaceRoot, usdcMintAddr, volatileMintAddr);

  const evalOutcome = await evaluateTreasury({ mode: 'devnet' });
  if (evalOutcome.status !== 'OK') {
    throw new Error(`Post-reset evaluation failed: ${evalOutcome.reason}`);
  }

  return {
    workspaceRoot,
    multisigPda: multisigPda.toBase58(),
    vaultPda: vaultPda.toBase58(),
    mintedUsdcBaseUnits: mintedUsdc.toString(),
    mintedVolatileBaseUnits: mintedVolatile.toString(),
    rejectedProposalIndices,
    evaluation: evalOutcome.result,
  };
}
