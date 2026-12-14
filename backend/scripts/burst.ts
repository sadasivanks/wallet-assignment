/**
 * npm run burst                 (N = 1, 10, 100, 1000)
 * npm run burst -- --n 10,100   (custom)
 *
 * For each N: fresh wallet -> N clients with N distinct requestIds, released together,
 * alternating API 1 / API 2. A separate GET loop runs before, during and after the burst.
 * No automatic retries. Every outcome is recorded. Raw output -> ../reports/raw/.
 * Needs both APIs running (npm start) and DB access via backend/.env.
 */
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import mysql from 'mysql2/promise';
import { config } from '../src/config';

const arg = (k: string) => { const i = process.argv.indexOf(`--${k}`); return i >= 0 ? process.argv[i + 1] : undefined; };
const NS = (arg('n') ?? '1,10,100,1000').split(',').map(Number);
const TIMEOUT_MS = Number(arg('timeout') ?? 30_000);
const READERS = Number(arg('readers') ?? 4);
const PAD_MS = 300; // GET loop runs this long before and after the burst
const APIS = [process.env.API1_URL ?? 'http://127.0.0.1:3001', process.env.API2_URL ?? 'http://127.0.0.1:3002'];

// HTTP client: no socket cap, no keep-alive reuse limits, no retries.
const agent = new http.Agent({ keepAlive: true, maxSockets: Infinity, maxFreeSockets: 256 });

type HttpOut = { status: number; body: any; ms: number; start: number; end: number; err?: string };
function request(method: 'GET' | 'POST', url: string, body?: unknown): Promise<HttpOut> {
  const start = performance.now();
  return new Promise((resolve) => {
    const data = body === undefined ? undefined : JSON.stringify(body);
    const req = http.request(url, { method, agent, headers: data ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } : {} }, (res) => {
      let buf = '';
      res.on('data', (c) => (buf += c));
      res.on('end', () => {
        const end = performance.now();
        let parsed: any = null;
        try { parsed = JSON.parse(buf); } catch { /* non-JSON */ }
        resolve({ status: res.statusCode ?? 0, body: parsed, ms: end - start, start, end });
      });
    });
    req.setTimeout(TIMEOUT_MS, () => req.destroy(new Error('TIMEOUT')));
    req.on('error', (e) => { const end = performance.now(); resolve({ status: 0, body: null, ms: end - start, start, end, err: e.message }); });
    if (data) req.write(data);
    req.end();
  });
}

const pct = (xs: number[], p: number) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)];
};

