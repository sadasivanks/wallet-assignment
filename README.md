# The last 10 credits — wallet with two API processes

MySQL 8 (InnoDB) · Node.js + TypeScript + Express (`mysql2/promise`) · React + Vite + Axios.

Two **independent** API processes (separate OS processes, separate connection pools) share one database:

| Process | URL |
|---|---|
| API 1 | http://localhost:3001 |
| API 2 | http://localhost:3002 |
| UI | http://localhost:5173 |

## Endpoints

| Method | Path | Notes |
|---|---|---|
| POST | `/wallets/:id/spend` | body `{"requestId": "..."}` → `{"status":"success","transactionId","balance"}` or `{"status":"insufficient_credits"}` (both HTTP 200). 400 bad input, 404 unknown wallet, 500 → nothing committed |
| GET | `/wallets/:id` | `{ walletId, balance, transactionCount, transactions[] }` from one consistent snapshot |
| GET | `/health` | instance, pid, pool size, failure-injection flag |

## Run it

### Option A — Docker (one command, includes MySQL 8)
```
docker compose up --build
```
MySQL is exposed on host port **3307**. Set `FAILURE_INJECTION=true` in `.env` (root) to enable the test hooks.
> Note: the compose file was written but could not be run in the author's environment (no Docker registry access). See REPORT.md → unfinished checks.

### Option B — local MySQL 8 (Windows / macOS / Linux)
Requirements: Node 20+ (tested with 22), a running MySQL 8 server.
```
copy backend\.env.example backend\.env      (Windows)   |   cp backend/.env.example backend/.env
# edit backend/.env: DB_HOST, DB_PORT, DB_USER, DB_PASSWORD
npm run setup        # installs everything, creates wallet_db, runs migrations + seed
npm start            # API 1 + API 2 + UI in one command
```
`npm run setup` is safe to repeat (tables use IF NOT EXISTS; seed runs only on an empty table).

## Tests — one command
```
npm test
```
Backend tests start **their own** two API processes (ports 3101/3102, `FAILURE_INJECTION=true`) against the real
database in `backend/.env`, so nothing else needs to be running. Each test creates fresh wallets.

| # | Test | File |
|---|---|---|
| 1–3, 6 | initial wallet, normal spend, idempotency, same requestId on different wallets | backend/tests/wallet.test.ts |
| 4 | 50 concurrent calls, one requestId, split over both APIs | 〃 |
| 5 | last credit: 20 distinct requestIds, exactly one succeeds | 〃 |
| 7 | 1 / 10 / 100 / 1000 concurrent distinct spends | 〃 |
| 8 | GET consistency during spending + read-after-success across APIs | 〃 |
| 9 | response lost after commit → retry returns original | 〃 |
| 10 | exception between DB changes → full rollback | 〃 |
| 11 | insufficient_credits stored and replayed | 〃 |
| 12 | outcome survives restart of both APIs | 〃 |
| 13 | UI: timeout keeps requestId in localStorage, Retry reuses it, new Spend gets a new id | frontend/tests/spendFlow.test.ts |

## Report measurements
Start the APIs first (`npm start`, with `FAILURE_INJECTION=true` in `backend/.env` for the failure run), then:
```
npm run burst        # N = 1, 10, 100, 1000  -> reports/burst-*.md + reports/raw/burst-*.json
npm run failures     # 3 failure scenarios   -> reports/raw/failures-*.json
```
UI failure evidence: open the UI → *Test tools* → tick *Lose the HTTP response after the server commits* → Spend →
the panel shows *Outcome unknown* → untick → *Retry same request*.

## Project layout
```
backend/   src/{config,database,services,controllers,routes,middleware}  tests/  scripts/{migrate,burst,failures}.ts
frontend/  src/{components,pages,services,hooks}  tests/
database/  migrations/  seeds/
reports/   burst + failure output (raw/)
docker-compose.yml  REPORT.md
```
