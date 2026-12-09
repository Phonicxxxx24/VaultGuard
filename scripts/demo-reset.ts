import 'dotenv/config';
import { resetDevnetDemoTreasury } from '../packages/core/src/index';

async function main(): Promise<void> {
  const keepActive = process.argv.includes('--keep-active');
  console.log('=== VaultGuard Devnet Demo Reset ===');

  const res = await resetDevnetDemoTreasury({
    keepActive,
    onProgress: (msg) => console.log(msg),
  });

  console.log(
    `Reset complete! Overall policy status=${res.evaluation.policyEvaluation.overallStatus}, Paper=$${res.evaluation.valuation.paperTotalUsd.toFixed(2)}, Realizable=$${res.evaluation.valuation.realizableTotalUsd.toFixed(2)}, StableRunway=${res.evaluation.policyEvaluation.stableRunwayMonths?.toFixed(2) ?? 'N/A'}m.`,
  );
}

main().catch((err) => {
  console.error('demo:reset failed:', err);
  process.exit(1);
});
