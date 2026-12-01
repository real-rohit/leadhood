import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  NotFoundException,
  Post,
  Query,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { createReadStream } from 'node:fs';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import { McpAuthService } from './mcp-auth.service.js';
import { McpOauthService } from './mcp-oauth.service.js';
import { McpProtocolService } from './mcp-protocol.service.js';
import { verifyMcpMediaToken } from './mcp-media-token.util.js';
import { McpBuyLeadExecutor } from './mcp-buylead.executor.js';
import { CaptureAgentChatService } from '../vendors/capture-agent-chat.service.js';
import { CAPTURE_CLIENT_TYPE } from './mcp.constants.js';

/** The Mcp-Session-Id request header as text ('' when missing). */
function sessionIdOf(headers: Record<string, unknown>): string {
  const v = headers['mcp-session-id'] ?? headers['Mcp-Session-Id'];
  const one = Array.isArray(v) ? v[0] : v;
  return typeof one === 'string' || typeof one === 'number' ? String(one) : '';
}

@Controller('mcp')
export class McpController {
  constructor(
    private readonly auth: McpAuthService,
    private readonly protocol: McpProtocolService,
    private readonly oauth: McpOauthService,
    private readonly storage: StorageService,
    private readonly buyleads: McpBuyLeadExecutor,
    private readonly agentChat: CaptureAgentChatService,
  ) {}

  /**
   * Leadhood Capture: a person pressed Buy in the extension's confirm window. Returns a
   * single-use approval token for reserve_buylead_purchase. Extension sign-in only (not an MCP tool).
   */
  @Post('capture/buylead-approval')
  @HttpCode(200)
  async captureBuyApproval(
    @Req() req: FastifyRequest,
    @Res() reply: FastifyReply,
    @Body() body: any,
    @Headers() headers: Record<string, unknown>,
  ) {
    const actor = await this.auth.authenticate(headers);
    if (!actor) {
      this.unauthorized(req, reply);
      return;
    }
    try {
      const out = await this.buyleads.issueApproval(actor, body?.key);
      reply.code(200).send(out);
    } catch (err: any) {
      const status =
        typeof err?.getStatus === 'function' ? err.getStatus() : 500;
      reply.code(status).send({ error: { message: err?.message || 'Failed' } });
    }
  }

  /**
   * Leadhood Capture agent panel: one chat message. Answers with a reply, a form card, a confirm card
   * or one action from the catalogue (capture-agent-actions.ts); the extension runs the action through
   * its own handlers and MCP tools. Extension sign-in only (not an MCP tool: an outside AI is the chat).
   */
  @Post('capture/agent/chat')
  @HttpCode(200)
  async captureAgentChat(
    @Req() req: FastifyRequest,
    @Res() reply: FastifyReply,
    @Body() body: any,
    @Headers() headers: Record<string, unknown>,
  ) {
    const actor = await this.auth.authenticate(headers);
    if (!actor) {
      this.unauthorized(req, reply);
      return;
    }
    if (actor.clientType !== CAPTURE_CLIENT_TYPE) {
      reply.code(403).send({
        error: {
          message: 'Only the Leadhood Capture extension can use this chat.',
        },
      });
      return;
    }
    try {
      const out = await this.agentChat.chat(
        {
          organizationId: actor.organizationId,
          userId: actor.userId,
          role: actor.role,
        },
        body,
      );
      reply.code(200).send(out);
    } catch (err: any) {
      const status =
        typeof err?.getStatus === 'function' ? err.getStatus() : 500;
      // Limits (429) carry a plain message; anything else never shows its error text.
      reply.code(status).send({
        error: {
          message:
            status === 429
              ? err.message
              : 'The chat could not answer. The buttons still work.',
        },
      });
    }
  }

  /**
   * Signed media download for MCP clients (Claude etc.) — no JWT.
   * Token is HMAC-bound to org + storage key and expires.
   */
  @Get('media')
  async media(
    @Query('token') token: string | undefined,
    @Res() reply: FastifyReply,
  ) {
    const payload = verifyMcpMediaToken(String(token || ''));
    if (!payload) {
      throw new UnauthorizedException('Invalid or expired media token');
    }

    const allowedPrefixes = [
      `inbound/${payload.orgId}/`,
      `outbound/${payload.orgId}/`,
      `action-card/${payload.orgId}/`,
      `products/${payload.orgId}/`,
      `ops/${payload.orgId}/`,
    ];
    if (!allowedPrefixes.some((prefix) => payload.key.startsWith(prefix))) {
      throw new UnauthorizedException('Access denied for this media object');
    }

    const file = await this.storage.readObject(payload.key);
    if (!file) {
      throw new NotFoundException('Media not found');
    }

    reply.header('Content-Type', file.mimeType || 'audio/mpeg');
    reply.header('Cache-Control', 'private, max-age=300');
    reply.header(
      'Content-Disposition',
      `attachment; filename="${payload.key.split('/').pop() || 'recording'}"`,
    );

    if (file.path) {
      return reply.send(createReadStream(file.path));
    }
    return reply.send(file.buffer);
  }

