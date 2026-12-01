/**
 * Leadhood: creates a test login (owner of a "Leadhood Demo" workspace) in your LOCAL database,
 * through the app's own sign-up, so you can open the dashboard without the sign-up form.
 *
 * Usage (from backend/, after `npm run db:migrate`):
 *   npx tsc -p tsconfig.json --outDir dist-tmp
 *   DISABLE_BACKGROUND_WORKERS=true node --env-file=.env dist-tmp/src/scripts/leadhood-demo-account.js
 * Options:
 *   --email <address>      default demo@leadhood.local
 *   --password <password>  default: a random one, printed once
 *
 * Refuses to run against anything but a local database.
 */
import { randomBytes } from 'node:crypto';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module.js';
import { AuthService } from '../shared/auth/auth.service.js';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const db = process.env.DATABASE_URL || '';
  if (!/@(localhost|127\.0\.0\.1|postgres|db)(:\d+)?\//.test(db))
    throw new Error('Refusing to create a test login: DATABASE_URL is not a local database.');
  process.env.DISABLE_BACKGROUND_WORKERS = 'true';
  const email = (arg('--email') || 'demo@leadhood.local').trim().toLowerCase();
  const password = arg('--password') || `Lh-${randomBytes(6).toString('hex')}`;
  if (password.length < 8) throw new Error('The password needs at least 8 characters.');

  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  try {
    const auth = app.get(AuthService);
    await auth.register(
      { email, password, name: 'Demo Owner', organizationName: 'Leadhood Demo' } as any,
      { allowMissingPhone: true },
    );
    console.log('\nTest login created (local database only):');
    console.log(`  URL:      ${(process.env.FRONTEND_URL || 'http://localhost:3000').replace(/\/+$/, '')}/login`);
    console.log(`  Email:    ${email}`);
    console.log(`  Password: ${password}`);
    console.log('  Role:     owner of the "Leadhood Demo" workspace\n');
  } catch (err: any) {
    const msg = String(err?.response?.message || err?.message || err);
    if (/already|exists|registered/i.test(msg)) console.log(`\n${email} already has an account. Log in with its password, or pass --email for a new one.\n`);
    else throw err;
  } finally {
    await app.close();
  }
}

main().catch((err) => {
  console.error(err?.message || err);
  process.exit(1);
});
