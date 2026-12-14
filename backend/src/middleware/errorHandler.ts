import type { NextFunction, Request, Response } from 'express';
import { HttpError } from '../errors';
import { logger } from '../logger';

export function notFound(_req: Request, res: Response) {
  res.status(404).json({ error: 'not_found', message: 'Route not found' });
}

export function errorHandler(err: any, req: Request, res: Response, _next: NextFunction) {
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.code, message: err.message });
    return;
  }
  if (err?.type === 'entity.parse.failed') {
    res.status(400).json({ error: 'invalid_json', message: 'Request body must be valid JSON' });
    return;
  }
  logger.error('unhandled error', { path: req.originalUrl, error: err?.message, code: err?.code });
  res.status(500).json({ error: 'internal_error', message: 'Internal server error' });
}
