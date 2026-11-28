#!/usr/bin/env node
/**
 * Applies db/schema.sql to the database in DATABASE_URL.
 * Safe to re-run: every statement is CREATE ... IF NOT EXISTS or ON CONFLICT DO NOTHING.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const here = dirname(fileURLToPath(import.meta.url));
const url = process.env.DATABASE_URL;

if (!url) {
  console.error('DATABASE_URL is not set. Copy .env.example to .env.local and fill it in.');
  process.exit(1);
}

const sql = readFileSync(join(here, '..', 'db', 'schema.sql'), 'utf8');
const client = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });

await client.connect();
try {
  await client.query(sql);
  const { rows } = await client.query(
    `SELECT table_name FROM information_schema.tables
      WHERE table_schema = 'public' ORDER BY table_name`
  );
  console.log('Schema applied. Tables:');
  for (const r of rows) console.log('  -', r.table_name);
} finally {
  await client.end();
}
