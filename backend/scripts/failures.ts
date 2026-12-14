/**
 * npm run failures
 * Failure evidence for the report, against the RUNNING APIs (start them with FAILURE_INJECTION=true).
 * Each scenario uses a fresh wallet and prints expected vs observed, IDs and DB state before/after.
 *  A) 50 concurrent calls sharing one requestId, split across both APIs
 *  B) lost HTTP response after commit (server commits, then destroys the socket), then retry same id
 *  C) exception injected between the wallet UPDATE and the ledger INSERT, before commit
 */
import fs from 'fs';
import path from 'path';
import mysql from 'mysql2/promise';
import { config } from '../src/config';

const APIS = [process.env.API1_URL ?? 'http://127.0.0.1:3001', process.env.API2_URL ?? 'http://127.0.0.1:3002'];

async function post(api: number, w: number, requestId: string, headers: Record<string, string> = {}) {
  try {
    const r = await fetch(`${APIS[api]}/wallets/${w}/spend`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ requestId }) });
    return { api: api + 1, status: r.status, body: await r.json() };
  } catch (e: any) {
    return { api: api + 1, status: 0, error: `${e.message}${e.cause ? ` (${e.cause.code ?? e.cause.message})` : ''}` };
  }
}

async function main() {
  const db = await mysql.createConnection({
    host: config.db.host, port: config.db.port, user: config.db.user, password: config.db.password, database: config.db.database,
    ...(config.db.allowPublicKeyRetrieval ? { allowPublicKeyRetrieval: true } : {}),
  });
  const health = await Promise.all(APIS.map(async (u) => (await fetch(`${u}/health`)).json()));
  if (!health.every((h: any) => h.failureInjection)) throw new Error('Start both APIs with FAILURE_INJECTION=true in backend/.env');

  const fresh = async () => Number(((await db.query<any>('INSERT INTO wallets (balance) VALUES (10)'))[0] as any).insertId);
  const state = async (w: number) => {
    const [[x]] = await db.query<any[]>(
      `SELECT w.balance,
        (SELECT COUNT(*) FROM wallet_transactions t WHERE t.wallet_id = w.id) AS ledgerRows,
        (SELECT COUNT(*) FROM wallet_requests q WHERE q.wallet_id = w.id) AS requestRows
       FROM wallets w WHERE w.id = ?`, [w]);
    const [reqs] = await db.query<any[]>('SELECT request_id, status, transaction_id, balance_after FROM wallet_requests WHERE wallet_id = ?', [w]);
    return { balance: Number(x.balance), ledgerRows: Number(x.ledgerRows), requestRows: Number(x.requestRows), requests: reqs };
  };
  const out: any[] = [];

  // A
  {
    const w = await fresh(); const id = `dup50-${w}`;
    const before = await state(w);
    const rs = await Promise.all(Array.from({ length: 50 }, (_, i) => post(i % 2, w, id)));
    const distinct = [...new Set(rs.map((r) => JSON.stringify(r.body ?? r.error)))];
    const after = await state(w);
    out.push({
      scenario: 'A. 50 concurrent calls, one requestId, alternating API 1 / API 2',
      trigger: `Promise.all of 50 POST /wallets/${w}/spend {requestId:"${id}"}`,
      walletId: w, requestId: id,
      expected: 'all 50 responses identical success with one transactionId; balance 9; 1 ledger row; 1 request row',
      observed: { distinctResponses: distinct, perApi: { api1: rs.filter((r) => r.api === 1).length, api2: rs.filter((r) => r.api === 2).length } },
      dbBefore: before, dbAfter: after,
      pass: distinct.length === 1 && rs[0].body?.status === 'success' && after.balance === 9 && after.ledgerRows === 1 && after.requestRows === 1,
    });
  }
  // B
  {
    const w = await fresh(); const id = `lost-${w}`;
    const before = await state(w);
    const first = await post(0, w, id, { 'x-drop-response-after-commit': 'true' });
    const afterCommit = await state(w);
    const retry = await post(1, w, id);
    const afterRetry = await state(w);
    out.push({
      scenario: 'B. Lose a successful HTTP response after commit, retry with the same requestId',
      trigger: 'header x-drop-response-after-commit: true -> API commits, then req.socket.destroy() (controllers/walletController.ts)',
      walletId: w, requestId: id,
      expected: 'first call: network error, but DB already shows balance 9 + 1 ledger row; retry (other API) returns that same transactionId; DB unchanged by retry',
      observed: { firstCall: first, retry },
      dbBefore: before, dbAfterCommit: afterCommit, dbAfterRetry: afterRetry,
      pass: first.status === 0 && afterCommit.balance === 9 && retry.body?.transactionId === afterCommit.requests[0]?.transaction_id && JSON.stringify(afterRetry) === JSON.stringify(afterCommit),
    });
  }
  // C
  {
    const w = await fresh(); const id = `boom-${w}`;
    const before = await state(w);
    const first = await post(0, w, id, { 'x-fail-after-update': 'true' });
    const afterFail = await state(w);
    const retry = await post(1, w, id);
    const afterRetry = await state(w);
    out.push({
      scenario: 'C. Exception between database changes, before commit',
      trigger: 'header x-fail-after-update: true -> throw after UPDATE wallets, before INSERT wallet_transactions (services/walletService.ts)',
      walletId: w, requestId: id,
      expected: 'first call 500; DB identical to before (balance 10, 0 ledger rows, 0 request rows); same requestId later applies once',
      observed: { firstCall: first, retry },
      dbBefore: before, dbAfterFailure: afterFail, dbAfterRetry: afterRetry,
      pass: first.status === 500 && JSON.stringify(afterFail) === JSON.stringify(before) && retry.body?.status === 'success' && afterRetry.balance === 9,
    });
  }
  await db.end();

  for (const o of out) console.log(`\n${o.pass ? 'PASS' : 'FAIL'}  ${o.scenario}\n${JSON.stringify(o, null, 2)}`);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dir = path.resolve(__dirname, '..', '..', 'reports', 'raw');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `failures-${stamp}.json`);
  fs.writeFileSync(file, JSON.stringify(out, null, 2));
  console.log(`\nWrote ${path.relative(process.cwd(), file)}`);
  if (!out.every((o) => o.pass)) process.exit(1);
}
main().catch((e) => { console.error('failures failed:', e.message); process.exit(1); });
