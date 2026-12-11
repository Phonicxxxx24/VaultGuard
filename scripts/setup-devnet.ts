import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import {
  createAssociatedTokenAccountIdempotent,
  createMint,
  getMint,
  mintTo,
} from '@solana/spl-token';
import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  Transaction,
  sendAndConfirmTransaction,
} from '@solana/web3.js';
import * as multisig from '@sqds/multisig';
import bs58 from 'bs58';
import {
  atomicWriteFileSync,
  confirmSignature,
  createSolanaConnection,
  findWorkspaceRootDir,
  getExplorerAddressUrl,
  getExplorerTxUrl,
  sanitizeRpcErrorText,
  syncDevnetPolicyConfig,
} from '../packages/core/src/index';

const ROOT_DIR = findWorkspaceRootDir();
const KEYS_DIR = path.join(ROOT_DIR, 'keys');
const TARGET_USDC_BASE_UNITS = 200_000n * 1_000_000n;
const TARGET_VOLATILE_BASE_UNITS = 2_500_000n * 1_000_000n;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function loadOrCreateKeypair(filename: string): { keypair: Keypair; created: boolean } {
  fs.mkdirSync(KEYS_DIR, { recursive: true });
  const filePath = path.join(KEYS_DIR, filename);

  if (fs.existsSync(filePath)) {
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as number[];
    return {
      keypair: Keypair.fromSecretKey(Uint8Array.from(raw)),
      created: false,
    };
  }

  const kp = Keypair.generate();
  atomicWriteFileSync(filePath, JSON.stringify(Array.from(kp.secretKey)));
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    // Best-effort permission hardening
  }
  return { keypair: kp, created: true };
}

async function tryAirdropWithRetry(
  connection: Connection,
  pubkey: PublicKey,
  solAmount: number,
  label: string,
  maxAttempts = 3,
): Promise<boolean> {
  const targetLamports = Math.round(solAmount * LAMPORTS_PER_SOL);
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      console.log(
        `Requesting Devnet airdrop (${solAmount} SOL) for ${label} (${pubkey.toBase58()}) [attempt ${attempt}/${maxAttempts}]...`,
      );
      const sig = await connection.requestAirdrop(pubkey, targetLamports);
      await confirmSignature(connection, sig, 'confirmed');
      return true;
    } catch (err) {
      const msg = sanitizeRpcErrorText(err instanceof Error ? err.message : String(err));
      console.warn(`Airdrop attempt ${attempt} for ${label} failed: ${msg}`);
      if (attempt < maxAttempts) {
        await sleep(2500 * attempt);
      }
    }
  }
  return false;
}

async function transferSol(
  connection: Connection,
  from: Keypair,
  to: PublicKey,
  lamports: number,
): Promise<string> {
  const tx = new Transaction().add(
    SystemProgram.transfer({
      fromPubkey: from.publicKey,
      toPubkey: to,
      lamports,
    }),
  );
  return sendAndConfirmTransaction(connection, tx, [from], { commitment: 'confirmed' });
}

function upsertEnvFile(updates: Record<string, string>): void {
  const envPath = path.join(ROOT_DIR, '.env');
  const examplePath = path.join(ROOT_DIR, '.env.example');
  const baseContent = fs.existsSync(envPath)
    ? fs.readFileSync(envPath, 'utf8')
    : fs.existsSync(examplePath)
      ? fs.readFileSync(examplePath, 'utf8')
      : '';

  const lines = baseContent.split(/\r?\n/);
  const seen = new Set<string>();
  const updatedLines = lines.map((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      return line;
    }
    const eqIdx = line.indexOf('=');
    if (eqIdx === -1) {
      return line;
    }
    const key = line.slice(0, eqIdx).trim();
    if (key in updates) {
      seen.add(key);
      return `${key}=${updates[key] ?? ''}`;
    }
    return line;
  });

  for (const [key, value] of Object.entries(updates)) {
    if (!seen.has(key)) {
      updatedLines.push(`${key}=${value}`);
    }
  }

  atomicWriteFileSync(envPath, `${updatedLines.join('\n').replace(/\n+$/, '')}\n`);
  try {
    fs.chmodSync(envPath, 0o600);
  } catch {
    // Best-effort permission hardening
  }
}

async function verifyMintAuthority(
  connection: Connection,
  rawMint: string | undefined,
  expectedAuthority: PublicKey,
): Promise<PublicKey | null> {
  if (!rawMint || rawMint.trim().length === 0) {
    return null;
  }
  try {
    const pubkey = new PublicKey(rawMint.trim());
    const mintInfo = await getMint(connection, pubkey);
    if (mintInfo.mintAuthority && mintInfo.mintAuthority.equals(expectedAuthority)) {
      return pubkey;
    }
    return null;
  } catch {
    return null;
  }
}

