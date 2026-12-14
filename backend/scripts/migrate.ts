/**
 * npm run db:setup
 * Creates the database (if missing), applies database/migrations/*.sql in order,
 * then seeds 10 wallets only if the wallets table is empty. Safe to run twice.
 */
import fs from 'fs';
import path from 'path';
import mysql from 'mysql2/promise';
import { config } from '../src/config';

const root = path.resolve(__dirname, '..', '..', 'database');

async function main() {
  const conn = await mysql.createConnection({
    host: config.db.host,
    port: config.db.port,
    user: config.db.user,
    password: config.db.password,
    multipleStatements: true,
    ...(config.db.allowPublicKeyRetrieval ? { allowPublicKeyRetrieval: true } : {}),
  });
  const [[v]] = await conn.query<any[]>('SELECT VERSION() AS v');
  console.log(`Connected to MySQL ${v.v} at ${config.db.host}:${config.db.port}`);

  await conn.query(`CREATE DATABASE IF NOT EXISTS \`${config.db.database}\` CHARACTER SET utf8mb4`);
  await conn.query(`USE \`${config.db.database}\``);

  for (const dir of ['migrations', 'seeds']) {
    const files = fs.readdirSync(path.join(root, dir)).filter((f) => f.endsWith('.sql')).sort();
    for (const f of files) {
      if (dir === 'seeds') {
        const [[c]] = await conn.query<any[]>('SELECT COUNT(*) AS n FROM wallets');
        if (c.n > 0) { console.log(`skip seed ${f} (wallets already has ${c.n} rows)`); continue; }
      }
      await conn.query(fs.readFileSync(path.join(root, dir, f), 'utf8'));
      console.log(`applied ${dir}/${f}`);
    }
  }
  const [rows] = await conn.query<any[]>('SELECT COUNT(*) AS wallets, SUM(balance) AS total FROM wallets');
  console.log('wallets:', rows[0]);
  await conn.end();
}

main().catch((e) => {
  console.error('db:setup failed:', e.message);
  process.exit(1);
});
