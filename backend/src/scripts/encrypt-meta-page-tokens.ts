/**
 * One-off: encrypt the Page tokens saved before encryption at rest
 * (messenger_instances.page_access_token, instagram_instances.page_access_token).
 *
 * The app already reads both shapes (encrypted marker → decrypt, else plain) and encrypts every
 * new save, so this only converts the old rows. Safe to run again: encrypted rows are skipped.
 *
 *   Dry run (default, changes nothing):  node dist/src/scripts/encrypt-meta-page-tokens.js
 *   Encrypt:                             node dist/src/scripts/encrypt-meta-page-tokens.js --apply
 *   Undo (back to plain):                node dist/src/scripts/encrypt-meta-page-tokens.js --decrypt --apply
 *
 * Needs DATABASE_URL and the SAME key the app runs with (SOCIAL_TOKEN_ENCRYPTION_KEY, else
 * JWT_SECRET). Prints counts only — never a token.
 */
import dotenv from 'dotenv';
import postgres from 'postgres';
import {
  decryptToken,
  encryptToken,
  storedTokenState,
} from '../modules/social/accounts/social-crypto.util.js';

dotenv.config();

const TABLES = ['messenger_instances', 'instagram_instances'] as const;

async function run() {
  const apply = process.argv.includes('--apply');
  const decrypt = process.argv.includes('--decrypt');
  const dbUrl = process.env.DATABASE_URL;
  if (!dbUrl) throw new Error('DATABASE_URL is not set');
  if (!process.env.SOCIAL_TOKEN_ENCRYPTION_KEY && !process.env.JWT_SECRET) {
    throw new Error(
      'Set SOCIAL_TOKEN_ENCRYPTION_KEY (or JWT_SECRET) to the value the app runs with; refusing to use the dev key',
    );
  }
  console.log(
    `${decrypt ? 'Decrypt' : 'Encrypt'} Page tokens: ${apply ? 'APPLY' : 'dry run (add --apply to change rows)'}`,
  );
  console.log(
    `Key source: ${process.env.SOCIAL_TOKEN_ENCRYPTION_KEY ? 'SOCIAL_TOKEN_ENCRYPTION_KEY' : 'JWT_SECRET (changing it later makes these tokens unreadable)'}`,
  );

  const sql = postgres(dbUrl, { max: 1 });
  try {
    for (const table of TABLES) {
      const rows = (await sql`
        select id, page_access_token as token from ${sql(table)}
        where page_access_token is not null and page_access_token <> ''`) as unknown as Array<{
        id: string;
        token: string;
      }>;
      const count = { rows: rows.length, plain: 0, encrypted: 0, unreadable: 0, changed: 0, skipped: 0 };
      for (const row of rows) {
        const state = storedTokenState(row.token);
        if (state === 'plain') count.plain++;
        else if (state === 'encrypted') count.encrypted++;
        else if (state === 'unreadable') count.unreadable++;

        const from = decrypt ? 'encrypted' : 'plain';
        if (state !== from) continue;
        const next = decrypt ? decryptToken(row.token) : encryptToken(row.token);
        // Never write a value that does not read back as the same token.
        const roundTrip = decrypt ? next : decryptToken(next);
        const original = decrypt ? decryptToken(row.token) : row.token;
        if (!next || roundTrip !== original) {
          count.skipped++;
          continue;
        }
        if (!apply) continue;
        // Only when the row still holds what was read (the app may have saved a new token meanwhile).
        const done = await sql`
          update ${sql(table)} set page_access_token = ${next}
          where id = ${row.id} and page_access_token = ${row.token}`;
        if (done.count === 1) count.changed++;
        else count.skipped++;
      }
      console.log(
        `${table}: ${count.rows} with a token | plain ${count.plain} | encrypted ${count.encrypted} | unreadable with this key ${count.unreadable} | ${apply ? 'changed' : 'would change'} ${apply ? count.changed : decrypt ? count.encrypted - count.skipped : count.plain - count.skipped} | skipped ${count.skipped}`,
      );
    }
  } finally {
    await sql.end();
  }
}

run().catch((err) => {
  console.error(err instanceof Error ? err.message : 'Failed');
  process.exit(1);
});