async function getTokenAccountRawBalance(
  connection: Connection,
  ata: PublicKey,
): Promise<bigint> {
  try {
    const bal = await connection.getTokenAccountBalance(ata, 'confirmed');
    return BigInt(bal.value.amount || '0');
  } catch {
    return 0n;
  }
}

async function main(): Promise<void> {
  const envPath = path.join(ROOT_DIR, '.env');
  if (fs.existsSync(envPath)) {
    dotenv.config({ path: envPath, override: false });
  }

  const forceRecreate = process.argv.includes('--force');
  const connection = createSolanaConnection('devnet', 'confirmed');
  console.log('=== VaultGuard Squads v4 Devnet Bootstrap (Idempotent) ===');

  const h1Res = loadOrCreateKeypair('humanSigner1.keypair.json');
  const h2Res = loadOrCreateKeypair('humanSigner2.keypair.json');
  const agentRes = loadOrCreateKeypair('agentProposer.keypair.json');
  const settleRes = loadOrCreateKeypair('settlementWallet.keypair.json');
  const msCreateRes = loadOrCreateKeypair('multisigCreateKey.keypair.json');

  const humanSigner1 = h1Res.keypair;
  const humanSigner2 = h2Res.keypair;
  const agentProposer = agentRes.keypair;
  const settlementWallet = settleRes.keypair;
  const multisigCreateKey = forceRecreate ? Keypair.generate() : msCreateRes.keypair;

  // Log ONLY public keys — NEVER log secret key bytes or base58 private keys
  console.log(`humanSigner1:     ${humanSigner1.publicKey.toBase58()} (${h1Res.created ? 'created' : 'reused keys/'})`);
  console.log(`humanSigner2:     ${humanSigner2.publicKey.toBase58()} (${h2Res.created ? 'created' : 'reused keys/'})`);
  console.log(`agentProposer:    ${agentProposer.publicKey.toBase58()} (Initiate ONLY, ${agentRes.created ? 'created' : 'reused keys/'})`);
  console.log(`settlementWallet: ${settlementWallet.publicKey.toBase58()} (${settleRes.created ? 'created' : 'reused keys/'})`);

  const minHuman1Lamports = Math.round(0.25 * LAMPORTS_PER_SOL);
  const minAgentLamports = Math.round(0.1 * LAMPORTS_PER_SOL);
  const minHuman2Lamports = Math.round(0.05 * LAMPORTS_PER_SOL);

  let human1Balance = await connection.getBalance(humanSigner1.publicKey);
  if (human1Balance < minHuman1Lamports + minAgentLamports + minHuman2Lamports) {
    const ok = await tryAirdropWithRetry(connection, humanSigner1.publicKey, 1.5, 'humanSigner1');
    if (!ok) {
      await tryAirdropWithRetry(connection, humanSigner1.publicKey, 1.0, 'humanSigner1', 2);
    }
    human1Balance = await connection.getBalance(humanSigner1.publicKey);
  }

  let agentBalance = await connection.getBalance(agentProposer.publicKey);
  if (agentBalance < minAgentLamports) {
    if (human1Balance >= minHuman1Lamports + minAgentLamports) {
      console.log('Funding agentProposer (0.10 SOL) from humanSigner1...');
      await transferSol(connection, humanSigner1, agentProposer.publicKey, minAgentLamports);
      human1Balance = await connection.getBalance(humanSigner1.publicKey);
    } else {
      await tryAirdropWithRetry(connection, agentProposer.publicKey, 1.0, 'agentProposer');
    }
    agentBalance = await connection.getBalance(agentProposer.publicKey);
  }

  let human2Balance = await connection.getBalance(humanSigner2.publicKey);
  if (human2Balance < minHuman2Lamports) {
    if (human1Balance >= minHuman1Lamports + minHuman2Lamports) {
      console.log('Funding humanSigner2 (0.05 SOL) from humanSigner1...');
      await transferSol(connection, humanSigner1, humanSigner2.publicKey, minHuman2Lamports);
      human1Balance = await connection.getBalance(humanSigner1.publicKey);
    } else {
      await tryAirdropWithRetry(connection, humanSigner2.publicKey, 0.5, 'humanSigner2');
    }
    human2Balance = await connection.getBalance(humanSigner2.publicKey);
  }

  if (human1Balance < minHuman1Lamports || agentBalance < Math.round(0.05 * LAMPORTS_PER_SOL)) {
    console.error('\nDevnet RPC faucet is unavailable/rate-limited and saved keypairs need Devnet SOL.');
    console.error('Fund ONLY humanSigner1 with >= 1.0 Devnet SOL at https://faucet.solana.com, then re-run `npm run setup:devnet`:');
    console.error(`  humanSigner1: ${humanSigner1.publicKey.toBase58()}`);
    process.exit(1);
  }

  console.log(
    `SOL balances: human1=${(human1Balance / LAMPORTS_PER_SOL).toFixed(3)} SOL, human2=${(human2Balance / LAMPORTS_PER_SOL).toFixed(3)} SOL, agent=${(agentBalance / LAMPORTS_PER_SOL).toFixed(3)} SOL`,
  );

  // Check if an existing valid 2-of-3 Squads v4 Multisig already exists onchain
  let multisigPda: PublicKey | null = null;
  let vaultPda: PublicKey | null = null;

  if (!forceRecreate) {
    const candidateStrs = [
      process.env['SQUADS_DEVNET_MULTISIG_PDA']?.trim(),
      multisig.getMultisigPda({ createKey: multisigCreateKey.publicKey })[0].toBase58(),
    ].filter((s): s is string => Boolean(s && s.length > 0));

    for (const candidateStr of candidateStrs) {
      try {
        const candidate = new PublicKey(candidateStr);
        const msAccount = await multisig.accounts.Multisig.fromAccountAddress(
          connection,
          candidate,
        );
        const hasH1 = msAccount.members.some(
          (m) => m.key.equals(humanSigner1.publicKey) && m.permissions.mask === 7,
        );
        const hasH2 = msAccount.members.some(
          (m) => m.key.equals(humanSigner2.publicKey) && m.permissions.mask === 7,
        );
        const hasAgentInitiateOnly = msAccount.members.some(
          (m) =>
            m.key.equals(agentProposer.publicKey) &&
            multisig.types.Permissions.has(m.permissions, multisig.types.Permission.Initiate) &&
            !multisig.types.Permissions.has(m.permissions, multisig.types.Permission.Vote) &&
            !multisig.types.Permissions.has(m.permissions, multisig.types.Permission.Execute),
        );

        if (msAccount.threshold === 2 && hasH1 && hasH2 && hasAgentInitiateOnly) {
          multisigPda = candidate;
          vaultPda = multisig.getVaultPda({ multisigPda: candidate, index: 0 })[0];
          console.log(
            `\nReusing existing Devnet Squads v4 Multisig: ${multisigPda.toBase58()} (Initiate-only agent mask=1 verified)`,
          );
          break;
        }
      } catch {
        // Candidate account does not exist yet on Devnet
      }
    }
  }

  if (!multisigPda || !vaultPda) {
    const [programConfigPda] = multisig.getProgramConfigPda({});
    const programConfig = await multisig.accounts.ProgramConfig.fromAccountAddress(
      connection,
      programConfigPda,
    );

    multisigPda = multisig.getMultisigPda({
      createKey: multisigCreateKey.publicKey,
    })[0];
    vaultPda = multisig.getVaultPda({
      multisigPda,
      index: 0,
    })[0];

    console.log(`\nCreating 2-of-3 Squads v4 Multisig: ${multisigPda.toBase58()}`);
    const createMsSig = await multisig.rpc.multisigCreateV2({
      connection,
      treasury: programConfig.treasury,
      createKey: multisigCreateKey,
      creator: humanSigner1,
      multisigPda,
      configAuthority: null,
      threshold: 2,
      timeLock: 0,
      rentCollector: null,
      members: [
        {
          key: humanSigner1.publicKey,
          permissions: multisig.types.Permissions.all(),
        },
        {
          key: humanSigner2.publicKey,
          permissions: multisig.types.Permissions.all(),
        },
        {
          key: agentProposer.publicKey,
          permissions: multisig.types.Permissions.fromPermissions([
            multisig.types.Permission.Initiate,
          ]),
        },
      ],
    });
    await confirmSignature(connection, createMsSig, 'confirmed');
    console.log(`Multisig created! tx: ${getExplorerTxUrl(createMsSig, 'devnet')}`);
  }

  console.log(`Vault 0 PDA: ${vaultPda.toBase58()}`);

  const vaultSolLamports = await connection.getBalance(vaultPda);
  if (vaultSolLamports < Math.round(0.02 * LAMPORTS_PER_SOL)) {
    const vaultFundSig = await transferSol(
      connection,
      humanSigner1,
      vaultPda,
      Math.round(0.05 * LAMPORTS_PER_SOL),
    );
    console.log(`Funded Vault 0 with 0.05 SOL: ${getExplorerTxUrl(vaultFundSig, 'devnet')}`);
  } else {
    console.log(
      `Vault 0 SOL already sufficient (${(vaultSolLamports / LAMPORTS_PER_SOL).toFixed(4)} SOL).`,
    );
  }

  // Reuse existing Devnet SPL mints if valid, else create
  let devnetUsdcMint = forceRecreate
    ? null
    : await verifyMintAuthority(
        connection,
        process.env['DEVNET_USDC_MINT'],
        humanSigner1.publicKey,
      );
  if (!devnetUsdcMint) {
    devnetUsdcMint = await createMint(
      connection,
      humanSigner1,
      humanSigner1.publicKey,
      null,
      6,
    );
    console.log(`Created DEVNET_USDC_MINT: ${devnetUsdcMint.toBase58()}`);
  } else {
    console.log(`Reusing DEVNET_USDC_MINT: ${devnetUsdcMint.toBase58()}`);
  }

  let devnetVolatileMint = forceRecreate
    ? null
    : await verifyMintAuthority(
        connection,
        process.env['DEVNET_VOLATILE_MINT'],
        humanSigner1.publicKey,
      );
  if (!devnetVolatileMint) {
    devnetVolatileMint = await createMint(
      connection,
      humanSigner1,
      humanSigner1.publicKey,
      null,
      6,
    );
    console.log(`Created DEVNET_VOLATILE_MINT: ${devnetVolatileMint.toBase58()}`);
  } else {
    console.log(`Reusing DEVNET_VOLATILE_MINT: ${devnetVolatileMint.toBase58()}`);
  }

  const vaultUsdcAta = await createAssociatedTokenAccountIdempotent(
    connection,
    humanSigner1,
    devnetUsdcMint,
    vaultPda,
    undefined,
    undefined,
    undefined,
    true,
  );
  const vaultVolatileAta = await createAssociatedTokenAccountIdempotent(
    connection,
    humanSigner1,
    devnetVolatileMint,
    vaultPda,
    undefined,
    undefined,
    undefined,
    true,
  );

  await createAssociatedTokenAccountIdempotent(
    connection,
    humanSigner1,
    devnetUsdcMint,
    settlementWallet.publicKey,
  );
  await createAssociatedTokenAccountIdempotent(
    connection,
    humanSigner1,
    devnetVolatileMint,
    settlementWallet.publicKey,
  );

  const curUsdc = await getTokenAccountRawBalance(connection, vaultUsdcAta);
  if (curUsdc < TARGET_USDC_BASE_UNITS) {
    const delta = TARGET_USDC_BASE_UNITS - curUsdc;
    await mintTo(connection, humanSigner1, devnetUsdcMint, vaultUsdcAta, humanSigner1, delta);
    console.log(`Topped up Vault 0 USDC (+${(Number(delta) / 1e6).toLocaleString('en-US')} USDC).`);
  } else {
    console.log(`Vault 0 USDC already sufficient (${(Number(curUsdc) / 1e6).toLocaleString('en-US')} USDC).`);
  }

  const curVolatile = await getTokenAccountRawBalance(connection, vaultVolatileAta);
  if (curVolatile < TARGET_VOLATILE_BASE_UNITS) {
    const delta = TARGET_VOLATILE_BASE_UNITS - curVolatile;
    await mintTo(
      connection,
      humanSigner1,
      devnetVolatileMint,
      vaultVolatileAta,
      humanSigner1,
      delta,
    );
    console.log(`Topped up Vault 0 Volatile (+${(Number(delta) / 1e6).toLocaleString('en-US')} tokens).`);
  } else {
    console.log(
      `Vault 0 Volatile already sufficient (${(Number(curVolatile) / 1e6).toLocaleString('en-US')} tokens).`,
    );
  }

  upsertEnvFile({
    SQUADS_DEVNET_MULTISIG_PDA: multisigPda.toBase58(),
    SQUADS_DEVNET_VAULT_PDA: vaultPda.toBase58(),
    DEVNET_USDC_MINT: devnetUsdcMint.toBase58(),
    DEVNET_VOLATILE_MINT: devnetVolatileMint.toBase58(),
    DEVNET_SETTLEMENT_PUBKEY: settlementWallet.publicKey.toBase58(),
    AGENT_PROPOSER_SECRET_KEY: bs58.encode(agentProposer.secretKey),
    DEMO_SIGNER_1_SECRET_KEY: bs58.encode(humanSigner1.secretKey),
    DEMO_SIGNER_2_SECRET_KEY: bs58.encode(humanSigner2.secretKey),
  });
  syncDevnetPolicyConfig(ROOT_DIR, devnetUsdcMint.toBase58(), devnetVolatileMint.toBase58());

  console.log('\nUpdated .env atomically (secrets written without printing) and synced policy.config.json.');
  console.log(`Inspect Multisig on Explorer: ${getExplorerAddressUrl(multisigPda.toBase58(), 'devnet')}`);
  console.log('Inspect Multisig on Squads UI: https://backup.app.squads.so (Custom RPC: https://api.devnet.solana.com)');
}

main().catch((err) => {
  console.error(
    'setup:devnet failed:',
    sanitizeRpcErrorText(err instanceof Error ? err.message : String(err)),
  );
  process.exit(1);
});
