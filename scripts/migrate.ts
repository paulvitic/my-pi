#!/usr/bin/env node
/**
 * Minimal migration runner for identity schema.
 * Reads numbered SQL files from migrations/, tracks applied versions in schema_migrations table.
 * 
 * Usage:
 *   pnpm migrate:identity           Apply pending migrations
 *   pnpm migrate:identity --status  Show applied/pending status
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const MIGRATIONS_DIR = join(__dirname, '..', 'migrations');

interface Migration {
  version: number;
  filename: string;
  sql: string;
}

function parseVersion(filename: string): number | null {
  const match = filename.match(/^(\d+)_.*\.sql$/);
  return match ? parseInt(match[1]!, 10) : null;
}

async function ensureSchemaMigrationsTable(pool: pg.Pool): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      filename TEXT NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
}

async function getAppliedVersions(pool: pg.Pool): Promise<Set<number>> {
  const result = await pool.query('SELECT version FROM schema_migrations ORDER BY version');
  return new Set(result.rows.map((r: any) => r.version));
}

async function loadPendingMigrations(applied: Set<number>): Promise<Migration[]> {
  const files = readdirSync(MIGRATIONS_DIR).filter(f => f.endsWith('.sql'));
  const migrations: Migration[] = [];

  for (const file of files) {
    const version = parseVersion(file);
    if (version === null || applied.has(version)) continue;

    const sql = readFileSync(join(MIGRATIONS_DIR, file), 'utf-8');
    migrations.push({ version, filename: file, sql });
  }

  return migrations.sort((a, b) => a.version - b.version);
}

async function applyMigration(pool: pg.Pool, migration: Migration): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(migration.sql);
    await client.query(
      'INSERT INTO schema_migrations (version, filename) VALUES ($1, $2)',
      [migration.version, migration.filename]
    );
    await client.query('COMMIT');
    console.log(`✓ Applied ${migration.filename}`);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function showStatus(pool: pg.Pool): Promise<void> {
  const applied = await getAppliedVersions(pool);
  const allFiles = readdirSync(MIGRATIONS_DIR).filter(f => f.endsWith('.sql'));
  
  console.log('\nMigration status:\n');
  for (const file of allFiles.sort()) {
    const version = parseVersion(file);
    if (version === null) continue;
    
    const status = applied.has(version) ? 'APPLIED' : 'PENDING';
    console.log(`  ${status.padEnd(8)} ${file}`);
  }
  console.log();
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const showOnlyStatus = args.includes('--status');

  const databaseUrl = process.env.DATABASE_URL || 
    'postgres://my_pi:dev_only_not_secret@localhost:5432/my_pi_identity';

  const pool = new pg.Pool({ connectionString: databaseUrl });

  try {
    await ensureSchemaMigrationsTable(pool);

    if (showOnlyStatus) {
      await showStatus(pool);
      return;
    }

    const applied = await getAppliedVersions(pool);
    const pending = await loadPendingMigrations(applied);

    if (pending.length === 0) {
      console.log('No pending migrations.');
      return;
    }

    console.log(`Applying ${pending.length} migration(s)...\n`);
    for (const migration of pending) {
      await applyMigration(pool, migration);
    }

    console.log(`\n✓ All migrations applied successfully.`);
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});