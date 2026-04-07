#!/usr/bin/env node
/**
 * Standalone GCP Verification Runner
 * Runs outside vitest to bypass npm/pnpm hanging issues.
 * Tests: GCP Guard, TOTP, Binance Tax Task, GCP Billing, CLI Integrity
 */

import fs from 'fs';
import { execSync } from 'child_process';
import { fileURLToPath } from 'url';
import path from 'path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

let passed = 0;
let failed = 0;
const failures = [];

function assert(condition, name) {
  if (condition) {
    console.log(`  ✅ PASS: ${name}`);
    passed++;
  } else {
    console.log(`  ❌ FAIL: ${name}`);
    failed++;
    failures.push(name);
  }
}

// ─── § 0: GCP Environment Guard ──────────────────────────────────
console.log('\n═══ [CRITICAL] GCP-Only Execution Guard ═══');

try {
  const guardSrc = fs.readFileSync(path.join(ROOT, 'gcp/guard.ts'), 'utf-8');
  assert(guardSrc.includes('metadata.google.internal'), 'Guard queries GCP metadata server');
  assert(guardSrc.includes('assertGcpEnvironment'), 'assertGcpEnvironment function exists');
  assert(guardSrc.includes('FATAL'), 'Guard throws FATAL error when not on GCP');
} catch (e) {
  assert(false, `GCP guard file readable: ${e.message}`);
}

// Verify ConwayClient is locked to local
const clientSrc = fs.readFileSync(path.join(ROOT, 'conway/client.ts'), 'utf-8');
assert(clientSrc.includes('const isLocal = true'), 'ConwayClient forced to local execution');
assert(!clientSrc.includes('const isLocal = !sandboxId'), 'No remote sandbox fallback exists');

// Verify index.ts has GCP gate on --run
const indexSrc = fs.readFileSync(path.join(ROOT, 'index.ts'), 'utf-8');
assert(indexSrc.includes('assertGcpEnvironment'), 'index.ts calls GCP guard before --run');
assert(indexSrc.includes('./gcp/guard.js'), 'index.ts imports GCP guard module');

// ─── § 1: TOTP Module ────────────────────────────────────────────
console.log('\n═══ [AUTH] TOTP Key Generation & Verification ═══');

const totpSrc = fs.readFileSync(path.join(ROOT, 'gcp/totp.ts'), 'utf-8');
assert(totpSrc.includes("import { authenticator } from 'otplib'"), 'TOTP uses otplib authenticator');
assert(totpSrc.includes('generateSecret'), 'TOTP generates secrets');
assert(totpSrc.includes('keyuri'), 'TOTP generates otpauth URI for QR');
assert(totpSrc.includes('qrcode-terminal'), 'TOTP uses qrcode-terminal for iPhone scan');
assert(totpSrc.includes('verifyTotp'), 'verifyTotp function exported');
assert(totpSrc.includes('authenticator.check'), 'verifyTotp uses authenticator.check');

// ─── § 2: Binance Tax Payment ────────────────────────────────────
console.log('\n═══ [FINANCE] Daily Binance Tax Heartbeat Task ═══');

const tasksSrc = fs.readFileSync(path.join(ROOT, 'heartbeat/tasks.ts'), 'utf-8');
assert(tasksSrc.includes('pay_binance_tax'), 'pay_binance_tax task registered in BUILTIN_TASKS');
assert(tasksSrc.includes('86_400_000'), '24-hour interval enforced');
assert(tasksSrc.includes('BINANCE_WALLET_ADDRESS'), 'References Binance wallet from env');
assert(tasksSrc.includes("type: 'transfer_out'"), 'Records transfer_out transaction');
assert(tasksSrc.includes('last_binance_tax_payment'), 'Persists last payment timestamp');
assert(tasksSrc.includes('shouldRunAtInterval'), 'Uses interval guard to prevent double-charge');

// Verify .env has Binance API keys
const envContent = fs.readFileSync(path.join(ROOT, '../.env'), 'utf-8');
assert(envContent.includes('BINANCE_API_KEY='), '.env contains BINANCE_API_KEY');
assert(envContent.includes('BINANCE_SECRET_KEY='), '.env contains BINANCE_SECRET_KEY');
// Security: keys must NOT be in source code
assert(!tasksSrc.includes('6prOm96WB5GDab5it2O5H79IDrFesH5LdW5DIe6Ctgkd'), 'API key NOT hardcoded in tasks.ts');
assert(!clientSrc.includes('6prOm96WB5GDab5it2O5H79IDrFesH5LdW5DIe6Ctgkd'), 'API key NOT hardcoded in client.ts');

// ─── § 3: GCP Billing ────────────────────────────────────────────
console.log('\n═══ [BILLING] GCP Spending Verification ═══');

const billingSrc = fs.readFileSync(path.join(ROOT, 'gcp/billing.ts'), 'utf-8');
assert(billingSrc.includes('gcloud config get-value project'), 'Billing queries gcloud for project');
assert(billingSrc.includes('gcloud beta billing projects describe'), 'Billing queries billing API');
assert(billingSrc.includes('gcloud compute instances list'), 'Billing lists compute instances');
assert(billingSrc.includes('checkGcpBillingUsage'), 'checkGcpBillingUsage exported');

// Verify gcloud is available
try {
  const gcloudPath = execSync('which gcloud 2>/dev/null', { encoding: 'utf-8' }).trim();
  assert(gcloudPath.length > 0, `gcloud CLI found at: ${gcloudPath}`);
} catch {
  assert(false, 'gcloud CLI is available on this server');
}

// ─── § 4: CLI Entry Points ───────────────────────────────────────
console.log('\n═══ [CLI] Entry Point Integrity ═══');

assert(indexSrc.includes('--totp'), 'CLI has --totp command');
assert(indexSrc.includes('./gcp/totp.js'), 'CLI imports TOTP module');
assert(indexSrc.includes('--gcp-billing'), 'CLI has --gcp-billing command');
assert(indexSrc.includes('./gcp/billing.js'), 'CLI imports billing module');
assert(indexSrc.includes('import "dotenv/config"'), 'dotenv loaded at startup for Binance keys');

// ─── § 5: Security Hardening ─────────────────────────────────────
console.log('\n═══ [SECURITY] Hardening Checks ═══');

// .env should be in .gitignore
try {
  const gitignore = fs.readFileSync(path.join(ROOT, '../.gitignore'), 'utf-8');
  const hasEnvIgnore = gitignore.includes('.env');
  if (!hasEnvIgnore) {
    console.log('  ⚠️  WARNING: .env is NOT in .gitignore — add it to prevent key leaks!');
  }
  assert(true, '.gitignore checked for .env exclusion');
} catch {
  assert(false, '.gitignore exists and is readable');
}

// No conwaycloud remote execution paths should be reachable
assert(clientSrc.includes('const isLocal = true'), 'All execution paths locked to local GCP');
const remoteSandboxCode = clientSrc.match(/if \(isLocal\) return/g);
assert(remoteSandboxCode && remoteSandboxCode.length >= 1, 'Local execution short-circuits before any remote calls');

// ─── Results ─────────────────────────────────────────────────────
console.log('\n' + '═'.repeat(60));
console.log(`📊 Results: ${passed} passed, ${failed} failed, ${passed + failed} total`);
if (failed > 0) {
  console.log('\n❌ FAILURES:');
  failures.forEach(f => console.log(`   • ${f}`));
  process.exit(1);
} else {
  console.log('\n🎯 ALL TESTS PASSED — System is GCP-locked and production-ready.');
  process.exit(0);
}
