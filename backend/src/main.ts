import 'dotenv/config';
import { AppDomainService } from './modules/app-domains/app-domain.service.js';
import { corsAllows } from './modules/app-domains/app-domain.util.js';
import { NestFactory } from '@nestjs/core';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { AppModule } from './app.module';
import { StrictValidationPipe } from './shared/pipes/strict-validation.pipe.js';
import { API_PREFIX_OPTIONS } from './api-prefix';
import { AppLogger } from './core/logger/logger.service';
import { HttpExceptionFilter } from './core/filters/http-exception.filter';

// Workers sometimes hit misconfigured S3 and throw after listen(); don't kill the API.
process.on('unhandledRejection', (reason: unknown) => {
  const msg =
    reason instanceof Error
      ? reason.message
      : typeof reason === 'string'
        ? reason
        : JSON.stringify(reason);
  if (
    msg.includes('@aws-sdk') ||
    msg.includes('XML parse') ||
    msg.includes('Deserialization error')
  ) {
    console.error('[unhandledRejection] non-fatal storage error:', msg);
    return;
  }
  console.error('[unhandledRejection]', reason);
});

async function bootstrap() {
  const appLogger = new AppLogger();

  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule,
    // Base64 media uploads can be ~33% larger than raw files (25 MB → ~34 MB).
    // Allow ~100 MB raw uploads encoded as base64 (~133 MB payload).
    new FastifyAdapter({
      bodyLimit: 140 * 1024 * 1024,
      trustProxy: true,
      // Default Fastify maxParamLength is 100; signed sent-photo URL tokens are ~335 chars.
      maxParamLength: 2048,
    }),
    // rawBody: Meta WhatsApp webhooks are signed over the exact request bytes.
    { logger: appLogger, rawBody: true },
  );

  app.setGlobalPrefix('api', API_PREFIX_OPTIONS);

  // Enable global validation pipe with automatic transformation and clean error mapping
  // Unset DTO fields are dropped, so partial updates never wipe saved values.
  app.useGlobalPipes(
    new StrictValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
    }),
  );

  // In-app update: the MCP upload link takes the APK as a raw body.
  app
    .getHttpAdapter()
    .getInstance()
    .addContentTypeParser(
      'application/vnd.android.package-archive',
      { parseAs: 'buffer', bodyLimit: 140 * 1024 * 1024 },
      (_req: unknown, body: Buffer, done: (err: Error | null, body?: Buffer) => void) =>
        done(null, body),
    );

  // Fastify rejects Content-Type: application/json with no body (400 "Body cannot be
  // empty…"), which bodyless DELETE/POST calls from the phone app send. Treat it as {}.
  const fastify = app.getHttpAdapter().getInstance();
  fastify.addHook('onRequest', (req, _reply, done) => {
    const type = req.headers['content-type'];
    const length = req.headers['content-length'];
    if (
      req.method !== 'GET' &&
      req.method !== 'HEAD' &&
      type &&
      /^application\/json\b/i.test(type) &&
      !req.headers['transfer-encoding'] &&
      (length === undefined || length === '0')
    ) {
      delete req.headers['content-type'];
      (req as { emptyJsonBody?: boolean }).emptyJsonBody = true;
    }
    done();
  });
  fastify.addHook('preValidation', (req, _reply, done) => {
    if ((req as { emptyJsonBody?: boolean }).emptyJsonBody && req.body === undefined) {
      req.body = {};
    }
    done();
  });

  // Product photo/video uploads send the file bytes as the body (no base64).
  app
    .getHttpAdapter()
    .getInstance()
    .addContentTypeParser(
      'application/octet-stream',
      { parseAs: 'buffer', bodyLimit: 140 * 1024 * 1024 },
      (_req: unknown, body: Buffer, done: (err: Error | null, body?: Buffer) => void) =>
        done(null, body),
    );

  // Global exception filter
  app.useGlobalFilters(new HttpExceptionFilter());

  // Nest FastifyAdapter already registers application/x-www-form-urlencoded
  // (needed for Claude/ChatGPT OAuth token POSTs). Do not add @fastify/formbody.

  // CORS: with CORS_STRICT=true only the app's own origins, CORS_ORIGINS, hosts under
  // SITES_ROOT_DOMAIN and the businesses' verified app domains (app.company.com) may call the
  // API from a browser. Off by default (every origin, as before) until prod is switched over.
  const appDomains = app.get(AppDomainService, { strict: false });
  const corsFixed = [
    process.env.FRONTEND_URL,
    process.env.API_URL,
    ...(process.env.CORS_ORIGINS || '').split(','),
  ]
    .map((o) => (o || '').trim())
    .filter(Boolean);
  const corsRoots = [
    process.env.SITES_ROOT_DOMAIN,
    ...(process.env.NEXT_PUBLIC_API_DOMAINS || '').split(','),
  ]
    .map((d) => (d || '').trim().toLowerCase())
    .filter(Boolean);
  app.enableCors({
    origin: async (origin: string | undefined) =>
      corsAllows(origin, {
        strict: process.env.CORS_STRICT === 'true',
        fixed: corsFixed,
        roots: corsRoots,
        isAppDomain: async (host) =>
          Boolean(await appDomains?.orgIdForHost(host)),
      }).catch(() => false),
    credentials: true,
    methods: ['GET', 'HEAD', 'PUT', 'PATCH', 'POST', 'DELETE', 'OPTIONS'],
    exposedHeaders: ['Mcp-Session-Id', 'WWW-Authenticate'],
  });

  const port = process.env.PORT || 4000;
  await app.listen(port, '0.0.0.0');
  appLogger.log(
    `Application is running on: http://localhost:${port}/api`,
    'Bootstrap',
  );
}
bootstrap().catch((err) => {
  console.error('Application failed to start:', err);
  process.exit(1);
});