  @Get('.well-known/oauth-protected-resource')
  protectedResource(@Req() req: FastifyRequest) {
    return this.oauth.protectedResourceMetadata(req.hostname);
  }

  @Get('.well-known/oauth-authorization-server')
  authorizationServer(@Req() req: FastifyRequest) {
    return this.oauth.authorizationServerMetadata(req.hostname);
  }

  @Post('oauth/register')
  @HttpCode(201)
  register(@Body() body: any) {
    return this.oauth.registerDynamicClient(body || {});
  }

  @Post('oauth/token')
  @HttpCode(200)
  async token(@Req() req: FastifyRequest, @Body() body: any) {
    const parsed = this.parseTokenBody(req, body);
    return this.oauth.exchangeToken(parsed);
  }

  @Get()
  async sse(
    @Req() req: FastifyRequest,
    @Res() reply: FastifyReply,
    @Headers() headers: Record<string, unknown>,
  ) {
    const actor = await this.auth.authenticate(headers);
    if (!actor) {
      this.unauthorized(req, reply);
      return;
    }
    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'Mcp-Session-Id': sessionIdOf(headers),
    });
    reply.raw.write(': connected\n\n');
    const timer = setInterval(() => {
      try {
        reply.raw.write(': ping\n\n');
      } catch {
        clearInterval(timer);
      }
    }, 15000);
    req.raw.on('close', () => clearInterval(timer));
  }

  @Delete()
  @HttpCode(204)
  endSession() {
    return;
  }

  @Post()
  async rpc(
    @Req() req: FastifyRequest,
    @Res() reply: FastifyReply,
    @Body() body: any,
    @Headers() headers: Record<string, unknown>,
  ) {
    const actor = await this.auth.authenticate(headers);
    if (!actor) {
      this.unauthorized(req, reply);
      return;
    }
    const sessionHeader = sessionIdOf(headers);
    const { sessionId, payload } = await this.protocol.handle(
      body,
      actor,
      sessionHeader || undefined,
    );
    if (payload == null) {
      reply.code(202).send();
      return;
    }
    // Streamable HTTP MCP clients (Claude) expect 200 for JSON-RPC results.
    // Nest/Fastify defaults POST → 201, which Claude surfaces as tool failure
    // even when mcp_audit_logs.success=true.
    reply
      .code(200)
      .header('Mcp-Session-Id', sessionId)
      .header('Mcp-Protocol-Version', '2025-03-26')
      .header('Content-Type', 'application/json')
      .send(payload);
  }

  private unauthorized(req: FastifyRequest, reply: FastifyReply) {
    const meta = this.oauth.publicUrls(req.hostname).resourceMetadataUrl;
    reply
      .code(401)
      .header(
        'WWW-Authenticate',
        `Bearer realm="mcp", resource_metadata="${meta}"`,
      )
      .send({
        error: {
          code: 'unauthorized',
          message: 'Invalid or missing MCP token',
        },
      });
  }

  private parseTokenBody(
    req: FastifyRequest,
    body: any,
  ): Record<string, string> {
    if (body && typeof body === 'object' && !Buffer.isBuffer(body)) {
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(body)) {
        // Strings as they are; numbers / booleans / objects as JSON text (5 → "5").
        if (v != null) out[k] = typeof v === 'string' ? v : JSON.stringify(v);
      }
      if (Object.keys(out).length) return out;
    }
    const raw = typeof body === 'string' ? body : '';
    const params = new URLSearchParams(raw);
    const out: Record<string, string> = {};
    params.forEach((v, k) => {
      out[k] = v;
    });
    const auth = String(req.headers.authorization || '');
    if (auth.startsWith('Basic ')) {
      const decoded = Buffer.from(auth.slice(6), 'base64').toString('utf8');
      const idx = decoded.indexOf(':');
      if (idx >= 0) {
        out.client_id = out.client_id || decoded.slice(0, idx);
        out.client_secret = out.client_secret || decoded.slice(idx + 1);
      }
    }
    return out;
  }
}
