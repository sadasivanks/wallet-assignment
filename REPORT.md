# Candidate report — The last 10 credits

> Commit identifier: given with the submission (`git rev-parse HEAD`).
> All numbers below were measured on the candidate machine on 2026-12-14; raw files are in `reports/`.

## 1. Setup Record

| Item | Value |
|---|---|
| Hardware | Intel Core i3-8145U @ 2.10 GHz, 4 logical cores, 11.9 GB RAM |
| OS | Windows_NT 10.0.26200 x64 |
| Node.js | v22.11.0 |
| MySQL | **9.1.0** (WampServer), InnoDB. The brief asks for MySQL 8 —  |
| Isolation level | REPEATABLE-READ (global). Spend uses locking reads (`FOR UPDATE`); GET uses `START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY` |
| MySQL max_connections | 151 |
| Connection pool per process | 10 (`DB_POOL_SIZE`), `waitForConnections: true`, unlimited queue |
| API processes | 2 separate Node processes, each with its own pool: API 1 :3001 (PID 20816), API 2 :3002 (PID 4116) during the burst run |
| HTTP client limits (burst) | `node:http` Agent, `maxSockets: Infinity`, keep-alive, **0 automatic retries** |
| Timeouts | burst client 30 000 ms per request; browser spend 8 000 ms (`VITE_SPEND_TIMEOUT_MS`) |
| Routing method | client-side: request *i* → API `(i % 2) + 1`; GET loop (4 readers) alternates the same way. No load balancer |
| Commands | `npm run setup`, `npm start`, `npm test`, `npm run burst`, `npm run failures` |

## 2. Burst results

Command: `npm run burst` with both APIs running. Each row uses a fresh wallet; N distinct requestIds are prepared and
released together behind one promise gate; 4 GET readers run from 300 ms before until 300 ms after the burst.
**Peak in flight is measured in the load client** (requests sent but not yet answered). Run at 2026-12-14T18:17:37Z.

| Target N | Peak in flight | Success / insufficient / error | Final balance / ledger rows | p95 ms / req/s |
|---|---|---|---|---|
| 1 | 1 | 1 / 0 / 0 | 9 / 1 | 33.2 / 29.9 |
| 10 | 10 | 10 / 0 / 0 | 0 / 10 | 75.5 / 130.1 |
| 100 | 100 | 10 / 90 / 0 | 0 / 10 | 312.6 / 287.1 |
| 1,000 | 1,000 | 10 / 990 / 0 | 0 / 10 | 2,496.2 / 365.2 |

| Target N | Wallet | Duration ms | Requests API 1 / API 2 | Timeouts | GETs total (before / overlapping / after) | Inconsistent GETs | Request rows |
|---|---|---|---|---|---|---|---|
| 1 | 28 | 33.4 | 1 / 0 | 0 | 270 (154 / 17 / 99) | 0 | 1 |
| 10 | 29 | 76.9 | 5 / 5 | 0 | 398 (168 / 30 / 200) | 0 | 10 |
| 100 | 30 | 348.3 | 50 / 50 | 0 | 408 (167 / 49 / 192) | 0 | 100 |
| 1,000 | 31 | 2,738.0 | 500 / 500 | 0 | 469 (216 / 49 / 204) | 0 | 1,000 |

A GET counts as inconsistent if it failed, showed a negative balance, had `balance + transactionCount ≠ 10`, or was
missing any spend whose success response arrived before that GET started. N = 1 cannot be split across two APIs.

Database verification (run after the burst; the script runs the same per-wallet query and stores it in the raw file):
```sql
SELECT w.id, w.balance, COUNT(t.id) AS ledger_rows, w.balance + COUNT(t.id) AS total
FROM wallets w LEFT JOIN wallet_transactions t ON t.wallet_id = w.id
WHERE w.id IN (28, 29, 30, 31) GROUP BY w.id;
```
Raw output: `reports/raw/burst-2026-12-14T18-17-43-279Z.json` and `reports/burst-2026-12-14T18-17-43-279Z.md`

