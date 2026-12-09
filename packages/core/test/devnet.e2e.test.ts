import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { getAssociatedTokenAddressSync } from '@solana/spl-token';
import * as multisig from '@sqds/multisig';
import { describe, expect, it } from 'vitest';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });
import {
  approveAndExecuteAsHumans,
  createSolanaConnection,
  evaluateTreasury,
  listSquadsProposals,
  parsePublicKey,
  parseSecretKeyFromEnv,
  proposeRebalanceIfBreached,
  proveInitiateOnlyGuardrail,
} from '../src/index';

describe('VaultGuard Live Solana Devnet E2E Lifecycle', () => {
  it(
    'detects breach -> Initiate-only agent proposes -> self-approve fails Unauthorized -> 2/2 humans approve & execute',
    async () => {
      const multisigAddr = process.env['SQUADS_DEVNET_MULTISIG_PDA']?.trim();
      const vaultAddr = process.env['SQUADS_DEVNET_VAULT_PDA']?.trim();
      const volatileMintAddr = process.env['DEVNET_VOLATILE_MINT']?.trim();
      const settlementAddr = process.env['DEVNET_SETTLEMENT_PUBKEY']?.trim();
      const coingeckoKey =
        process.env['COINGECKO_PRO_API_KEY']?.trim() ||
        process.env['COINGECKO_DEMO_API_KEY']?.trim();

      if (!multisigAddr || !vaultAddr || !volatileMintAddr || !settlementAddr || !coingeckoKey) {
        throw new Error(
          'Missing Devnet E2E prerequisites in .env. Run npm run setup:devnet and ensure COINGECKO_PRO_API_KEY is set.',
        );
      }

      const connection = createSolanaConnection('devnet', 'confirmed');
      const multisigPda = parsePublicKey(multisigAddr, 'SQUADS_DEVNET_MULTISIG_PDA');
      const vaultPda = parsePublicKey(vaultAddr, 'SQUADS_DEVNET_VAULT_PDA');
      const volatileMint = parsePublicKey(volatileMintAddr, 'DEVNET_VOLATILE_MINT');
      const settlementPubkey = parsePublicKey(settlementAddr, 'DEVNET_SETTLEMENT_PUBKEY');

      const agentKeypair = parseSecretKeyFromEnv('AGENT_PROPOSER_SECRET_KEY');
      const signer1 = parseSecretKeyFromEnv('DEMO_SIGNER_1_SECRET_KEY');
      const signer2 = parseSecretKeyFromEnv('DEMO_SIGNER_2_SECRET_KEY');

      const vaultAta = getAssociatedTokenAddressSync(volatileMint, vaultPda, true);
      const settlementAta = getAssociatedTokenAddressSync(volatileMint, settlementPubkey, true);

      const vaultBalanceBefore = await connection.getTokenAccountBalance(vaultAta);
      const settlementBalanceBefore = await connection.getTokenAccountBalance(settlementAta);

      // 1. Live evaluation (Solana Devnet Vault 0 + CoinGecko Analyst API)
      const evalOutcome = await evaluateTreasury({ mode: 'devnet' });
      expect(evalOutcome.status).toBe('OK');
      if (evalOutcome.status !== 'OK') {
        throw new Error(`Evaluation unavailable: ${evalOutcome.reason}`);
      }

      expect(evalOutcome.result.policyEvaluation.overallStatus).toBe('BREACH');
      expect(evalOutcome.result.receipts.length).toBeGreaterThan(0);
      expect(evalOutcome.result.trancheSummary.plans.length).toBeGreaterThan(0);

      // 2. Agent submits Tranche 1 proposal on Devnet (Initiate-only)
      const proposeOutcome = await proposeRebalanceIfBreached({
        mode: 'devnet',
        skipCooldown: true,
      });
      expect(proposeOutcome.status).toBe('PROPOSED');
      if (proposeOutcome.status !== 'PROPOSED') {
        throw new Error(`Expected PROPOSED outcome, got ${proposeOutcome.status}`);
      }

      const txIndexBigInt = BigInt(proposeOutcome.proposal.transactionIndex);
      const firstTranche = proposeOutcome.selectedPlan.tranches[0]!;
      expect(proposeOutcome.proposal.memoTag).toMatch(/^VG\|T1\/\d+\|RECEIPT:[0-9a-f]{16}$/);

      // Verify proposal is Active onchain
      const listedBefore = await listSquadsProposals(connection, multisigPda, 'devnet', 5);
      const activeProposal = listedBefore.find(
        (p) => p.transactionIndex === proposeOutcome.proposal.transactionIndex,
      );
      expect(activeProposal?.status).toBe('Active');
      expect(activeProposal?.memo).toBe(proposeOutcome.proposal.memoTag);

      // 3. Cryptographic Guardrail Proof: Initiate-only agent FAILS proposalApprove with Unauthorized
      const guardrailResult = await proveInitiateOnlyGuardrail({
        connection,
        multisigPda,
        transactionIndex: txIndexBigInt,
        agentKeypair,
      });
      expect(guardrailResult.passed).toBe(true);
      expect(guardrailResult.hasInitiate).toBe(true);
      expect(guardrailResult.hasVote).toBe(false);
      expect(guardrailResult.hasExecute).toBe(false);
      expect(guardrailResult.errorCode).toBe(6004);

      // 4. 2/2 Human Signers Approve & Execute on Devnet
      const execResult = await approveAndExecuteAsHumans({
        connection,
        multisigPda,
        transactionIndex: txIndexBigInt,
        signer1,
        signer2,
      });
      expect(execResult.executeSignature).toBeTruthy();

      // Verify Proposal is Executed onchain
      const [proposalPda] = multisig.getProposalPda({
        multisigPda,
        transactionIndex: txIndexBigInt,
      });
      const finalProposal = await multisig.accounts.Proposal.fromAccountAddress(
        connection,
        proposalPda,
      );
      expect(multisig.types.isProposalStatusExecuted(finalProposal.status)).toBe(true);

      // Verify Vault 0 token balance decreased and Settlement balance increased
      const vaultBalanceAfter = await connection.getTokenAccountBalance(vaultAta);
      const settlementBalanceAfter = await connection.getTokenAccountBalance(settlementAta);

      const expectedMovedBaseUnits = BigInt(Math.floor(firstTranche.tokenAmount * 1_000_000));
      const vaultDelta =
        BigInt(vaultBalanceBefore.value.amount) - BigInt(vaultBalanceAfter.value.amount);
      const settlementDelta =
        BigInt(settlementBalanceAfter.value.amount) - BigInt(settlementBalanceBefore.value.amount);

      expect(vaultDelta).toBe(expectedMovedBaseUnits);
      expect(settlementDelta).toBe(expectedMovedBaseUnits);
      expect(vaultDelta).toBeGreaterThan(0n);

      console.log('Devnet E2E Verified:', {
        multisigPda: multisigPda.toBase58(),
        transactionIndex: proposeOutcome.proposal.transactionIndex,
        memoTag: proposeOutcome.proposal.memoTag,
        guardrailError: `${guardrailResult.errorName} (${guardrailResult.errorCode})`,
        executeSignature: execResult.executeSignature,
        movedBaseUnits: expectedMovedBaseUnits.toString(),
      });
    },
    120_000,
  );
});
