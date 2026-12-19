#!/usr/bin/env node
/**
 * Mint a new beta access invite token.
 * 
 * Usage:
 *   pnpm mint-invite [--days=N] [--note="text"]
 * 
 * Defaults: 7-day expiry, no note.
 */

import pg from 'pg';
import { PostgresDatabaseAdapter } from '../packages/identity/src/adapters/postgres.ts';
import { mintInvite } from '../packages/identity/src/invites.ts';

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  
  // Parse --days=N (default: 7)
  let days = 7;
  const daysArg = args.find(a => a.startsWith('--days='));
  if (daysArg) {
    days = parseInt(daysArg.split('=')[1], 10);
    if (isNaN(days) || days <= 0) {
      console.error('Invalid --days value. Must be positive integer.');
      process.exit(1);
    }
  }

  // Parse --note="text"
  let note: string | undefined;
  const noteArg = args.find(a => a.startsWith('--note='));
  if (noteArg) {
    note = noteArg.split('=').slice(1).join('='); // Handle notes with = signs
  }

  const databaseUrl = process.env.DATABASE_URL || 
    'postgres://my_pi:dev_only_not_secret@localhost:5432/my_pi_identity';

  const pool = new pg.Pool({ connectionString: databaseUrl });

  try {
    const adapter = new PostgresDatabaseAdapter(pool);
    
    const expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
    const rawToken = await mintInvite(adapter, expiresAt, note);

    console.log(`\n✓ Invite minted successfully\n`);
    console.log(`Token:     ${rawToken}`);
    console.log(`Expires:   ${expiresAt.toISOString()}`);
    if (note) console.log(`Note:      ${note}`);
    console.log(`\nShare this token securely. It cannot be retrieved later.\n`);
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error('Mint failed:', err);
  process.exit(1);
});