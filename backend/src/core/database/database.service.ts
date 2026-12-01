import {
  Injectable,
  OnModuleInit,
  OnModuleDestroy,
  Logger,
} from '@nestjs/common';
import { stampActorChannel } from './actor-channel-stamp.js';
import { ConfigService } from '@nestjs/config';
import { drizzle, PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { eq, isNull, and } from 'drizzle-orm';
import * as bcrypt from 'bcrypt';
import { join } from 'path';
import * as fs from 'fs';

function resolveMigrationsFolder(): string {
  const candidates = [
    join(__dirname, 'migrations'),
    join(process.cwd(), 'dist', 'src', 'core', 'database', 'migrations'),
    join(process.cwd(), 'dist', 'core', 'database', 'migrations'),
    join(process.cwd(), 'src', 'core', 'database', 'migrations'),
  ];

  for (const folder of candidates) {
    if (fs.existsSync(join(folder, 'meta', '_journal.json'))) {
      return folder;
    }
  }

  throw new Error(
    `Migrations folder not found. Tried: ${candidates.join(', ')}`,
  );
}

@Injectable()
export class DatabaseService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DatabaseService.name);
  public db: PostgresJsDatabase<typeof schema>;
  private client: postgres.Sql;

  constructor(private configService: ConfigService) {
    const dbUrl = this.configService.get<string>('DATABASE_URL')!;
    const isProd =
      this.configService.get<string>('NODE_ENV') === 'production';
    // Connections aren't the bottleneck — slow scans were. Keep enough
    // concurrency for API + workers, but don't open 100 backends on 4GB RAM.
    const configured = Number(
      this.configService.get<string>('DATABASE_POOL_MAX') || '',
    );
    const poolMax = Number.isFinite(configured) && configured > 0
      ? Math.floor(configured)
      : isProd
        ? 50
        : 5;

    const statementTimeoutMs = this.readTimeoutMs(
      'DATABASE_STATEMENT_TIMEOUT_MS',
      30_000,
      5_000,
      120_000,
    );
    const idleInTxTimeoutMs = this.readTimeoutMs(
      'DATABASE_IDLE_IN_TX_TIMEOUT_MS',
      20_000,
      5_000,
      60_000,
    );
    const lockTimeoutMs = this.readTimeoutMs(
      'DATABASE_LOCK_TIMEOUT_MS',
      8_000,
      1_000,
      30_000,
    );

    this.logger.log(
      `Database pool max=${poolMax} statement_timeout=${statementTimeoutMs}ms idle_in_tx=${idleInTxTimeoutMs}ms lock_timeout=${lockTimeoutMs}ms`,
    );
    this.client = postgres(dbUrl, {
      max: poolMax,
      idle_timeout: 20,
      connect_timeout: 8,
      max_lifetime: 60 * 15,
      connection: {
        application_name: 'ventaiq-api',
        statement_timeout: statementTimeoutMs,
        idle_in_transaction_session_timeout: idleInTxTimeoutMs,
        lock_timeout: lockTimeoutMs,
      },
    });

    this.db = stampActorChannel(drizzle(this.client, { schema }));
  }

  async onModuleInit() {
    try {
      this.logger.log('Starting database migrations...');

      const migrationsFolder = resolveMigrationsFolder();
      this.logger.log(`Resolved migrationsFolder to: ${migrationsFolder}`);

      // Run migrations on a separate, dedicated connection to avoid pool exhaustion
      const dbUrl = this.configService.get<string>('DATABASE_URL')!;
      const migrationClient = postgres(dbUrl, {
        max: 1,
        connection: {
          application_name: 'ventaiq-migrate',
          // Index builds on messages can exceed the API 30s cap.
          statement_timeout: 10 * 60 * 1000,
        },
      });
      const migrationDb = drizzle(migrationClient);
      // 0038 and later add vector columns but no migration creates the extension, so a fresh
      // database stopped at 0038. Prod already has it (no-op there); a missing pgvector only warns.
      await migrationClient
        .unsafe('CREATE EXTENSION IF NOT EXISTS vector')
        .catch((err: unknown) => this.logger.warn(`pgvector extension not created: ${String(err)}`));

      await migrate(migrationDb, { migrationsFolder });
      await migrationClient.end();
      
      this.logger.log('Database migrations completed successfully.');
      await this.ensureOpsForms0087();
      await this.ensureBroadcastColumns();

      await this.seedDefaultSuperAdmin();
    } catch (error) {
      this.logger.error('Database migration failed:', error);
      // In development, we don't want to crash immediately if database is not ready (e.g. docker starting up),
      // but in production it's critical to fail fast.
      if (this.configService.get<string>('NODE_ENV') === 'production') {
        throw error;
      }
    }
  }

  /**
   * LISTEN on a Postgres channel (postgres-js keeps one dedicated connection for it and re-listens
   * after a reconnect). Returns a function that stops listening.
   */
  async listen(channel: string, onMessage: (payload: string) => void): Promise<() => Promise<void>> {
    const sub = await this.client.listen(channel, onMessage);
    return () => sub.unlisten();
  }

  async onModuleDestroy() {
    this.logger.log('Closing database connection pool...');
    await this.client.end();
    this.logger.log('Database connection pool closed.');
  }

  private readTimeoutMs(
    envKey: string,
    fallback: number,
    min: number,
    max: number,
  ): number {
    const raw = Number(this.configService.get<string>(envKey) || '');
    const value = Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : fallback;
    return Math.min(max, Math.max(min, value));
  }

  /**
   * Idempotent 0087 extras. Drizzle journal can report "up to date" while
   * prod is missing linked_submission_ids / fill_sessions / widgets.
   */
  private async ensureOpsForms0087() {
    await this.client.unsafe(`
      ALTER TABLE "ops_form_submissions"
        ADD COLUMN IF NOT EXISTS "linked_submission_ids" jsonb;
      CREATE TABLE IF NOT EXISTS "ops_form_fill_sessions" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
        "organization_id" uuid NOT NULL,
        "form_id" uuid NOT NULL,
        "user_id" uuid,
        "opened_at" timestamp with time zone DEFAULT now() NOT NULL,
        "submitted_at" timestamp with time zone,
        "submission_id" uuid,
        "created_at" timestamp with time zone DEFAULT now() NOT NULL
      );
      CREATE TABLE IF NOT EXISTS "ops_form_dashboard_widgets" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
        "organization_id" uuid NOT NULL,
        "form_id" uuid NOT NULL,
        "widget_key" varchar(64) NOT NULL,
        "enabled" boolean DEFAULT true NOT NULL,
        "updated_at" timestamp with time zone DEFAULT now() NOT NULL
      );
    `);
    const fks = [
      `ALTER TABLE "ops_form_fill_sessions" ADD CONSTRAINT "ops_form_fill_sessions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action`,
      `ALTER TABLE "ops_form_fill_sessions" ADD CONSTRAINT "ops_form_fill_sessions_form_id_ops_forms_id_fk" FOREIGN KEY ("form_id") REFERENCES "public"."ops_forms"("id") ON DELETE no action ON UPDATE no action`,
      `ALTER TABLE "ops_form_fill_sessions" ADD CONSTRAINT "ops_form_fill_sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action`,
      `ALTER TABLE "ops_form_fill_sessions" ADD CONSTRAINT "ops_form_fill_sessions_submission_id_ops_form_submissions_id_fk" FOREIGN KEY ("submission_id") REFERENCES "public"."ops_form_submissions"("id") ON DELETE set null ON UPDATE no action`,
      `ALTER TABLE "ops_form_dashboard_widgets" ADD CONSTRAINT "ops_form_dashboard_widgets_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action`,
      `ALTER TABLE "ops_form_dashboard_widgets" ADD CONSTRAINT "ops_form_dashboard_widgets_form_id_ops_forms_id_fk" FOREIGN KEY ("form_id") REFERENCES "public"."ops_forms"("id") ON DELETE no action ON UPDATE no action`,
    ];
    for (const stmt of fks) {
      try {
        await this.client.unsafe(stmt);
      } catch (e: unknown) {
        const code = (e as { code?: string }).code;
        if (code !== '42710' && code !== '42P16') {
          this.logger.warn(`ensureOpsForms0087 FK skipped: ${(e as Error).message}`);
        }
      }
    }
    await this.client.unsafe(`
      CREATE INDEX IF NOT EXISTS "ops_form_fill_sessions_form_idx" ON "ops_form_fill_sessions" USING btree ("form_id","opened_at");
      CREATE INDEX IF NOT EXISTS "ops_form_fill_sessions_org_idx" ON "ops_form_fill_sessions" USING btree ("organization_id");
      CREATE INDEX IF NOT EXISTS "ops_form_dashboard_widgets_form_idx" ON "ops_form_dashboard_widgets" USING btree ("form_id");
      CREATE UNIQUE INDEX IF NOT EXISTS "ops_form_dashboard_widgets_form_key" ON "ops_form_dashboard_widgets" USING btree ("form_id","widget_key");
    `);
    this.logger.log('Ops forms extras (0087) ensured.');
  }

  /**
   * Idempotent DoubleTick broadcast columns safeguard.
   * Ensures production table broadcasts has all required columns even if
   * Drizzle migrator skipped 0137 due to journal timestamp ordering.
   */
  private async ensureBroadcastColumns() {
    try {
      await this.client.unsafe(`
        ALTER TABLE "broadcasts"
          ADD COLUMN IF NOT EXISTS "broadcast_type" varchar(20) NOT NULL DEFAULT 'evolution',
          ADD COLUMN IF NOT EXISTS "template_name" varchar(255),
          ADD COLUMN IF NOT EXISTS "template_language" varchar(20),
          ADD COLUMN IF NOT EXISTS "template_placeholders" jsonb NOT NULL DEFAULT '[]';
      `);
      this.logger.log('Broadcasts table columns ensured.');
    } catch (e: unknown) {
      this.logger.warn(
        `ensureBroadcastColumns skipped: ${(e as Error).message}`,
      );
    }
  }

  private async seedDefaultSuperAdmin() {
    try {
      // Check if any super admin exists
      const existingSuperAdmins = await this.db
        .select()
        .from(schema.users)
        .where(eq(schema.users.isSuperAdmin, true))
        .limit(1);

      if (existingSuperAdmins.length === 0) {
        this.logger.log(
          'No super admin found. Creating default super admin...',
        );

        // Create default super admin user
        const defaultEmail =
          this.configService.get<string>('ADMIN_EMAIL') || 'admin@system.local';
        const defaultPassword =
          this.configService.get<string>('ADMIN_PASSWORD') || 'admin123';
        const passwordHash = await bcrypt.hash(defaultPassword, 10);

        await this.db.insert(schema.users).values({
          email: defaultEmail,
          name: 'Super Admin',
          passwordHash,
          isSuperAdmin: true,
          status: 'active',
        });

        this.logger.log(`Default super admin created (Email: ${defaultEmail})`);
      }
    } catch (error) {
      this.logger.error('Failed to seed default super admin', error);
    }
  }
}
