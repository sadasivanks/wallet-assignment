import dotenv from 'dotenv';
dotenv.config({ quiet: true });

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

export const config = {
  port: Number(arg('port') ?? process.env.PORT ?? 3001),
  instanceName: arg('name') ?? process.env.INSTANCE_NAME ?? 'api',
  db: {
    host: process.env.DB_HOST ?? 'localhost',
    port: Number(process.env.DB_PORT ?? 3306),
    user: process.env.DB_USER ?? 'root',
    password: process.env.DB_PASSWORD ?? '',
    database: process.env.DB_NAME ?? 'wallet_db',
    poolSize: Number(process.env.DB_POOL_SIZE ?? 10),
    // Local/dev only: lets a password user log in over plain TCP with caching_sha2_password.
    allowPublicKeyRetrieval: process.env.DB_ALLOW_PUBLIC_KEY_RETRIEVAL === 'true',
  },
  failureInjection: process.env.FAILURE_INJECTION === 'true',
};