## 3. Failure evidence

Command: `npm run failures` with `FAILURE_INJECTION=true` → `reports/raw/failures-2026-12-14T18-18-02-469Z.json`.
The hooks only work when the API runs with `FAILURE_INJECTION=true`.

**A. 50 concurrent calls sharing one requestId** — wallet 32, requestId `dup50-32`, 25 calls to API 1 and 25 to API 2 via `Promise.all`.

| | Expected | Observed |
|---|---|---|
| Responses | all identical success, one transactionId | 1 distinct response: `success`, transactionId `0821abc1-9d2b-45c7-8beb-bec68c64c0ef`, balance 9 |
| DB before | 10 / 0 ledger / 0 requests | 10 / 0 / 0 |
| DB after | 9 / 1 / 1 | 9 / 1 / 1 |

**B. Lost HTTP response after commit, then retry** — wallet 33, requestId `lost-33`.
Triggered with header `x-drop-response-after-commit: true`: API 1 commits, then calls `req.socket.destroy()`
(`backend/src/controllers/walletController.ts`).

| | Expected | Observed |
|---|---|---|
| First call (API 1) | network error, no response | status 0, `fetch failed (UND_ERR_SOCKET)` |
| DB after commit | 9 / 1 / 1 although the client saw nothing | 9 / 1 / 1, transaction `48462fa8-cd46-451a-835f-b050178b0467` |
| Retry, same id (API 2) | same transactionId, balance 9 | 200 `success`, transactionId `48462fa8-cd46-451a-835f-b050178b0467`, balance 9 |
| DB after retry | unchanged | 9 / 1 / 1 (unchanged) |

**B (UI). Same failure from the browser** — wallet 3, API 1. *Test tools* → tick *Lose the HTTP response after the
server commits* → Spend. The panel showed *Outcome unknown* and kept requestId `4b12bee0-d470-40c7-9608-b59a0afeffaf`
in localStorage. Retry was pressed several times with the box still ticked; the API log shows every attempt replayed
the same stored result (transactionId `6b76935e-1414-4d8b-bd7f-cab5ab1ac3c0`, balance 9) and no new deduction.
The log shows two attempts per click ~7 ms apart: the browser itself re-sends a request when a reused keep-alive
connection is reset before any response bytes, which idempotency absorbs. After unticking, Retry returned HTTP 200
and the UI showed *Confirmed — Recovered by retry*. Evidence: the API log lines quoted above. Screenshots of this
UI run were not saved (see *Unfinished checks*); the same flow can be repeated from *Test tools* and checked with
`SELECT * FROM wallet_requests WHERE wallet_id = 3;`.

**C. Exception between database changes, before commit** — wallet 34, requestId `boom-34`.
Triggered with header `x-fail-after-update: true`: `throw` after `UPDATE wallets`, before `INSERT wallet_transactions`
(`backend/src/services/walletService.ts`).

| | Expected | Observed |
|---|---|---|
| First call (API 1) | HTTP 500 | 500 `internal_error` |
| DB after failure | identical to before: 10 / 0 / 0 | 10 / 0 / 0 |
| Same id later (API 2) | applies once | 200 `success`, transactionId `295a498f-1c65-4579-8a64-8395d6ceb0f3`, balance 9; DB 9 / 1 / 1 |

## 4. Explain your design

**What protects the last credit.** `SELECT balance FROM wallets WHERE id = ? FOR UPDATE` at the start of the spend
transaction (`backend/src/services/walletService.ts`, `spendOnce`). Every spend on a wallet, from either process,
must take this row lock, so check-balance → write → commit is serialized per wallet. The `CHECK (balance BETWEEN 0 AND 10)`
constraint is a second guard. Tests: *5. last credit*, *7. 1000 concurrent*.

