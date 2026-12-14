import { createApp } from './app';
import { config } from './config';
import { pool } from './database/pool';
import { logger } from './logger';

const server = createApp().listen(config.port, () => {
  logger.info('API started', { port: config.port, poolSize: config.db.poolSize, db: `${config.db.host}:${config.db.port}` });
});

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info('shutting down', { signal });
  const force = setTimeout(() => process.exit(1), 10_000);
  server.close(async () => {
    await pool.end().catch(() => {});
    clearTimeout(force);
    logger.info('shutdown complete');
    process.exit(0);
  });
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
