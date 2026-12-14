/**
 * Test 13 – frontend retry behaviour.
 * Uses the real axios client against a local HTTP server that never answers
 * (a genuine network timeout), and an in-memory localStorage.
 */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { sendSpend } from '../src/services/api';
import { createPendingStore, pendingKey, type KeyValueStorage } from '../src/services/pendingStore';
import * as flow from '../src/services/spendFlow';

class MemoryStorage implements KeyValueStorage {
  m = new Map<string, string>();
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.m.set(k, v); }
  removeItem(k: string) { this.m.delete(k); }
}

let mode: 'hang' | 'answer' = 'hang';
const seen: string[] = [];
const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const { requestId } = JSON.parse(body);
    seen.push(requestId);
    if (mode === 'hang') return; // never respond -> client times out
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ status: 'success', transactionId: `tx-for-${requestId}`, balance: 9 }));
  });
});
let url = '';
before(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => { server.closeAllConnections(); server.close(); });

test('13. timeout keeps requestId in storage; Retry reuses it; new Spend gets a new one', async () => {
  const storage = new MemoryStorage();
  const store = createPendingStore(storage);
  const transport: flow.Transport = (w, id) => sendSpend(url, w, id, { timeoutMs: 300 });
  const walletId = 7;

  // 1) Spend -> server hangs -> timeout -> uncertain
  mode = 'hang';
  const s1 = await flow.newSpend(store, transport, walletId);
  assert.equal(s1.phase, 'uncertain');
  const stored = JSON.parse(storage.getItem(pendingKey(walletId))!);
  assert.equal(stored.requestId, seen[0], 'localStorage holds the id that was sent');
  if (s1.phase === 'uncertain') assert.match(s1.pending.lastError!, /No response within/);

  // 2) Clicking Spend again while uncertain does NOT create a new id or send anything
  const s2 = await flow.newSpend(store, transport, walletId);
  assert.equal(s2.phase, 'uncertain');
  assert.equal(seen.length, 1);

  // 3) Retry -> same id, original outcome recovered, storage cleared
  mode = 'answer';
  const s3 = await flow.retry(store, transport, walletId);
  assert.equal(seen[1], seen[0], 'retry reused the same requestId');
  assert.equal(s3.phase, 'confirmed');
  if (s3.phase === 'confirmed') {
    assert.equal(s3.result.transactionId, `tx-for-${seen[0]}`);
    assert.equal(s3.recoveredByRetry, true);
  }
  assert.equal(storage.getItem(pendingKey(walletId)), null);

  // 4) A new Spend after confirmation generates a different id
  const s4 = await flow.newSpend(store, transport, walletId);
  assert.equal(s4.phase, 'confirmed');
  assert.notEqual(seen[2], seen[0]);
});

test('pending request survives a "reload" (new store on the same storage)', async () => {
  const storage = new MemoryStorage();
  mode = 'hang';
  const before = seen.length;
  await flow.newSpend(createPendingStore(storage), (w, id) => sendSpend(url, w, id, { timeoutMs: 200 }), 3);
  const reloaded = flow.initialState(createPendingStore(storage), 3);
  assert.equal(reloaded.phase, 'uncertain');
  if (reloaded.phase === 'uncertain') assert.equal(reloaded.pending.requestId, seen[before]);
});

test('4xx is a definite rejection: storage cleared, not uncertain', async () => {
  const storage = new MemoryStorage();
  const store = createPendingStore(storage);
  const s = await flow.newSpend(store, async () => ({ kind: 'rejected', message: 'Wallet not found' }), 5);
  assert.equal(s.phase, 'error');
  assert.equal(storage.getItem(pendingKey(5)), null);
});
