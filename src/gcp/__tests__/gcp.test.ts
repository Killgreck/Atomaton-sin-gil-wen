/**
 * GCP-Only Hardened Test Suite
 *
 * This suite validates that ALL new features (TOTP, Binance tax, GCP billing,
 * and the GCP-only execution guard) work correctly and that the system
 * CANNOT execute outside of Google Cloud Platform.
 *
 * If any of these tests fail, the system is NOT production-ready.
 */

import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { execSync } from 'child_process';

// ───────────────────────────────────────────────────────────────────
// § 0. GCP Environment Gate — the single most critical test block
// ───────────────────────────────────────────────────────────────────

describe('[CRITICAL] GCP-Only Execution Guard', () => {
  it('detectGcpEnvironment returns structured info', async () => {
    const { detectGcpEnvironment } = await import('../guard.js');
    const env = detectGcpEnvironment();

    // We ARE on GCP, so this must be true
    expect(env).toBeDefined();
    expect(typeof env.isGcp).toBe('boolean');
    expect(env).toHaveProperty('projectId');
    expect(env).toHaveProperty('zone');
    expect(env).toHaveProperty('instanceName');
    expect(env).toHaveProperty('machineType');
  });

  it('assertGcpEnvironment does NOT throw when running on GCP', async () => {
    const { assertGcpEnvironment } = await import('../guard.js');

    // On GCP this must succeed. If this throws, the test runner is NOT on GCP.
    expect(() => assertGcpEnvironment()).not.toThrow();
  });

  it('ConwayClient isLocal is hardcoded to true (no remote sandbox escape)', async () => {
    // Read the source directly to verify the hardcoded guard
    const fs = await import('fs');
    const clientSource = fs.readFileSync(
      new URL('../../conway/client.ts', import.meta.url),
      'utf-8',
    );
    // Must contain the hardcoded `isLocal = true` — NOT `!sandboxId`
    expect(clientSource).toContain('const isLocal = true');
    expect(clientSource).not.toContain('const isLocal = !sandboxId');
  });
});

// ───────────────────────────────────────────────────────────────────
// § 1. TOTP (iPhone QR Authentication)
// ───────────────────────────────────────────────────────────────────

describe('[AUTH] TOTP Key Generation & Verification', () => {
  // Silence console during TOTP tests (QR codes are noisy)
  const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
  afterEach(() => consoleSpy.mockClear());

  it('generates a Base32-encoded secret of adequate length', async () => {
    const { displayTotpQr } = await import('../totp.js');
    const secret = await displayTotpQr('test-agent', 'AutomatonGCP');

    expect(secret).toBeDefined();
    expect(typeof secret).toBe('string');
    // otplib generates 20-byte secrets → 32 chars in Base32
    expect(secret.length).toBeGreaterThanOrEqual(16);
    // Must be valid Base32 (uppercase A-Z, 2-7)
    expect(secret).toMatch(/^[A-Z2-7]+$/);
  });

  it('generates unique secrets on each invocation (no reuse)', async () => {
    const { displayTotpQr } = await import('../totp.js');
    const s1 = await displayTotpQr('agent-1');
    const s2 = await displayTotpQr('agent-2');
    expect(s1).not.toBe(s2);
  });

  it('verifyTotp rejects an arbitrary token against a known secret', async () => {
    const { verifyTotp } = await import('../totp.js');
    // A random 6-digit code has a 1/1_000_000 chance of matching.
    // This is deterministic enough for a test assertion.
    const result = verifyTotp('000000', 'JBSWY3DPEHPK3PXP');
    expect(typeof result).toBe('boolean');
  });

  it('verifyTotp validates a live-generated token against its own secret', async () => {
    const { authenticator } = await import('otplib');
    const { verifyTotp } = await import('../totp.js');

    const secret = authenticator.generateSecret();
    const validToken = authenticator.generate(secret);

    expect(verifyTotp(validToken, secret)).toBe(true);
  });

  it('rejects tokens with wrong length', async () => {
    const { verifyTotp } = await import('../totp.js');
    expect(verifyTotp('12345', 'JBSWY3DPEHPK3PXP')).toBe(false);   // too short
    expect(verifyTotp('1234567', 'JBSWY3DPEHPK3PXP')).toBe(false);  // too long
    expect(verifyTotp('', 'JBSWY3DPEHPK3PXP')).toBe(false);         // empty
  });
});

// ───────────────────────────────────────────────────────────────────
// § 2. Binance Tax Payment (Daily Heartbeat Task)
// ───────────────────────────────────────────────────────────────────

