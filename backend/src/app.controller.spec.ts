import { Controller, Get, Post } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { API_PREFIX_OPTIONS } from './api-prefix';
import { AppController } from './app.controller';
import { AppService } from './app.service';

@Controller('feature')
class FeatureController {
  @Get() read() { return { feature: true }; }
  @Post() write() { return { feature: true }; }
}

describe('public API liveness routes', () => {
  let app: NestFastifyApplication;
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [AppController, FeatureController], providers: [AppService],
    }).compile();
    app = module.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app.setGlobalPrefix('api', API_PREFIX_OPTIONS);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });
  afterAll(async () => { await app?.close(); });

  it.each(['/', '/health', '/api', '/api/health'])('serves the same public status at %s without credentials', async url => {
    const response = await app.inject({ method: 'GET', url });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ok', service: 'ventaiq-api' });
    expect(response.headers['cache-control']).toBe('no-store');
  });
  it('supports HEAD for load balancer probes', async () => {
    const response = await app.inject({ method: 'HEAD', url: '/health' });
    expect(response.statusCode).toBe(200);
    expect(response.body).toBe('');
  });
  it('keeps feature routes under /api and unknown routes at 404', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/feature' })).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: '/api/feature' })).statusCode).toBe(201);
    for (const url of ['/feature', '/api/unknown', '/unknown']) {
      expect((await app.inject({ method: 'GET', url })).statusCode).toBe(404);
    }
    expect((await app.inject({ method: 'POST', url: '/health' })).statusCode).toBe(404);
  });
});
