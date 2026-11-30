import {
  WebSocketGateway,
  WebSocketServer,
  OnGatewayInit,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  MessageBody,
  ConnectedSocket,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { Logger, Optional } from '@nestjs/common';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import { eq, inArray, and, isNull } from 'drizzle-orm';
import { users } from '../../core/database/schema/users.js';
import { leads } from '../../core/database/schema/leads.js';
import { organizationMemberships } from '../../core/database/schema/organization_memberships.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  SYSTEM_FLOW_EVENT,
  SYSTEM_FLOW_ROOM,
  SystemFlowService,
} from './system-flow.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import {
  REALTIME_RELAY_CHANNEL,
  videoWorkerMode,
} from '../../common/video-worker.js';
import { CONVERSATION_FOCUS_MESSAGE } from '../../modules/assistant/assistant-events.js';
import { OPEN_TTL_SEC, openKey } from '../../modules/assistant/assistant-open.service.js';
import {
  RECORD_CHANGED_EVENT,
  RECORD_CHANGED_SOCKET_EVENT,
  toWire,
  type RecordChange,
} from './record-change.js';

export interface WsUser {
  id: string;
  email: string;
  name: string;
  role: string;
  organizationId: string;
}

export interface ActionCardWsSession {
  leadId: string;
  agentId: string;
  conversationId: string;
  organizationId: string;
}

export interface CustomSocket extends Socket {
  data: {
    user?: WsUser;
    actionCard?: ActionCardWsSession;
    /** The chat this socket last reported on screen (`conversation:focus`). */
    focusConversationId?: string | null;
  };
}

/** One person's events within one org (a person may belong to several). */
function userRoom(organizationId: string, userId: string): string {
  return `user_${organizationId}_${userId}`;
}

/** Rooms a record change goes to: never another org, an agent only for their own records. */
export function recordChangeRooms(change: RecordChange): string[] {
  const org = change.organizationId;
  if (!org) return [];
  if (change.audience?.org) return [`org_${org}`];
  const rooms = new Set<string>();
  if (change.audience?.staff) rooms.add(`org_${org}_staff`);
  for (const id of change.audience?.userIds ?? []) if (id) rooms.add(userRoom(org, id));
  return [...rooms];
}

@WebSocketGateway({
  cors: {
    origin: '*',
    credentials: true,
  },
  namespace: '/',
})
export class RealtimeGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect
{
  private readonly logger = new Logger(RealtimeGateway.name);

  @WebSocketServer()
  server!: Server;

  constructor(
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly databaseService: DatabaseService,
    private readonly systemFlow: SystemFlowService,
    @Optional() private readonly redis?: RedisService,
    @Optional() private readonly events?: EventEmitter2,
  ) {}

  afterInit(server: Server) {
    this.logger.log('Socket.IO Gateway initialized.');
    this.listenToWorkerRelay(server);

    // Authenticate every socket connection in the handshake phase
    server.use((socket: Socket, next) => {
      this.authenticateSocket(socket as CustomSocket)
        .then(() => next())
        .catch((err: unknown) => {
          const errMsg = err instanceof Error ? err.message : String(err);
          this.logger.warn(`Unauthorized WS connection attempt: ${errMsg}`);
          next(new Error('Authentication failed: Invalid token'));
        });
    });
  }

