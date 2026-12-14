import { spawn, type ChildProcess } from 'child_process';
import path from 'path';
import mysql from 'mysql2/promise';
import { config } from '../src/config';

export const TEST_PORTS = [Number(process.env.TEST_API1_PORT ?? 3101), Number(process.env.TEST_API2_PORT ?? 3102)];
export const API = TEST_PORTS.map((p) => `http://127.0.0.1:${p}`);

export const db = mysql.createPool({
  host: config.db.host,
  port: config.db.port,
  user: config.db.user,
  password: config.db.password,
  database: config.db.database,
  connectionLimit: 5,
  ...(config.db.allowPublicKeyRetrieval ? { allowPublicKeyRetrieval: true } : {}),
});

/** Fresh wallet with the given balance. Balances < 10 get matching ledger rows so the invariant holds. */
export async function freshWallet(balance = 10): Promise<number> {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [r] = await conn.query<any>('INSERT INTO wallets (balance) VALUES (?)', [balance]);
    const id = Number(r.insertId);
    for (let i = 0; i < 10 - balance; i++) {
      const tx = crypto.randomUUID();
      await conn.query('INSERT INTO wallet_transactions (id, wallet_id, request_id, amount) VALUES (?, ?, ?, -1)', [tx, id, `setup-${i}`]);
      await conn.query(
        `INSERT INTO wallet_requests (wallet_id, request_id, status, transaction_id, balance_after) VALUES (?, ?, 'success', ?, ?)`,
        [id, `setup-${i}`, tx, 9 - i],
      );
    }
    await conn.commit();
    return id;
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
}

/** Ground truth straight from MySQL. */
export async function dbState(walletId: number) {
  const [[w]] = await db.query<any[]>('SELECT balance FROM wallets WHERE id = ?', [walletId]);
  const [[t]] = await db.query<any[]>('SELECT COUNT(*) AS n FROM wallet_transactions WHERE wallet_id = ?', [walletId]);
  const [[q]] = await db.query<any[]>('SELECT COUNT(*) AS n FROM wallet_requests WHERE wallet_id = ?', [walletId]);
  return { balance: Number(w.balance), ledgerRows: Number(t.n), requestRows: Number(q.n) };
}

export async function spend(api: number, walletId: number, requestId: string, headers: Record<string, string> = {}) {
  const res = await fetch(`${API[api]}/wallets/${walletId}/spend`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify({ requestId }),
  });
  return { code: res.status, body: (await res.json()) as any };
}

export async function getWallet(api: number, walletId: number) {
  const res = await fetch(`${API[api]}/wallets/${walletId}`);
  return (await res.json()) as { walletId: number; balance: number; transactionCount: number; transactions: { transactionId: string; requestId: string }[] };
}

/** Two independent OS processes, each with its own connection pool. */
export class ApiProcesses {
  procs: ChildProcess[] = [];

  async start() {
    const serverTs = path.resolve(__dirname, '..', 'src', 'server.ts');
    this.procs = TEST_PORTS.map((port, i) =>
      spawn(process.execPath, ['--import', 'tsx', serverTs, '--port', String(port), '--name', `test-api${i + 1}`], {
        cwd: path.resolve(__dirname, '..'),
        env: { ...process.env, FAILURE_INJECTION: 'true' },
        stdio: ['ignore', 'ignore', 'inherit'],
      }),
    );
    await Promise.all(API.map(waitHealthy));
  }

  async stop() {
    await Promise.all(
      this.procs.map(
        (p) =>
          new Promise<void>((resolve) => {
            if (p.exitCode !== null) return resolve();
            p.once('exit', () => resolve());
            p.kill('SIGTERM');
          }),
      ),
    );
    this.procs = [];
  }

  pids() {
    return this.procs.map((p) => p.pid);
  }
}

async function waitHealthy(url: string) {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`${url}/health`);
      if (r.ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`API at ${url} did not become healthy`);
}

export const rid = (label: string) => `${label}-${crypto.randomUUID()}`;
