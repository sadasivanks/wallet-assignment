import express from 'express';
import { router } from './routes/walletRoutes';
import { requestLogger } from './middleware/requestLogger';
import { errorHandler, notFound } from './middleware/errorHandler';

export function createApp() {
  const app = express();
  app.use(express.json({ limit: '10kb' }));
  // Allow the Vite frontend (different port) to call the API.
  app.use((req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-drop-response-after-commit, x-fail-after-update');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    if (req.method === 'OPTIONS') { res.sendStatus(204); return; }
    next();
  });
  app.use(requestLogger);
  app.use(router);
  app.use(notFound);
  app.use(errorHandler);
  return app;
}
