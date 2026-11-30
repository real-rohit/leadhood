/**
 * Boot smoke test helper (Meta 360 C8). Builds the real AppModule dependency graph the way
 * `NestFactory.create` does, without starting anything: `compile()` loads every module file,
 * resolves every import and creates every provider, but no `onModuleInit` runs, so no queue
 * worker, cron, migration or socket is started and no job is processed.
 *
 * It exists because a circular file import once passed `tsc` and the whole jest suite and still
 * broke every backend boot on prod ("Nest cannot create the module instance ... undefined").
 *
 * Always runs with DISABLE_BACKGROUND_WORKERS=true, so the queue processors (added to their
 * modules only when workers are on) are not part of the checked graph.
 */

/** The spec needs the same variables the server needs to start (CI loads backend/.env.example). */
export function bootEnvReady(): boolean {
  const db = process.env.DATABASE_URL || '';
  // Local or CI database only: this test never opens a connection to a real server.
  const local = /@(localhost|127\.0\.0\.1|postgres)(:\d+)?\//.test(db);
  return Boolean(local && process.env.REDIS_URL && process.env.JWT_SECRET);
}

export async function compileAppModule(
  /** Extra checks on the compiled graph (runs before it is closed; one compile serves them all). */
  probe?: (ref: { get: (token: any, opts?: { strict?: boolean }) => any }) => void | Promise<void>,
): Promise<{ providers: number; modules: number }> {
  // Module files read these while they are imported, so they are set before AppModule loads.
  process.env.DISABLE_BACKGROUND_WORKERS = 'true';
  process.env.WHATSAPP_SEND_DISABLED = 'true';

  // require, not import: the files must load after the variables above are set.
  /* eslint-disable @typescript-eslint/no-require-imports */
  const { Test } = require('@nestjs/testing') as typeof import('@nestjs/testing');
  const { ModulesContainer } = require('@nestjs/core') as typeof import('@nestjs/core');
  const { AppModule } = require('../app.module.js') as typeof import('../app.module.js');
  /* eslint-enable @typescript-eslint/no-require-imports */

  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  try {
    const container = moduleRef.get(ModulesContainer, { strict: false });
    let providers = 0;
    for (const m of container.values()) providers += m.providers.size;
    if (probe) await probe(moduleRef);
    return { providers, modules: container.size };
  } finally {
    // Closes the Postgres / Redis clients the constructors opened; a client that never connected
    // may refuse to quit, which is not what this test is about.
    await moduleRef.close().catch(() => undefined);
  }
}
