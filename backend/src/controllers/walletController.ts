import type { Request, Response } from 'express';
import { config } from '../config';
import { HttpError } from '../errors';
import * as walletService from '../services/walletService';
import { logger } from '../logger';

function parseWalletId(raw: string): number {
  if (!/^[1-9]\d{0,17}$/.test(raw)) throw new HttpError(400, 'invalid_wallet_id', 'Wallet id must be a positive integer');
  return Number(raw);
}

function parseRequestId(body: unknown): string {
  const id = (body as { requestId?: unknown } | undefined)?.requestId;
  if (typeof id !== 'string' || id.trim() === '' || id.length > 128) {
    throw new HttpError(400, 'invalid_request_id', 'requestId must be a non-empty string of at most 128 characters');
  }
  return id;
}

export async function spend(req: Request, res: Response) {
  const walletId = parseWalletId(String(req.params.id));
  const requestId = parseRequestId(req.body);
  const inject = config.failureInjection;
  const failAfterUpdate = inject && req.get('x-fail-after-update') === 'true';
  const result = await walletService.spend(walletId, requestId, { failAfterUpdate });

  // Failure injection: the spend is COMMITTED, then the connection is cut
  // so the client never sees the response (simulates a lost HTTP response).
  if (inject && req.get('x-drop-response-after-commit') === 'true') {
    logger.warn('dropping response after commit (injected)', { walletId, requestId, result });
    req.socket.destroy();
    return;
  }
  // 200 for both outcomes: insufficient credits is a stored business result, not an error.
  res.status(200).json(result);
}

export async function getWallet(req: Request, res: Response) {
  const walletId = parseWalletId(String(req.params.id));
  res.json(await walletService.getWallet(walletId));
}

export async function health(_req: Request, res: Response) {
  try {
    await walletService.checkDb();
    res.json({
      status: 'ok',
      instance: config.instanceName,
      port: config.port,
      pid: process.pid,
      poolSize: config.db.poolSize,
      failureInjection: config.failureInjection,
    });
  } catch {
    res.status(503).json({ status: 'db_unavailable', instance: config.instanceName });
  }
}