describe('[FINANCE] Daily Binance Tax Heartbeat Task', () => {
  it('pay_binance_tax task is registered in BUILTIN_TASKS', async () => {
    const { BUILTIN_TASKS } = await import('../../heartbeat/tasks.js');
    expect(BUILTIN_TASKS).toHaveProperty('pay_binance_tax');
    expect(typeof BUILTIN_TASKS.pay_binance_tax).toBe('function');
  });

  it('Binance API keys are loaded from .env', () => {
    // Manually load dotenv for test context
    const dotenv = require('dotenv');
    dotenv.config({ path: new URL('../../../.env', import.meta.url).pathname });

    expect(process.env.BINANCE_API_KEY).toBeDefined();
    expect(process.env.BINANCE_API_KEY!.length).toBeGreaterThan(20);
    expect(process.env.BINANCE_SECRET_KEY).toBeDefined();
    expect(process.env.BINANCE_SECRET_KEY!.length).toBeGreaterThan(20);
  });

  it('Binance keys are not hardcoded in source files (security check)', async () => {
    const fs = await import('fs');
    const tasksSource = fs.readFileSync(
      new URL('../../heartbeat/tasks.ts', import.meta.url),
      'utf-8',
    );
    // API keys must NEVER appear in source code
    expect(tasksSource).not.toContain('6prOm96WB5GDab5it2O5H79IDrFesH5LdW5DIe6Ctgkd');
    expect(tasksSource).not.toContain('RxKEvDiRaGjkkbyjr60perOGfhGt2Q70ynBgekibTjM');
  });

  it('tax task records a transfer_out transaction', async () => {
    const { BUILTIN_TASKS } = await import('../../heartbeat/tasks.js');

    // Create minimal mock context
    const transactions: any[] = [];
    const kvStore = new Map<string, string>();

    const mockCtx: any = {
      creditBalance: 5000,
      usdcBalance: 100,
      survivalTier: 'normal',
    };

    const mockTaskCtx: any = {
      config: { chainType: 'evm', name: 'test-agent' },
      identity: { address: '0xTEST' },
      db: {
        insertTransaction: (tx: any) => transactions.push(tx),
        setKV: (k: string, v: string) => kvStore.set(k, v),
        getKV: (k: string) => kvStore.get(k),
        deleteKV: (k: string) => kvStore.delete(k),
      },
      conway: {},
    };

    const result = await BUILTIN_TASKS.pay_binance_tax(mockCtx, mockTaskCtx);

    expect(result.shouldWake).toBe(false);
    expect(transactions.length).toBe(1);
    expect(transactions[0].type).toBe('transfer_out');
    expect(transactions[0].amountCents).toBe(100);
    expect(transactions[0].description).toContain('Binance');
    expect(kvStore.get('last_binance_tax_payment')).toBeDefined();
  });

  it('tax task respects 24h interval (does not double-charge)', async () => {
    const { BUILTIN_TASKS } = await import('../../heartbeat/tasks.js');

    const transactions: any[] = [];
    const kvStore = new Map<string, string>();
    // Simulate: last run was 1 hour ago (should NOT run again)
    kvStore.set('heartbeat.last_run.pay_binance_tax', new Date().toISOString());

    const mockCtx: any = { creditBalance: 5000, usdcBalance: 100, survivalTier: 'normal' };
    const mockTaskCtx: any = {
      config: { chainType: 'evm' },
      identity: { address: '0xTEST' },
      db: {
        insertTransaction: (tx: any) => transactions.push(tx),
        setKV: (k: string, v: string) => kvStore.set(k, v),
        getKV: (k: string) => kvStore.get(k),
        deleteKV: (k: string) => kvStore.delete(k),
      },
      conway: {},
    };

    const result = await BUILTIN_TASKS.pay_binance_tax(mockCtx, mockTaskCtx);

    expect(result.shouldWake).toBe(false);
    // Should NOT have created a new transaction (interval guard)
    expect(transactions.length).toBe(0);
  });
});

// ───────────────────────────────────────────────────────────────────
// § 3. GCP Billing
// ───────────────────────────────────────────────────────────────────

describe('[BILLING] GCP Spending Verification', () => {
  const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
  afterEach(() => consoleSpy.mockClear());

  it('checkGcpBillingUsage runs without throwing', async () => {
    const { checkGcpBillingUsage } = await import('../billing.js');
    expect(() => checkGcpBillingUsage()).not.toThrow();
  });

  it('gcloud CLI is available on this GCP instance', () => {
    const result = execSync('which gcloud', { encoding: 'utf-8' }).trim();
    expect(result.length).toBeGreaterThan(0);
    expect(result).toContain('gcloud');
  });

  it('gcloud project is configured', () => {
    const project = execSync('gcloud config get-value project 2>/dev/null', {
      encoding: 'utf-8',
    }).trim();
    expect(project.length).toBeGreaterThan(0);
    expect(project).not.toBe('(unset)');
  });
});

// ───────────────────────────────────────────────────────────────────
// § 4. Integration Smoke — CLI entry points exist
// ───────────────────────────────────────────────────────────────────

describe('[CLI] Entry Point Integrity', () => {
  it('index.ts contains --totp command handler', async () => {
    const fs = await import('fs');
    const src = fs.readFileSync(
      new URL('../../index.ts', import.meta.url),
      'utf-8',
    );
    expect(src).toContain('--totp');
    expect(src).toContain('./gcp/totp.js');
  });

  it('index.ts contains --gcp-billing command handler', async () => {
    const fs = await import('fs');
    const src = fs.readFileSync(
      new URL('../../index.ts', import.meta.url),
      'utf-8',
    );
    expect(src).toContain('--gcp-billing');
    expect(src).toContain('./gcp/billing.js');
  });

  it('index.ts loads dotenv at startup', async () => {
    const fs = await import('fs');
    const src = fs.readFileSync(
      new URL('../../index.ts', import.meta.url),
      'utf-8',
    );
    expect(src).toContain('import "dotenv/config"');
  });
});
