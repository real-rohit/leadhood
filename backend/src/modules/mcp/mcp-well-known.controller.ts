import { Controller, Get, Req } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { McpOauthService } from './mcp-oauth.service.js';

/**
 * RFC 8414 / RFC 9728 discovery. Clients (Claude.ai, ChatGPT) fetch these at
 * the API origin — not under /api — so they stay excluded from the global prefix.
 */
@Controller('.well-known')
export class McpWellKnownController {
  constructor(private readonly oauth: McpOauthService) {}

  @Get('oauth-protected-resource')
  protectedResource(@Req() req: FastifyRequest) {
    return this.oauth.protectedResourceMetadata(req.hostname);
  }

  @Get('oauth-protected-resource/api/mcp')
  protectedResourcePath(@Req() req: FastifyRequest) {
    return this.oauth.protectedResourceMetadata(req.hostname);
  }

  @Get('oauth-authorization-server')
  authorizationServer(@Req() req: FastifyRequest) {
    return this.oauth.authorizationServerMetadata(req.hostname);
  }

  @Get('oauth-authorization-server/api/mcp')
  authorizationServerPath(@Req() req: FastifyRequest) {
    return this.oauth.authorizationServerMetadata(req.hostname);
  }
}