async function main() {
  const db = await mysql.createConnection({
    host: config.db.host, port: config.db.port, user: config.db.user, password: config.db.password, database: config.db.database,
    ...(config.db.allowPublicKeyRetrieval ? { allowPublicKeyRetrieval: true } : {}),
  });
  const [[ver]] = await db.query<any[]>('SELECT VERSION() AS v, @@global.transaction_isolation AS iso, @@max_connections AS maxconn');
  const health = await Promise.all(APIS.map(async (u) => (await request('GET', `${u}/health`)).body));
  if (health.some((h) => h?.status !== 'ok')) throw new Error(`APIs not healthy: ${JSON.stringify(health)}`);
  if (health[0].pid === health[1].pid) throw new Error('API 1 and API 2 report the same PID');

  const setup = {
    when: new Date().toISOString(),
    hardware: { cpu: os.cpus()[0]?.model, cores: os.cpus().length, memoryGB: +(os.totalmem() / 2 ** 30).toFixed(1), platform: `${os.type()} ${os.release()} ${os.arch()}` },
    node: process.version,
    mysql: ver.v,
    isolation: ver.iso,
    mysqlMaxConnections: ver.maxconn,
    apis: health.map((h, i) => ({ url: APIS[i], instance: h.instance, pid: h.pid, poolSize: h.poolSize })),
    httpClient: { lib: 'node:http', maxSockets: 'Infinity', keepAlive: true, timeoutMs: TIMEOUT_MS, retries: 0 },
    routing: 'client-side: request i goes to API (i % 2) + 1; GET loop alternates the same way',
    getReaders: READERS,
  };
  console.log('SETUP', JSON.stringify(setup, null, 2));

  const rows: any[] = [];
  for (const n of NS) rows.push(await runBurst(db, n));
  await db.end();
  agent.destroy();

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const reportsDir = path.resolve(__dirname, '..', '..', 'reports');
  fs.mkdirSync(path.join(reportsDir, 'raw'), { recursive: true });
  const rawPath = path.join(reportsDir, 'raw', `burst-${stamp}.json`);
  fs.writeFileSync(rawPath, JSON.stringify({ setup, rows }, null, 2));

  const md = [
    `# Burst run ${setup.when}`, '',
    `Node ${setup.node} · MySQL ${setup.mysql} · ${setup.isolation} · pool ${setup.apis.map((a) => a.poolSize).join('/')} per process · ${setup.hardware.cpu} (${setup.hardware.cores} cores, ${setup.hardware.memoryGB} GB)`, '',
    'Peak in flight is measured in the load client (requests sent but not yet answered).', '',
    '| Target N | Peak in flight | Success / insufficient / error (timeouts) | Final balance / ledger rows | p95 ms / req/s | Duration ms | API1 / API2 | GETs (overlapping) | Inconsistent GETs | Wallet |',
    '|---|---|---|---|---|---|---|---|---|---|',
    ...rows.map((r) => `| ${r.n} | ${r.peakInFlight} | ${r.success} / ${r.insufficient} / ${r.errors} (${r.timeouts}) | ${r.db.balance} / ${r.db.ledgerRows} | ${r.p95Ms} / ${r.reqPerSec} | ${r.durationMs} | ${r.perApi.api1} / ${r.perApi.api2} | ${r.gets.total} (${r.gets.overlapping}) | ${r.gets.inconsistent} | ${r.walletId} |`),
    '', 'Verification query (per wallet):', '```sql',
    'SELECT w.id, w.balance, COUNT(t.id) AS ledger_rows, w.balance + COUNT(t.id) AS total',
    'FROM wallets w LEFT JOIN wallet_transactions t ON t.wallet_id = w.id',
    `WHERE w.id IN (${rows.map((r) => r.walletId).join(', ')}) GROUP BY w.id;`, '```', '',
    `Raw output: reports/raw/${path.basename(rawPath)}`,
  ].join('\n');
  const mdPath = path.join(reportsDir, `burst-${stamp}.md`);
  fs.writeFileSync(mdPath, md + '\n');
  console.log('\n' + md);
  console.log(`\nWrote ${path.relative(process.cwd(), rawPath)} and ${path.relative(process.cwd(), mdPath)}`);
}