  private async authenticateSocket(socket: CustomSocket): Promise<void> {
    const token = this.extractToken(socket);
    if (!token) {
      const auth = socket.handshake.auth as Record<string, unknown>;
      const leadId =
        typeof auth?.actionCardLeadId === 'string'
          ? auth.actionCardLeadId
          : null;
      const agentId =
        typeof auth?.actionCardAgentId === 'string'
          ? auth.actionCardAgentId
          : null;
      if (leadId && agentId) {
        await this.authenticateActionCardSocket(socket, leadId, agentId);
        return;
      }
      throw new Error('Token missing');
    }

    const payload = await this.jwtService.verifyAsync<{
      sub: string;
      email: string;
      role: string;
      organizationId: string;
      isSuperAdmin?: boolean;
    }>(token, {
      secret: this.configService.get<string>('JWT_SECRET'),
    });

    // Prefer live membership role over JWT — role changes in Team Management
    // would otherwise leave sockets stuck on the old role until reconnect+relogin.
    let name = 'Agent';
    let role = payload.role;
    let organizationId = payload.organizationId;
    try {
      const [userRecord] = await this.databaseService.db
        .select({ name: users.name })
        .from(users)
        .where(eq(users.id, payload.sub))
        .limit(1);
      if (userRecord) {
        name = userRecord.name;
      }

      if (payload.organizationId) {
        const [membership] = await this.databaseService.db
          .select({ role: organizationMemberships.role })
          .from(organizationMemberships)
          .where(
            and(
              eq(organizationMemberships.userId, payload.sub),
              eq(
                organizationMemberships.organizationId,
                payload.organizationId,
              ),
            ),
          )
          .limit(1);
        if (membership) {
          role = membership.role;
          organizationId = payload.organizationId;
        }
      }

      // The org picked in the client (org switcher): any member joins it;
      // a super admin "View tenant" joins any live tenant as owner.
      const auth = socket.handshake.auth as Record<string, unknown>;
      const requestedOrgId =
        typeof auth?.organizationId === 'string' ? auth.organizationId : null;
      if (requestedOrgId && requestedOrgId !== organizationId) {
        const [membership] = await this.databaseService.db
          .select({ role: organizationMemberships.role })
          .from(organizationMemberships)
          .where(
            and(
              eq(organizationMemberships.userId, payload.sub),
              eq(organizationMemberships.organizationId, requestedOrgId),
            ),
          )
          .limit(1);
        const [org] = membership
          ? [{ id: requestedOrgId }]
          : !payload.isSuperAdmin
            ? []
            : await this.databaseService.db
                .select({ id: organizations.id })
                .from(organizations)
                .where(
                  and(
                    eq(organizations.id, requestedOrgId),
                    isNull(organizations.deletedAt),
                  ),
                )
                .limit(1);
        if (org) {
          organizationId = requestedOrgId;
          role = membership?.role ?? 'owner';
        }
      }
    } catch (err) {
      this.logger.error(
        `Error fetching user details for WS connection: ${err}`,
      );
    }

    socket.data.user = {
      id: payload.sub,
      email: payload.email,
      name,
      role,
      organizationId,
    };
  }

