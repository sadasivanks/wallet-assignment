import mysql from 'mysql2/promise';
import { config } from '../config';

// Each API process creates its own pool -> two independent pools on one database.
export const pool = mysql.createPool({
  host: config.db.host,
  port: config.db.port,
  user: config.db.user,
  password: config.db.password,
  database: config.db.database,
  connectionLimit: config.db.poolSize,
  waitForConnections: true,
  queueLimit: 0,
  dateStrings: true,
  ...(config.db.allowPublicKeyRetrieval ? { allowPublicKeyRetrieval: true } : {}),
});
