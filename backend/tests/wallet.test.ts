/**
 * Integration tests: real MySQL + two real API processes (separate PIDs, separate pools).
 * Nothing is mocked. Each test uses a fresh wallet.
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { ApiProcesses, API, db, dbState, freshWallet, getWallet, rid, spend } from './helpers';

const apis = new ApiProcesses();
before(async () => {
  await apis.start();
  const pids = apis.pids();
  assert.notEqual(pids[0], pids[1], 'APIs must be separate processes');
});
after(async () => {
  await apis.stop();
  await db.end();
});

describe('basic', () => {
  test('1. initial wallet: balance 10, no transactions', async () => {
    const w = await freshWallet();
    const r = await getWallet(0, w);
    assert.equal(r.balance, 10);
    assert.equal(r.transactionCount, 0);
  });

  test('2. normal spend: balance 9, one transaction', async () => {
    const w = await freshWallet();
    const r = await spend(0, w, rid('n'));
    assert.equal(r.code, 200);
    assert.equal(r.body.status, 'success');
    assert.equal(r.body.balance, 9);
    assert.match(r.body.transactionId, /^[0-9a-f-]{36}$/);
    const g = await getWallet(1, w);
    assert.equal(g.balance, 9);
    assert.equal(g.transactionCount, 1);
    assert.equal(g.transactions[0].transactionId, r.body.transactionId);
  });

  test('3. idempotency: repeated requestId (both APIs) deducts once, same result', async () => {
    const w = await freshWallet();
    const id = rid('idem');
    const results = [];
    for (let i = 0; i < 6; i++) results.push(await spend(i % 2, w, id));
    for (const r of results) assert.deepEqual(r.body, results[0].body);
    assert.deepEqual(await dbState(w), { balance: 9, ledgerRows: 1, requestRows: 1 });
  });

  test('6. different wallets can reuse the same requestId', async () => {
    const [a, b] = [await freshWallet(), await freshWallet()];
    const id = rid('shared');
    const ra = await spend(0, a, id);
    const rb = await spend(1, b, id);
    assert.equal(ra.body.status, 'success');
    assert.equal(rb.body.status, 'success');
    assert.notEqual(ra.body.transactionId, rb.body.transactionId);
    assert.equal((await dbState(a)).balance, 9);
    assert.equal((await dbState(b)).balance, 9);
  });

  test('validation: 400 for bad input, 404 for unknown wallet', async () => {
    const w = await freshWallet();
    const bad = await fetch(`${API[0]}/wallets/${w}/spend`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    assert.equal(bad.status, 400);
    const badId = await fetch(`${API[0]}/wallets/abc`);
    assert.equal(badId.status, 400);
    const missing = await spend(0, 999999999, rid('x'));
    assert.equal(missing.code, 404);
    assert.equal((await dbState(w)).requestRows, 0);
  });
});

describe('concurrency', () => {
  test('4. 50 concurrent requests, same requestId, across both APIs: one deduction', async () => {
    const w = await freshWallet();
    const id = rid('dup50');
    const rs = await Promise.all(Array.from({ length: 50 }, (_, i) => spend(i % 2, w, id)));
    assert.ok(rs.every((r) => r.code === 200));
    assert.equal(new Set(rs.map((r) => JSON.stringify(r.body))).size, 1, 'all responses identical');
    assert.equal(rs[0].body.status, 'success');
    assert.deepEqual(await dbState(w), { balance: 9, ledgerRows: 1, requestRows: 1 });
  });

  test('5. last credit: 20 different requestIds via both APIs, exactly one succeeds', async () => {
    const w = await freshWallet(1);
    const rs = await Promise.all(Array.from({ length: 20 }, (_, i) => spend(i % 2, w, rid(`last${i}`))));
    const ok = rs.filter((r) => r.body.status === 'success');
    const no = rs.filter((r) => r.body.status === 'insufficient_credits');
    assert.equal(ok.length, 1);
    assert.equal(no.length, 19);
    assert.equal(ok[0].body.balance, 0);
    const s = await dbState(w);
    assert.equal(s.balance, 0);
    assert.equal(s.ledgerRows, 10);
  });

  for (const n of [1, 10, 100, 1000]) {
    test(`7. ${n} concurrent distinct spends on a fresh wallet`, async () => {
      const w = await freshWallet();
      const rs = await Promise.all(Array.from({ length: n }, (_, i) => spend(i % 2, w, rid(`c${n}-${i}`))));
      const ok = rs.filter((r) => r.body.status === 'success').length;
      const no = rs.filter((r) => r.body.status === 'insufficient_credits').length;
      assert.equal(ok, Math.min(n, 10));
      assert.equal(no, n - Math.min(n, 10));
      const s = await dbState(w);
      assert.equal(s.balance, 10 - Math.min(n, 10));
      assert.equal(s.balance + s.ledgerRows, 10);
      assert.equal(s.requestRows, n);
    });
  }

  test('8. GET consistency during concurrent spending, and read-after-success across APIs', async () => {
    const w = await freshWallet();
    let stop = false;
    const reads: { startedAt: number; balance: number; count: number; txIds: Set<string> }[] = [];
    const loop = (async () => {
      let i = 0;
      while (!stop) {
        const startedAt = performance.now();
        const g = await getWallet(i++ % 2, w);
        reads.push({ startedAt, balance: g.balance, count: g.transactionCount, txIds: new Set(g.transactions.map((t) => t.transactionId)) });
      }
    })();
    const successes: { at: number; tx: string }[] = [];
    await Promise.all(
      Array.from({ length: 40 }, async (_, i) => {
        const r = await spend(i % 2, w, rid(`g${i}`));
        if (r.body.status === 'success') successes.push({ at: performance.now(), tx: r.body.transactionId });
      }),
    );
    // after each success, a GET on the OTHER api must already include it
    for (const s of successes) {
      for (const api of [0, 1]) {
        const g = await getWallet(api, w);
        assert.ok(g.transactions.some((t) => t.transactionId === s.tx));
      }
    }
    stop = true;
    await loop;
    assert.ok(reads.length > 0);
    for (const r of reads) {
      assert.ok(r.balance >= 0, 'never negative');
      assert.equal(r.balance + r.count, 10, 'balance + count = 10');
      for (const s of successes) if (r.startedAt > s.at) assert.ok(r.txIds.has(s.tx), 'GET started after success must include it');
    }
  });
});

describe('failures', () => {
  test('9. lost HTTP response after commit: retry with same requestId returns original, no second deduction', async () => {
    const w = await freshWallet();
    const id = rid('lost');
    await assert.rejects(spend(0, w, id, { 'x-drop-response-after-commit': 'true' }));
    const committed = await dbState(w);
    assert.deepEqual(committed, { balance: 9, ledgerRows: 1, requestRows: 1 }, 'spend committed although response was lost');
    const [[row]] = await db.query<any[]>('SELECT transaction_id FROM wallet_requests WHERE wallet_id = ? AND request_id = ?', [w, id]);
    const retry = await spend(1, w, id);
    assert.deepEqual(retry.body, { status: 'success', transactionId: row.transaction_id, balance: 9 });
    assert.deepEqual(await dbState(w), committed);
  });

  test('10. exception between DB changes before commit: full rollback', async () => {
    const w = await freshWallet();
    const id = rid('boom');
    const r = await spend(0, w, id, { 'x-fail-after-update': 'true' });
    assert.equal(r.code, 500);
    assert.deepEqual(await dbState(w), { balance: 10, ledgerRows: 0, requestRows: 0 });
    // the same requestId can then be applied normally
    const again = await spend(1, w, id);
    assert.equal(again.body.status, 'success');
    assert.deepEqual(await dbState(w), { balance: 9, ledgerRows: 1, requestRows: 1 });
  });

  test('11. insufficient credits is stored and replayed', async () => {
    const w = await freshWallet(0);
    const id = rid('empty');
    const first = await spend(0, w, id);
    assert.deepEqual(first.body, { status: 'insufficient_credits' });
    const before = await dbState(w);
    const again = await spend(1, w, id);
    assert.deepEqual(again.body, first.body);
    assert.deepEqual(await dbState(w), before);
    assert.equal(before.ledgerRows, 10);
    const [[row]] = await db.query<any[]>('SELECT status FROM wallet_requests WHERE wallet_id = ? AND request_id = ?', [w, id]);
    assert.equal(row.status, 'insufficient_credits');
  });

  test('12. outcome survives restart of both APIs', async () => {
    const w = await freshWallet();
    const id = rid('restart');
    const first = await spend(0, w, id);
    const oldPids = apis.pids();
    await apis.stop();
    await apis.start();
    assert.notDeepEqual(apis.pids(), oldPids);
    for (const api of [0, 1]) assert.deepEqual((await spend(api, w, id)).body, first.body);
    assert.deepEqual(await dbState(w), { balance: 9, ledgerRows: 1, requestRows: 1 });
  });
});