  private async authenticateActionCardSocket(
    socket: CustomSocket,
    leadId: string,
    agentId: string,
  ): Promise<void> {
    const [lead] = await this.databaseService.db
      .select({
        id: leads.id,
        organizationId: leads.organizationId,
        conversationId: leads.conversationId,
      })
      .from(leads)
      .where(and(eq(leads.id, leadId), isNull(leads.deletedAt)))
      .limit(1);

    if (!lead?.conversationId) {
      throw new Error('Invalid action card lead');
    }

    const [membership] = await this.databaseService.db
      .select({ userId: organizationMemberships.userId })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, lead.organizationId),
          eq(organizationMemberships.userId, agentId),
        ),
      )
      .limit(1);

    if (!membership) {
      throw new Error('Agent not authorized for action card');
    }

    socket.data.actionCard = {
      leadId,
      agentId,
      conversationId: lead.conversationId,
      organizationId: lead.organizationId,
    };
  }

  async handleConnection(socket: Socket) {
    const customSocket = socket as CustomSocket;
    const user = customSocket.data.user;
    const actionCard = customSocket.data.actionCard;

    if (actionCard) {
      const room = `conv_${actionCard.conversationId}`;
      try {
        await customSocket.join(room);
        this.logger.log(
          `Action card agent ${actionCard.agentId} joined room ${room}`,
        );
      } catch (err: unknown) {
        const errMsg = err instanceof Error ? err.message : String(err);
        this.logger.error(`Failed action card socket join: ${errMsg}`);
      }
      return;
    }

    if (
      user?.organizationId &&
      (await this.isBlocked(user.organizationId, user.id))
    ) {
      // Blocked in this org: no live updates at all.
      socket.disconnect(true);
      return;
    }

    if (user && user.organizationId) {
      const room = `org_${user.organizationId}`;
      try {
        await customSocket.join(room);
        // Per-user events (own calls, own notifications) and an org staff room
        // for owners/managers, so not every phone gets every agent's updates.
        // Org-scoped: a person in several orgs only gets this org's events here.
        await customSocket.join(userRoom(user.organizationId, user.id));
        if ((user.role || '').toLowerCase() !== 'agent') {
          await customSocket.join(`org_${user.organizationId}_staff`);
        }
        this.logger.log(
          `User ${user.id} (${user.email}) connected and joined room ${room}`,
        );

        // Register presence
        await this.addPresence(user);
      } catch (err: unknown) {
        const errMsg = err instanceof Error ? err.message : String(err);
        this.logger.error(
          `Failed connection logic for user ${user.id}: ${errMsg}`,
        );
      }
    } else {
      this.logger.warn(
        `Connected socket ${socket.id} has no valid organization context`,
      );
      socket.disconnect(true);
    }
  }

  async handleDisconnect(socket: Socket) {
    const customSocket = socket as CustomSocket;
    const user = customSocket.data.user;
    if (user) {
      this.logger.log(`User ${user.id} disconnected.`);
      // The chat this socket had on screen is closed now (another socket's heartbeat re-opens it).
      if (customSocket.data.focusConversationId && this.redis) {
        await this.redis.del(openKey(user.organizationId, user.id)).catch(() => undefined);
      }
      await this.removePresence(user, socket.id);
    } else {
      this.logger.log(`Socket client ${socket.id} disconnected.`);
    }
  }

  /**
   * Presence is read from the sockets open right now (see loadOnlineUsers), so joining the
   * org room is all a connect needs; this only tells the org.
   */
  private async addPresence(user: WsUser) {
    try {
      await this.broadcastPresenceUpdate(user.organizationId);
    } catch (err) {
      this.logger.error(`Error setting presence for user ${user.id}: ${err}`);
    }
  }

  /** Socket.IO fires disconnect before the socket leaves its rooms, so skip it by id. */
  private async removePresence(user: WsUser, closingSocketId: string) {
    try {
      await this.broadcastPresenceUpdate(user.organizationId, closingSocketId);
    } catch (err) {
      this.logger.error(`Error removing presence for user ${user.id}: ${err}`);
    }
  }

  /**
   * Who is online in an org: the people with a socket in its room right now. A list kept
   * in Redis went stale whenever a deploy killed the server without disconnect events, and
   * people showed ONLINE for good.
   */
  private async loadOnlineUsers(
    organizationId: string,
    closingSocketId?: string,
  ) {
    const sockets = await this.server
      .in(`org_${organizationId}`)
      .fetchSockets();
    const onlineUserIds = [
      ...new Set(
        sockets
          .filter((s) => s.id !== closingSocketId)
          .map((s) => (s.data as CustomSocket['data'])?.user)
          .filter(
            (u): u is WsUser => !!u && u.organizationId === organizationId,
          )
          .map((u) => u.id),
      ),
    ];
    if (onlineUserIds.length === 0) return [];
    return this.databaseService.db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
      })
      .from(users)
      .where(inArray(users.id, onlineUserIds));
  }

  private async broadcastPresenceUpdate(
    organizationId: string,
    closingSocketId?: string,
  ) {
    try {
      const onlineUsers = await this.loadOnlineUsers(
        organizationId,
        closingSocketId,
      );
      this.emitToOrganization(organizationId, 'presence_update', {
        onlineUsers,
      });
    } catch (err) {
      this.logger.error(
        `Error broadcasting presence for org ${organizationId}: ${err}`,
      );
    }
  }

  /** A screen that mounts after connect (e.g. the Command Center) asks for the current roster. */
  @SubscribeMessage('presence:sync')
  async handlePresenceSync(@ConnectedSocket() socket: CustomSocket) {
    const user = socket.data.user;
    if (!user?.organizationId) return;
    try {
      const onlineUsers = await this.loadOnlineUsers(user.organizationId);
      socket.emit('presence_update', { onlineUsers });
    } catch (err) {
      this.logger.error(`Error syncing presence for user ${user.id}: ${err}`);
    }
  }

  /** Live architecture page: owners/admins only; the stream runs only while someone watches. */
  @SubscribeMessage('system-flow:watch')
  async handleSystemFlowWatch(@ConnectedSocket() socket: CustomSocket) {
    const role = (socket.data.user?.role || '').toLowerCase();
    if (role !== 'owner' && role !== 'admin') return;
    await socket.join(SYSTEM_FLOW_ROOM);
    try {
      const last = await this.systemFlow.watch(this.server);
      if (last) socket.emit(SYSTEM_FLOW_EVENT, last);
    } catch (err) {
      this.logger.error(`Error starting live architecture view: ${err}`);
    }
  }

  /** Bot Command Center live stream: the bot-command-center module checks the platform owner and joins. */
  @SubscribeMessage('bot-live:watch')
  handleBotLiveWatch(@ConnectedSocket() socket: CustomSocket) {
    const userId = socket.data.user?.id;
    if (!userId) return;
    this.events?.emit('bot_live.watch', { socketId: socket.id, userId });
  }

  @SubscribeMessage('bot-live:unwatch')
  handleBotLiveUnwatch(@ConnectedSocket() socket: CustomSocket) {
    this.events?.emit('bot_live.unwatch', { socketId: socket.id });
  }

  @SubscribeMessage('system-flow:unwatch')
  async handleSystemFlowUnwatch(@ConnectedSocket() socket: CustomSocket) {
    await socket.leave(SYSTEM_FLOW_ROOM);
  }

  /**
   * AI Agent rule 2 (spec §3.9): the client says which chat is on screen (null = none), and
   * repeats it every 30 s while it stays open. Redis `assistant:open:<org>:<user>` with a 90 s TTL
   * is the only source of "open" for coach precompute; unknown / expired = closed.
   */
  @SubscribeMessage(CONVERSATION_FOCUS_MESSAGE)
  async handleConversationFocus(
    @MessageBody() data: { conversationId?: string | null } | null | undefined,
    @ConnectedSocket() socket: CustomSocket,
  ) {
    const user = socket.data.user;
    if (!user?.organizationId || !this.redis) return;
    const raw = data && typeof data === 'object' ? data.conversationId : null;
    const conversationId = typeof raw === 'string' && /^[0-9a-f-]{36}$/i.test(raw) ? raw : null;
    socket.data.focusConversationId = conversationId;
    try {
      if (conversationId) await this.redis.set(openKey(user.organizationId, user.id), conversationId, OPEN_TTL_SEC);
      else await this.redis.del(openKey(user.organizationId, user.id));
    } catch (err) {
      this.logger.debug(`conversation:focus write failed: ${err}`);
    }
  }

  @SubscribeMessage('typing')
  handleTyping(
    @MessageBody() data: { conversationId: string; isTyping: boolean },
    @ConnectedSocket() socket: CustomSocket,
  ) {
    const user = socket.data.user;
    if (!user) return;

    // Broadcast the typing status to all users in the organization room except sender
    socket.to(`org_${user.organizationId}`).emit('typing_status', {
      conversationId: data.conversationId,
      userId: user.id,
      userName: user.name,
      isTyping: data.isTyping,
    });
  }

  /**
   * On the video worker (VIDEO_WORKER_MODE=only) nobody is connected here: emits go to Redis and
   * the main server sends them to the rooms. Returns true when the emit was relayed.
   */
  private relay(rooms: string | string[], event: string, payload: unknown) {
    if (videoWorkerMode() !== 'only' || !this.redis) return false;
    void this.redis
      .getClient()
      .publish(REALTIME_RELAY_CHANNEL, JSON.stringify({ rooms, event, payload }))
      .catch((e: Error) => this.logger.warn(`Realtime relay failed: ${e.message}`));
    return true;
  }

  /** Main server: re-emit what the video worker relayed. */
  private listenToWorkerRelay(server: Server) {
    if (videoWorkerMode() === 'only' || !this.redis) return;
    const sub = this.redis.getClient().duplicate();
    sub.on('error', () => undefined);
    sub.on('message', (_channel: string, raw: string) => {
      try {
        const m = JSON.parse(raw) as {
          rooms: string | string[];
          event: string;
          payload: unknown;
        };
        if (m?.event && m.rooms) server.to(m.rooms).emit(m.event, m.payload);
      } catch {
        // A bad message is dropped.
      }
    });
    sub.subscribe(REALTIME_RELAY_CHANNEL).catch((e: Error) =>
      this.logger.warn(`Realtime relay subscribe failed: ${e.message}`),
    );
  }

  emitToOrganization(organizationId: string, event: string, payload: unknown) {
    if (this.relay(`org_${organizationId}`, event, payload)) return;
    if (!this.server) {
      this.logger.debug(
        `WebSocket server not initialized. Skipping room emit.`,
      );
      return;
    }
    const room = `org_${organizationId}`;
    this.server.to(room).emit(event, payload);
    this.logger.debug(`Emitted event ${event} to room ${room}`);
  }

  /** Blocked member: drop their open connections in this org now. */
  disconnectUser(organizationId: string, userId: string) {
    if (!this.server) return;
    this.server.in(userRoom(organizationId, userId)).disconnectSockets(true);
  }

  private async isBlocked(organizationId: string, userId: string) {
    const [m] = await this.databaseService.db
      .select({ blockedAt: organizationMemberships.blockedAt })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.userId, userId),
          eq(organizationMemberships.organizationId, organizationId),
        ),
      )
      .limit(1);
    return Boolean(m?.blockedAt);
  }

  emitToUser(
    organizationId: string,
    userId: string,
    event: string,
    payload: unknown,
  ) {
    if (this.relay(userRoom(organizationId, userId), event, payload)) return;
    if (!this.server) return;
    this.server.to(userRoom(organizationId, userId)).emit(event, payload);
  }

  /** A phone's call log / recordings changed: that agent and org staff. */
  emitCallsUpdated(
    organizationId: string,
    agentId: string,
    payload: { conversationIds: string[] },
  ) {
    if (!this.server) return;
    this.server
      .to([userRoom(organizationId, agentId), `org_${organizationId}_staff`])
      .emit('call:updated', { organizationId, agentId, ...payload });
  }

  emitToConversation(conversationId: string, event: string, payload: unknown) {
    if (this.relay(`conv_${conversationId}`, event, payload)) return;
    if (!this.server) {
      this.logger.debug(
        `WebSocket server not initialized. Skipping room emit.`,
      );
      return;
    }
    const room = `conv_${conversationId}`;
    this.server.to(room).emit(event, payload);
    this.logger.debug(`Emitted event ${event} to room ${room}`);
  }

  emitConversationEvent(
    organizationId: string,
    conversationId: string,
    event: string,
    payload: unknown,
  ) {
    this.emitToOrganization(organizationId, event, payload);
    this.emitToConversation(conversationId, event, payload);
  }

  /**
   * A record changed (live dashboards / widgets): the person who changed it, its assignees and the
   * org staff room; the whole org only for `audience.org` (a dashboard's shared settings).
   */
  @OnEvent(RECORD_CHANGED_EVENT)
  handleRecordChanged(change: RecordChange) {
    if (!change?.organizationId || !change.entity) return;
    const rooms = recordChangeRooms(change);
    if (!rooms.length) return;
    const wire = toWire(change);
    if (this.relay(rooms, RECORD_CHANGED_SOCKET_EVENT, wire)) return;
    if (!this.server) return;
    this.server.to(rooms).emit(RECORD_CHANGED_SOCKET_EVENT, wire);
  }

  // --- Workflow Event Listeners ---

  @OnEvent('crm.state.updated')
  handleCrmStateUpdated(payload: {
    organizationId: string;
    leadId: string;
    data: any;
  }) {
    this.emitToOrganization(
      payload.organizationId,
      'crm.state.updated',
      payload,
    );
  }

  @OnEvent('field.collected')
  handleFieldCollected(payload: {
    organizationId: string;
    runId: string;
    extractedData: any;
  }) {
    this.emitToOrganization(payload.organizationId, 'field.collected', payload);
  }

  @OnEvent('workflow.resumed')
  handleWorkflowResumed(payload: { organizationId: string; runId: string }) {
    this.emitToOrganization(
      payload.organizationId,
      'workflow.resumed',
      payload,
    );
  }

  @OnEvent('rule.proposed')
  handleRuleProposed(payload: {
    organizationId: string;
    reviewId: string;
    data: any;
  }) {
    this.emitToOrganization(payload.organizationId, 'rule_proposed', payload);
  }

  @OnEvent('ai.usage.logged')
  handleAiUsageLogged(payload: { organizationId: string; log: any }) {
    this.emitToOrganization(payload.organizationId, 'ai_usage_update', payload);
  }

  // --- Social Media Realtime Events ---

  @OnEvent('social.post.updated')
  handleSocialPostUpdated(payload: { organizationId: string; [key: string]: any }) {
    if (payload?.organizationId) {
      this.emitToOrganization(payload.organizationId, 'social:post:updated', payload);
    }
  }

  @OnEvent('social.status.updated')
  handleSocialStatusUpdated(payload: { organizationId: string; [key: string]: any }) {
    if (payload?.organizationId) {
      this.emitToOrganization(payload.organizationId, 'social:status:updated', payload);
    }
  }

  @OnEvent('social.video.updated')
  handleSocialVideoUpdated(payload: { organizationId: string; [key: string]: any }) {
    if (payload?.organizationId) {
      this.emitToOrganization(payload.organizationId, 'social:video:updated', payload);
    }
  }

  @OnEvent('social.video.progress')
  handleSocialVideoProgress(payload: { organizationId: string; [key: string]: any }) {
    if (payload?.organizationId) {
      this.emitToOrganization(payload.organizationId, 'social:video:progress', payload);
    }
  }

  @OnEvent('social.ai.updated')
  handleSocialAiUpdated(payload: { organizationId: string; [key: string]: any }) {
    if (payload?.organizationId) {
      this.emitToOrganization(payload.organizationId, 'social:ai:updated', payload);
    }
  }

  /**
   * Helper to extract JWT token from connection query, headers or auth object.
   */
  private extractToken(socket: Socket): string | null {
    // 1. Check socket.handshake.auth
    const auth = socket.handshake.auth as Record<string, unknown> | undefined;
    if (auth && typeof auth.token === 'string') {
      return this.cleanToken(auth.token);
    }

    // 2. Check query parameters
    const query = socket.handshake.query as Record<string, unknown> | undefined;
    if (query && typeof query.token === 'string') {
      return this.cleanToken(query.token);
    }

    // 3. Check Authorization header
    const authHeader = socket.handshake.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      return authHeader.substring(7);
    }

    return null;
  }

  private cleanToken(token: string): string {
    if (token.startsWith('Bearer ')) {
      return token.substring(7);
    }
    return token;
  }
}