**How duplicate outcomes survive restarts.** The outcome is stored in `wallet_requests` with
`UNIQUE (wallet_id, request_id)` in the **same transaction** as the balance change and ledger row, including
`insufficient_credits` rejections. A repeat looks it up (under the wallet lock) and returns the stored result. Nothing
lives in process memory. Tests: *3*, *4*, *11*, *12. outcome survives restart of both APIs*.

**How the GET stays consistent.** `getWallet` runs `START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY` and reads
the balance and the ledger from that one snapshot, so `balance + count = 10` always holds. The snapshot is created when
the GET starts; a spend whose success response was already sent was committed before that, so it is included no matter
which process serves the read. Test: *8*; burst column *inconsistent GETs*.

**What a timeout tells the browser.** Nothing about the outcome: the spend may or may not have committed. The UI
therefore saves `{requestId}` to localStorage *before* sending, keeps it on timeout / network error / 5xx, shows
*Outcome unknown*, blocks new spends for that wallet, and offers *Retry same request* with the identical id. Only a
definite answer (success, insufficient, 4xx) clears it. A new click on Spend always creates a new id.
Code: `frontend/src/services/spendFlow.ts`; test *13* (`frontend/tests/spendFlow.test.ts`).

## 5. Interpret the run

**Measured bottleneck: all spends on one wallet are serialized by its row lock.** In the N = 1,000 burst the first
10 responses (the successes) all arrived at ~586–599 ms, and after that each response came about 2 ms after the one
before (600 ms → 2,641 ms), almost in requestId order. That steady per-request gap is what a single queue looks like:
each spend waits for the `FOR UPDATE` lock on wallet 31, does its work, commits, and releases it. Throughput barely
moved between N = 100 and N = 1,000 (287 → 365 req/s) while p95 grew 8× (313 → 2,496 ms). This is by design — it is
the operation that protects the last credit — and it only limits throughput **per wallet**.

*Unverified hypothesis:* the ~590 ms before the first response at N = 1,000 is mostly connection setup and the
10-connection pool queue in each process, not lock waiting. To test: rerun `npm run burst -- --n 1000` with
`DB_POOL_SIZE` = 5, 10 and 50, and query `performance_schema.data_lock_waits` during the burst. If the wallet lock is
the limit, a bigger pool will not reduce p95 much; a burst spread over many wallets should scale instead.

**Implementation decision I verified myself.** I removed `FOR UPDATE` from the wallet
`SELECT` in `backend/src/services/walletService.ts` and ran the backend tests on MySQL 9.1.0
(`reports/raw/npm-test-without-for-update.txt`). The concurrency tests failed: test 5 (last
credit, 20 requests via both APIs) and test 7 with N = 10, 100 and 1,000 no longer got the
expected success / insufficient_credits counts, because part of the requests ended in
HTTP 500. The exact counts are in the file above. The API logs in the same file show
`ER_LOCK_DEADLOCK` on both processes: without the wallet row lock, concurrent transactions
all read balance 10, then locked `wallet_requests` and tried to insert, blocking each other
until InnoDB rolled them back. The CHECK constraint and the UNIQUE key still prevented a
negative balance or a double charge, but clients got errors instead of a definite answer.
After restoring `FOR UPDATE`, all tests pass again (`reports/raw/npm-test.txt`: backend
16/16, frontend 3/3). The row lock is what makes spends on one wallet run one at a time and
always end in success or insufficient_credits.

**Unfinished checks.**
- Measurements were taken on MySQL **9.1.0**, not MySQL 8 as the brief requires. Not re-run on MySQL 8 yet.
- `docker compose up --build` (MySQL 8 + both APIs + UI) is written but was not run: Docker Desktop was installed,
  but the WSL download it needs failed on an unstable internet connection.
- Burst ran once per N; no repeated runs or variance measured.
- Screenshots of the UI lost-response run were not saved; the evidence is the API log and the automated tests
  (backend test 9, frontend test 13).

**Test results on this machine.** `npm test` → backend 16/16 pass, frontend 3/3 pass
(`reports/raw/npm-test.txt`, MySQL 9.1.0).