import { Keypair, PublicKey } from '@solana/web3.js';
import * as multisig from '@sqds/multisig';
import { afterEach, describe, expect, it } from 'vitest';
import {
  SolanaConfigError,
  SolanaRpcUnavailableError,
  buildGuardrailRejectionSummary,
  evaluateTreasury,
  explorerUrl,
  extractRejectionDetails,
  fetchSquadsMultisigAccount,
  getGlobalRpcLimitersMap,
  loadRuntimePolicyConfig,
  readSquadsVaultHoldings,
} from '../src/index';

describe('Part 2 Core Integrity & Resilience (A3, A4, A5, A6, A8, A11)', () => {
  const originalRpcUrl = process.env['SOLANA_RPC_URL'];

  afterEach(() => {
    if (originalRpcUrl !== undefined) {
      process.env['SOLANA_RPC_URL'] = originalRpcUrl;
    } else {
      delete process.env['SOLANA_RPC_URL'];
    }
  });

  it('A4: RpcRateLimiter endpoint map lives on globalThis.__vaultguardRpcEndpointLimiters', () => {
    const map = getGlobalRpcLimitersMap();
    const g = globalThis as unknown as { __vaultguardRpcEndpointLimiters?: unknown };
    expect(g.__vaultguardRpcEndpointLimiters).toBe(map);
  });

  it('A6: explorerUrl appends ?cluster=devnet only in devnet mode and never embeds RPC URLs', () => {
    const sig = '5j7s6NiJS3JAkvgkoc18WVAsiSaci2pxB2A6ueCJP4tprA2TFg9wSyTLeYouxPBJEMzJinENTkpA52YStRW5Dia7';
    const addr = '7T4ez5ZeAbZD1W3P2MVnDEM3JQVmMFFCavVwsQ86SNyE';

    const devnetTx = explorerUrl('tx', sig, 'devnet');
    const mainnetTx = explorerUrl('tx', sig, 'mainnet');
    const devnetAddr = explorerUrl('address', addr, 'devnet');
    const mainnetAddr = explorerUrl('address', addr, 'mainnet');

    expect(devnetTx).toBe(`https://explorer.solana.com/tx/${sig}?cluster=devnet`);
    expect(mainnetTx).toBe(`https://explorer.solana.com/tx/${sig}`);
    expect(devnetAddr).toBe(`https://explorer.solana.com/address/${addr}?cluster=devnet`);
    expect(mainnetAddr).toBe(`https://explorer.solana.com/address/${addr}`);
    for (const url of [devnetTx, mainnetTx, devnetAddr, mainnetAddr]) {
      expect(url).not.toContain('customUrl');
      expect(url).not.toContain('rpc');
    }
  });

  it('A5: extracts real programId, errorCode, errorName, and preflight mode from rejection logs', () => {
    const fakeErr = {
      name: 'SendTransactionError',
      message: 'Simulation failed. Message: Transaction simulation failed: Error processing Instruction 0.',
      logs: [
        'Program SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf invoke [1]',
        'Program log: Instruction: ProposalApprove',
        'Program log: AnchorError thrown in programs/squads_multisig_program/src/instructions/proposal_vote.rs:45. Error Code: Unauthorized. Error Number: 6004. Error Message: Attempted to perform an unauthorized action.',
        'Program SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf consumed 12345 of 200000 compute units',
        'Program SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf failed: custom program error: 0x1774',
      ],
    };

    const details = extractRejectionDetails(fakeErr);
    expect(details.name).toBe('Unauthorized');
    expect(details.code).toBe(6004);
    expect(details.programId).toBe('SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf');
    expect(details.isUnauthorized).toBe(true);

    const preflightSummary = buildGuardrailRejectionSummary({
      errorName: details.name,
      errorCode: details.code,
      programId: details.programId,
      preflightUsed: true,
      rejectedInPreflight: true,
      txSignature: null,
    });
    expect(preflightSummary).toContain('preflight simulation');
    expect(preflightSummary).toContain('SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf');
    expect(preflightSummary).toContain('Unauthorized (code 6004)');

    const onchainSummary = buildGuardrailRejectionSummary({
      errorName: 'CustomError',
      errorCode: 6099,
      programId: '11111111111111111111111111111111',
      preflightUsed: false,
      rejectedInPreflight: false,
      txSignature: 'sig123',
    });
    expect(onchainSummary).toContain('onchain (preflight skipped)');
    expect(onchainSummary).toContain('11111111111111111111111111111111');
    expect(onchainSummary).toContain('code 6099');
    expect(onchainSummary).toContain('tx sig123');
  });

  it('A11: fetchSquadsMultisigAccount throws SolanaConfigError (400) for missing or non-Squads addresses', async () => {
    const pda = Keypair.generate().publicKey;

    const missingConn = {
      getAccountInfo: async () => null,
    } as unknown as Parameters<typeof fetchSquadsMultisigAccount>[0];
    await expect(fetchSquadsMultisigAccount(missingConn, pda, 'mainnet')).rejects.toThrowError(
      SolanaConfigError,
    );

    const nonSquadsConn = {
      getAccountInfo: async () => ({
        owner: new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'),
        data: Buffer.alloc(82),
        lamports: 1_000_000,
        executable: false,
      }),
    } as unknown as Parameters<typeof fetchSquadsMultisigAccount>[0];
    await expect(fetchSquadsMultisigAccount(nonSquadsConn, pda, 'mainnet')).rejects.toThrowError(
      SolanaConfigError,
    );
  });

  it('A3 & A8: vaultReader produces chain receipt (slot, vault, tokenAccounts, sha256) and throws SolanaRpcUnavailableError on RPC failure', async () => {
    const msKey = Keypair.generate().publicKey;
    const member1 = Keypair.generate().publicKey;
    const createKey = Keypair.generate().publicKey;
    const [vaultPda] = multisig.getVaultPda({ multisigPda: msKey, index: 0 });

    const [serialized] = multisig.generated.multisigBeet.serialize({
      accountDiscriminator: multisig.generated.multisigDiscriminator,
      createKey,
      configAuthority: PublicKey.default,
      threshold: 2,
      timeLock: 0,
      transactionIndex: 1,
      staleTransactionIndex: 0,
      rentCollector: null,
      bump: 255,
      members: [
        { key: member1, permissions: multisig.types.Permissions.all() },
      ],
    });

    const okConn = {
      getAccountInfo: async () => ({
        owner: multisig.PROGRAM_ID,
        data: serialized,
        lamports: 10_000_000,
        executable: false,
      }),
      getSlot: async () => 334_556_778,
      getBalance: async () => 1_500_000_000,
      getParsedTokenAccountsByOwner: async () => ({ value: [] }),
    } as unknown as Parameters<typeof readSquadsVaultHoldings>[0]['connection'];

    const snapshot = await readSquadsVaultHoldings({
      connection: okConn,
      mode: 'mainnet',
      address: msKey,
      config: loadRuntimePolicyConfig(),
    });

    expect(snapshot.slot).toBe(334_556_778);
    expect(snapshot.vaultPda).toBe(vaultPda.toBase58());
    expect(snapshot.chainReceipt.id).toMatch(/^chain_[0-9a-f]{12}$/);
    expect(snapshot.chainReceipt.endpoint).toBe('solana.rpc.vaultRead');
    expect(snapshot.chainReceipt.params['slot']).toBe(334_556_778);
    expect(snapshot.chainReceipt.params['vault']).toBe(vaultPda.toBase58());
    expect(snapshot.chainReceipt.sha256).toMatch(/^[0-9a-f]{64}$/);

    const failingConn = {
      getAccountInfo: async () => {
        throw new Error('429 Too Many Requests from RPC');
      },
    } as unknown as Parameters<typeof fetchSquadsMultisigAccount>[0];

    await expect(fetchSquadsMultisigAccount(failingConn, msKey, 'mainnet')).rejects.toThrowError(
      SolanaRpcUnavailableError,
    );

    // Bad SOLANA_RPC_URL in evaluateTreasury returns typed UNAVAILABLE with retryAfterMs (never throws 500)
    process.env['SOLANA_RPC_URL'] = 'http://127.0.0.1:1';
    const evalRes = await evaluateTreasury({
      mode: 'mainnet',
      multisigPda: msKey.toBase58(),
    });
    expect(evalRes.status).toBe('UNAVAILABLE');
    if (evalRes.status === 'UNAVAILABLE') {
      expect(evalRes.retryAfterMs).toBeGreaterThan(0);
      expect(evalRes.reason).not.toContain('127.0.0.1:1');
    }
  });
});
