import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { DatabaseService } from '../../core/database/database.service.js';
import { RealtimeGateway } from '../../infrastructure/realtime/realtime.gateway.js';
import { BotFeedService, type BotFeedEvent } from './bot-feed.service.js';
import { isPlatformOwner } from './platform-owner.guard.js';

export const BOT_LIVE_ROOM = 'bot_live';
export const BOT_LIVE_EVENT = 'bot_live';
/** The gateway forwards `bot-live:watch` / `bot-live:unwatch` as these in-process events. */
export const BOT_LIVE_WATCH = 'bot_live.watch';
export const BOT_LIVE_UNWATCH = 'bot_live.unwatch';

const TICK_MS = 1500;
/** Rows can commit a little after their timestamp: each read looks back this far, ids dedupe. */
const OVERLAP_MS = 5000;
const SEEN_MAX = 4000;

/**
 * The Bot Command Center's live stream. Runs only while the platform owner has the page open:
 * every 1.5 s one read of what changed, one batch to one room. Nobody watching → it stops.
 */
@Injectable()
export class BotLiveService implements OnModuleDestroy {
  private readonly logger = new Logger(BotLiveService.name);
  private timer: ReturnType<typeof setInterval> | null = null;
  private cursor = new Date();
  private seen = new Set<string>();
  private busy = false;

  constructor(
    private readonly database: DatabaseService,
    private readonly gateway: RealtimeGateway,
    private readonly feed: BotFeedService,
  ) {}

  onModuleDestroy() {
    this.stop();
  }

  @OnEvent(BOT_LIVE_WATCH)
  async onWatch(e: { socketId: string; userId: string }) {
    if (!(await isPlatformOwner(this.database.db, e.userId))) return;
    const server = this.gateway.server;
    if (!server) return;
    server.in(e.socketId).socketsJoin(BOT_LIVE_ROOM);
    server.to(e.socketId).emit(BOT_LIVE_EVENT, {
      at: new Date().toISOString(),
      events: [],
      hello: true,
    });
    if (!this.timer) this.start();
  }

  @OnEvent(BOT_LIVE_UNWATCH)
  onUnwatch(e: { socketId: string }) {
    this.gateway.server?.in(e.socketId).socketsLeave(BOT_LIVE_ROOM);
  }

  private viewers(): number {
    const server = this.gateway.server as any;
    return server?.sockets?.adapter?.rooms?.get(BOT_LIVE_ROOM)?.size ?? 0;
  }

  private start() {
    this.cursor = new Date(Date.now() - OVERLAP_MS);
    this.timer = setInterval(() => void this.tick(), TICK_MS);
  }

  private stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.seen.clear();
  }

  private async tick() {
    if (this.busy) return;
    if (this.viewers() === 0) {
      this.stop();
      return;
    }
    this.busy = true;
    try {
      const now = new Date();
      const events = (
        await this.feed.since(new Date(this.cursor.getTime() - OVERLAP_MS))
      ).filter((e) => !this.seen.has(e.id));
      for (const e of events) this.seen.add(e.id);
      if (this.seen.size > SEEN_MAX)
        this.seen = new Set([...this.seen].slice(-SEEN_MAX / 2));
      this.cursor = now;
      if (events.length) this.push(events);
    } catch (err) {
      this.logger.warn(`bot live tick failed: ${String(err)}`);
    } finally {
      this.busy = false;
    }
  }

  push(events: BotFeedEvent[]) {
    this.gateway.server
      ?.to(BOT_LIVE_ROOM)
      .emit(BOT_LIVE_EVENT, { at: new Date().toISOString(), events });
  }
}
