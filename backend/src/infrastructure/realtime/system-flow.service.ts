import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import type Redis from 'ioredis';
import type { Server } from 'socket.io';
import { RedisService } from '../../core/redis/redis.service.js';

/** Socket room of everyone watching the live architecture page (owners/admins only). */
export const SYSTEM_FLOW_ROOM = 'system_flow';
export const SYSTEM_FLOW_EVENT = 'system_flow';

const BULL_PREFIX = 'bull';
const TICK_MS = 1000;
/** Queues are re-listed this often, so a queue added by a deploy shows up. */
const DISCOVER_EVERY_MS = 60_000;
/** Most recent job events sent per tick, for the page's event log. */
const RECENT_PER_TICK = 30;
const COUNTED = ['added', 'active', 'completed', 'failed', 'delayed'] as const;
type Counted = (typeof COUNTED)[number];

export type SystemFlowQueue = {
  name: string;
  /** Jobs per kind of event in the last tick. */
  added: number;
  active: number;
  completed: number;
  failed: number;
  delayed: number;
  /** Queue depth right now. */
  waiting: number;
  running: number;
  scheduled: number;
  failedTotal: number;
};

export type SystemFlowTick = {
  at: number;
  viewers: number;
  redisMemoryMb: number | null;
  queues: SystemFlowQueue[];
  recent: Array<{ queue: string; event: Counted; job: string | null }>;
};

/**
 * Live view of the job queues for the architecture page. Runs only while someone has
 * the page open: one Redis connection reads every queue's event stream, and once a second
 * a single batch goes to one room, so a thousand viewers cost the same as one. With no
 * viewers it stops and closes the connection.
 *
 * Only queue names, job names and counts leave the server — never job data.
 */
@Injectable()
export class SystemFlowService implements OnModuleDestroy {
  private readonly logger = new Logger(SystemFlowService.name);
  private server: Server | null = null;
  private reader: Redis | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private queues: string[] = [];
  private lastIds = new Map<string, string>();
  private counts = new Map<string, Record<Counted, number>>();
  private recent: SystemFlowTick['recent'] = [];
  private discoveredAt = 0;
  private redisMemoryMb: number | null = null;
  private last: SystemFlowTick | null = null;

  constructor(private readonly redis: RedisService) {}

  /** Called when someone opens the page. Starts the watcher if it is idle. */
  async watch(server: Server): Promise<SystemFlowTick | null> {
    this.server = server;
    if (!this.timer) {
      await this.start();
    }
    return this.last;
  }

  onModuleDestroy() {
    this.stop();
  }

  private async start() {
    await this.discover();
    this.reader = this.redis.getClient().duplicate();
    this.timer = setInterval(() => {
      void this.tick();
    }, TICK_MS);
    void this.readLoop(this.reader);
    this.logger.log(
      `Live architecture view started (${this.queues.length} queues)`,
    );
  }

