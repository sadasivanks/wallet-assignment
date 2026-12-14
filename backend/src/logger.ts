import { config } from './config';

type Level = 'info' | 'warn' | 'error';

function log(level: Level, msg: string, extra: Record<string, unknown> = {}) {
  const line = JSON.stringify({
    time: new Date().toISOString(),
    level,
    instance: config.instanceName,
    msg,
    ...extra,
  });
  (level === 'error' ? console.error : console.log)(line);
}

export const logger = {
  info: (m: string, e?: Record<string, unknown>) => log('info', m, e),
  warn: (m: string, e?: Record<string, unknown>) => log('warn', m, e),
  error: (m: string, e?: Record<string, unknown>) => log('error', m, e),
};