async function runBurst(db: mysql.Connection, n: number) {
  const [ins] = await db.query<any>('INSERT INTO wallets (balance) VALUES (10)');
  const walletId = Number(ins.insertId);

  // --- GET loop (before, during, after) ---
  const gets: (HttpOut & { api: number })[] = [];
  let readersStop = false;
  const readers = Array.from({ length: READERS }, async (_, r) => {
    let i = r;
    while (!readersStop) {
      const api = i++ % 2;
      gets.push({ ...(await request('GET', `${APIS[api]}/wallets/${walletId}`)), api });
    }
  });
  await new Promise((r) => setTimeout(r, PAD_MS));

  // --- burst: prepare N clients, release together ---
  let inFlight = 0, peak = 0;
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const clients = Array.from({ length: n }, (_, i) => {
    const api = i % 2;
    const requestId = `burst-${n}-${walletId}-${i}`;
    return gate.then(async () => {
      inFlight++; peak = Math.max(peak, inFlight);
      const out = await request('POST', `${APIS[api]}/wallets/${walletId}/spend`, { requestId });
      inFlight--;
      return { ...out, api, requestId };
    });
  });
  const t0 = performance.now();
  release();
  const results = await Promise.all(clients);
  const t1 = performance.now();

  await new Promise((r) => setTimeout(r, PAD_MS));
  readersStop = true;
  await Promise.all(readers);

  // --- classify ---
  const success = results.filter((r) => r.status === 200 && r.body?.status === 'success');
  const insufficient = results.filter((r) => r.status === 200 && r.body?.status === 'insufficient_credits');
  const timeouts = results.filter((r) => r.err === 'TIMEOUT');
  const errors = results.length - success.length - insufficient.length;
  const writeStart = Math.min(...results.map((r) => r.start));
  const writeEnd = Math.max(...results.map((r) => r.end));

  let inconsistent = 0;
  const problems: string[] = [];
  for (const g of gets) {
    const why: string[] = [];
    if (g.status !== 200) why.push(`status ${g.status} ${g.err ?? ''}`);
    else {
      const b = g.body;
      if (b.balance < 0) why.push('negative balance');
      if (b.balance + b.transactionCount !== 10) why.push(`balance+count=${b.balance + b.transactionCount}`);
      if (b.transactions.length !== b.transactionCount) why.push('count != list length');
      const ids = new Set(b.transactions.map((t: any) => t.transactionId));
      const missing = success.filter((s) => s.end < g.start && !ids.has(s.body.transactionId));
      if (missing.length) why.push(`missing ${missing.length} spend(s) acknowledged before this GET started`);
    }
    if (why.length) { inconsistent++; if (problems.length < 20) problems.push(why.join('; ')); }
  }

  const [[dbRow]] = await db.query<any[]>(
    `SELECT w.balance,
            (SELECT COUNT(*) FROM wallet_transactions t WHERE t.wallet_id = w.id) AS ledgerRows,
            (SELECT COUNT(*) FROM wallet_requests q WHERE q.wallet_id = w.id) AS requestRows
     FROM wallets w WHERE w.id = ?`, [walletId]);

  const durationMs = +(t1 - t0).toFixed(1);
  const row = {
    n, walletId, peakInFlight: peak,
    success: success.length, insufficient: insufficient.length, errors, timeouts: timeouts.length,
    perApi: { api1: results.filter((r) => r.api === 0).length, api2: results.filter((r) => r.api === 1).length },
    durationMs,
    p50Ms: +pct(results.map((r) => r.ms), 50).toFixed(1),
    p95Ms: +pct(results.map((r) => r.ms), 95).toFixed(1),
    maxMs: +Math.max(...results.map((r) => r.ms)).toFixed(1),
    reqPerSec: +(n / ((t1 - t0) / 1000)).toFixed(1),
    gets: {
      total: gets.length,
      before: gets.filter((g) => g.end < writeStart).length,
      overlapping: gets.filter((g) => g.start < writeEnd && g.end > writeStart).length,
      after: gets.filter((g) => g.start > writeEnd).length,
      inconsistent, problems,
    },
    db: { balance: Number(dbRow.balance), ledgerRows: Number(dbRow.ledgerRows), requestRows: Number(dbRow.requestRows) },
    expected: { success: Math.min(n, 10), insufficient: n - Math.min(n, 10), balance: 10 - Math.min(n, 10) },
    errorSamples: results.filter((r) => !(r.status === 200 && r.body?.status)).slice(0, 10).map((r) => ({ status: r.status, err: r.err, body: r.body })),
    requests: results.map((r) => ({ requestId: r.requestId, api: r.api + 1, status: r.status, outcome: r.body?.status ?? r.err ?? r.body?.error, transactionId: r.body?.transactionId, ms: +r.ms.toFixed(1) })),
  };
  console.log(`N=${n}: success ${row.success}, insufficient ${row.insufficient}, errors ${row.errors}, timeouts ${row.timeouts}, peak ${peak}, p95 ${row.p95Ms}ms, GETs ${row.gets.total} (${row.gets.overlapping} overlapping, ${inconsistent} inconsistent), DB balance ${row.db.balance} / ledger ${row.db.ledgerRows}`);
  return row;
}

main().catch((e) => { console.error('burst failed:', e.message); process.exit(1); });
