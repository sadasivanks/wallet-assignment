import { randomUUID } from 'crypto';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { pool } from '../database/pool';
import { HttpError } from '../errors';
import { logger } from '../logger';

export type SpendResult =
  | { status: 'success'; transactionId: string; balance: number }
  | { status: 'insufficient_credits' };

interface RequestRow extends RowDataPacket {
  status: 'success' | 'insufficient_credits';
  transaction_id: string | null;
  balance_after: number | null;
}

function toResult(row: RequestRow): SpendResult {
  return row.status === 'success'
    ? { status: 'success', transactionId: row.transaction_id!, balance: row.balance_after! }
    : { status: 'insufficient_credits' };
}

const RETRYABLE = new Set(['ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT']);

/**
 * Spend 1 credit, idempotent on (walletId, requestId).
 *
 * Concurrency: the wallet row is locked with SELECT ... FOR UPDATE first.
 * Every spend on one wallet (from any API process) waits on that row lock,
 * so the idempotency check, the balance check and the writes are serialized
 * per wallet. UNIQUE(wallet_id, request_id) is a second safety net.
 */
export async function spend(
  walletId: number,
  requestId: string,
  opts: { failAfterUpdate?: boolean } = {},
): Promise<SpendResult> {
  for (let attempt = 1; ; attempt++) {
    const conn = await pool.getConnection();
    try {
      return await spendOnce(conn, walletId, requestId, opts);
    } catch (err: any) {
      if (RETRYABLE.has(err?.code) && attempt < 3) {
        logger.warn('retrying spend after lock error', { walletId, requestId, code: err.code, attempt });
        continue;
      }
      throw err;
    } finally {
      conn.release();
    }
  }
}

async function spendOnce(
  conn: PoolConnection,
  walletId: number,
  requestId: string,
  opts: { failAfterUpdate?: boolean },
): Promise<SpendResult> {
  await conn.beginTransaction();
  try {
    const [wallets] = await conn.query<RowDataPacket[]>(
      'SELECT balance FROM wallets WHERE id = ? FOR UPDATE',  //for error testing remove for update
      [walletId],
    );
    if (wallets.length === 0) throw new HttpError(404, 'wallet_not_found', 'Wallet not found');

    // Locking read: always sees the latest committed row, not an old snapshot.
    const [existing] = await conn.query<RequestRow[]>(
      `SELECT status, transaction_id, balance_after FROM wallet_requests
       WHERE wallet_id = ? AND request_id = ? FOR UPDATE`,
      [walletId, requestId],
    );
    if (existing.length > 0) {
      await conn.commit();
      return toResult(existing[0]);
    }

    const balance = Number(wallets[0].balance);
    if (balance < 1) {
      await conn.query(
        `INSERT INTO wallet_requests (wallet_id, request_id, status) VALUES (?, ?, 'insufficient_credits')`,
        [walletId, requestId],
      );
      await conn.commit();
      return { status: 'insufficient_credits' };
    }

    const transactionId = randomUUID();
    const newBalance = balance - 1;
    await conn.query('UPDATE wallets SET balance = balance - 1 WHERE id = ?', [walletId]);

    if (opts.failAfterUpdate) throw new Error('Injected failure after wallet update');

    await conn.query(
      'INSERT INTO wallet_transactions (id, wallet_id, request_id, amount) VALUES (?, ?, ?, -1)',
      [transactionId, walletId, requestId],
    );
    await conn.query(
      `INSERT INTO wallet_requests (wallet_id, request_id, status, transaction_id, balance_after)
       VALUES (?, ?, 'success', ?, ?)`,
      [walletId, requestId, transactionId, newBalance],
    );
    await conn.commit();
    return { status: 'success', transactionId, balance: newBalance };
  } catch (err) {
    await conn.rollback().catch((e) => logger.error('rollback failed', { error: String(e) }));
    throw err;
  }
}

/**
 * Read wallet + its transactions from ONE consistent snapshot.
 * The snapshot is taken when the transaction starts, so it includes every
 * spend that committed before this GET began, whichever process wrote it.
 */
export async function getWallet(walletId: number) {
  const conn = await pool.getConnection();
  try {
    await conn.query('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY');
    const [wallets] = await conn.query<RowDataPacket[]>(
      'SELECT id, balance FROM wallets WHERE id = ?',
      [walletId],
    );
    if (wallets.length === 0) {
      await conn.commit();
      throw new HttpError(404, 'wallet_not_found', 'Wallet not found');
    }
    const [txs] = await conn.query<RowDataPacket[]>(
      `SELECT id AS transactionId, request_id AS requestId, amount, created_at AS createdAt
       FROM wallet_transactions WHERE wallet_id = ? ORDER BY created_at, id`,
      [walletId],
    );
    await conn.commit();
    return {
      walletId: Number(wallets[0].id),
      balance: Number(wallets[0].balance),
      transactionCount: txs.length,
      transactions: txs,
    };
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
  }
}

export async function checkDb() {
  await pool.query('SELECT 1');
}