  private stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    const reader = this.reader;
    this.reader = null;
    reader?.disconnect();
    this.counts.clear();
    this.lastIds.clear();
    this.recent = [];
    this.last = null;
    this.redisMemoryMb = null;
    if (reader) this.logger.log('Live architecture view stopped (no viewers)');
  }

  /** Every BullMQ queue in Redis, found by its meta key. */
  private async discover() {
    const client = this.redis.getClient();
    const found = new Set<string>();
    let cursor = '0';
    do {
      const [next, keys] = await client.scan(
        cursor,
        'MATCH',
        `${BULL_PREFIX}:*:meta`,
        'COUNT',
        500,
      );
      cursor = next;
      for (const key of keys)
        found.add(key.slice(BULL_PREFIX.length + 1, -':meta'.length));
    } while (cursor !== '0');
    this.queues = [...found].sort();
    // New queues start reading from now (stream ids are ms timestamps); known ones keep
    // their place, so nothing is missed between reads.
    const now = `${Date.now()}-0`;
    for (const q of this.queues)
      if (!this.lastIds.has(q)) this.lastIds.set(q, now);
    this.discoveredAt = Date.now();
  }

  private async readLoop(reader: Redis) {
    while (this.reader === reader) {
      if (this.queues.length === 0) {
        await new Promise((r) => setTimeout(r, TICK_MS));
        continue;
      }
      try {
        const keys = this.queues.map((q) => `${BULL_PREFIX}:${q}:events`);
        const ids = this.queues.map((q) => this.lastIds.get(q) || '$');
        const res = await reader.xread(
          'COUNT',
          1000,
          'BLOCK',
          TICK_MS,
          'STREAMS',
          ...keys,
          ...ids,
        );
        for (const [key, entries] of res || []) {
          const queue = key.slice(BULL_PREFIX.length + 1, -':events'.length);
          for (const [id, fields] of entries) {
            this.lastIds.set(queue, id);
            this.record(queue, fields);
          }
        }
      } catch (error) {
        if (this.reader !== reader) return;
        this.logger.warn(
          `Queue event read failed: ${error instanceof Error ? error.message : error}`,
        );
        await new Promise((r) => setTimeout(r, TICK_MS));
      }
    }
  }

  private record(queue: string, fields: string[]) {
    let event = '';
    let job: string | null = null;
    for (let i = 0; i < fields.length; i += 2) {
      if (fields[i] === 'event') event = fields[i + 1];
      else if (fields[i] === 'name') job = fields[i + 1];
    }
    if (!(COUNTED as readonly string[]).includes(event)) return;
    const c = this.counts.get(queue) || {
      added: 0,
      active: 0,
      completed: 0,
      failed: 0,
      delayed: 0,
    };
    c[event as Counted]++;
    this.counts.set(queue, c);
    this.recent.push({ queue, event: event as Counted, job });
    if (this.recent.length > RECENT_PER_TICK) this.recent.shift();
  }

  private async tick() {
    const server = this.server;
    if (!server) return;
    try {
      const viewers = (await server.in(SYSTEM_FLOW_ROOM).fetchSockets()).length;
      if (viewers === 0) {
        this.stop();
        return;
      }
      if (Date.now() - this.discoveredAt > DISCOVER_EVERY_MS) {
        await this.discover();
        await this.readMemory();
      }
      const client = this.redis.getClient();
      const pipe = client.pipeline();
      for (const q of this.queues) {
        const k = `${BULL_PREFIX}:${q}:`;
        pipe
          .llen(`${k}wait`)
          .zcard(`${k}prioritized`)
          .llen(`${k}active`)
          .zcard(`${k}delayed`)
          .zcard(`${k}failed`);
      }
      const depth = ((await pipe.exec()) || []).map(([, v]) => Number(v) || 0);
      const queues: SystemFlowQueue[] = this.queues.map((name, i) => {
        const c = this.counts.get(name) || {
          added: 0,
          active: 0,
          completed: 0,
          failed: 0,
          delayed: 0,
        };
        const d = depth.slice(i * 5, i * 5 + 5);
        return {
          name,
          ...c,
          waiting: d[0] + d[1],
          running: d[2],
          scheduled: d[3],
          failedTotal: d[4],
        };
      });
      if (this.redisMemoryMb === null) await this.readMemory();
      const tick: SystemFlowTick = {
        at: Date.now(),
        viewers,
        redisMemoryMb: this.redisMemoryMb,
        queues,
        recent: this.recent,
      };
      this.counts.clear();
      this.recent = [];
      this.last = tick;
      server.to(SYSTEM_FLOW_ROOM).emit(SYSTEM_FLOW_EVENT, tick);
    } catch (error) {
      this.logger.warn(
        `Live architecture tick failed: ${error instanceof Error ? error.message : error}`,
      );
    }
  }

  private async readMemory() {
    try {
      const info = await this.redis.getClient().info('memory');
      const m = /used_memory:(\d+)/.exec(info);
      this.redisMemoryMb = m ? Math.round(Number(m[1]) / 1024 / 1024) : null;
    } catch {
      this.redisMemoryMb = null;
    }
  }
}
