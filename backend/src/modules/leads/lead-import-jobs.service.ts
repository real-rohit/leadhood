import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { RedisService } from '../../core/redis/redis.service.js';
import { randomUUID } from 'node:crypto';
import {
  CreateLeadImportDto,
  ImportLeadsOptionsDto,
  UploadLeadImportChunkDto,
} from './dto/import-leads.dto.js';

export const LEAD_IMPORT_QUEUE = 'lead-imports';
export const IMPORT_RETENTION_SECONDS = 7 * 24 * 3600;
export interface LeadImportSession {
  organizationId: string;
  userId: string;
  totalRows: number;
  options: ImportLeadsOptionsDto;
}
export interface LeadImportJobData extends LeadImportSession {
  sessionId: string;
  dryRun: boolean;
  chunks: number;
}
export interface LeadImportProgress {
  phase: 'checking' | 'importing';
  total: number;
  processed: number;
  created: number;
}

/** One expiring Redis hash per upload; queue jobs contain only a reference. */
@Injectable()
export class LeadImportJobsService {
  constructor(
    @InjectQueue(LEAD_IMPORT_QUEUE) private readonly queue: Queue,
    private readonly redis: RedisService,
  ) {}

  key(id: string) {
    return `${this.queue.toKey('upload')}:${id}`;
  }
  jobId(id: string, dryRun: boolean) {
    return `${id}-${dryRun ? 'verify' : 'import'}`;
  }

  async create(
    organizationId: string,
    userId: string,
    dto: CreateLeadImportDto,
  ) {
    if (!organizationId || !userId)
      throw new BadRequestException('Select an organization before importing.');
    const id = randomUUID();
    const { totalRows, ...options } = dto;
    const client = this.redis.getClient();
    await client
      .multi()
      .hset(
        this.key(id),
        'session',
        JSON.stringify({ organizationId, userId, totalRows, options }),
        'uploaded',
        '0',
        'chunks',
        '0',
        'sealed',
        '0',
      )
      .expire(this.key(id), IMPORT_RETENTION_SECONDS)
      .exec();
    return { id, totalRows, chunkSize: 1000 };
  }

  async session(
    id: string,
    organizationId: string,
    userId: string,
  ): Promise<LeadImportSession> {
    const client = this.redis.getClient();
    const raw = await client.hget(this.key(id), 'session');
    if (!raw)
      throw new NotFoundException(
        'Import expired or not found. Upload the file again.',
      );
    const session = JSON.parse(raw) as LeadImportSession;
    if (
      session.organizationId !== organizationId ||
      session.userId !== userId
    ) {
      throw new NotFoundException('Import not found');
    }
    return session;
  }

  async upload(
    id: string,
    index: number,
    organizationId: string,
    userId: string,
    dto: UploadLeadImportChunkDto,
  ) {
    const session = await this.session(id, organizationId, userId);
    const client = this.redis.getClient();
    const uploaded = Number(
      await client.eval(
        `
      local old = redis.call('HGET', KEYS[1], 'chunk:' .. ARGV[1])
      if old then
        if old ~= ARGV[2] then return -1 end
        return tonumber(redis.call('HGET', KEYS[1], 'uploaded'))
      end
      if redis.call('HGET', KEYS[1], 'sealed') ~= '0' then return -2 end
      if tonumber(redis.call('HGET', KEYS[1], 'chunks')) ~= tonumber(ARGV[1]) then return -3 end
      local n = tonumber(redis.call('HGET', KEYS[1], 'uploaded')) + tonumber(ARGV[3])
      if n > tonumber(ARGV[4]) then return -4 end
      redis.call('HSET', KEYS[1], 'chunk:' .. ARGV[1], ARGV[2], 'uploaded', n)
      redis.call('HINCRBY', KEYS[1], 'chunks', 1)
      redis.call('EXPIRE', KEYS[1], ARGV[5])
      return n
    `,
        1,
        this.key(id),
        index,
        JSON.stringify(dto.rows),
        dto.rows.length,
        session.totalRows,
        IMPORT_RETENTION_SECONDS,
      ),
    );
    if (uploaded < 0)
      throw new BadRequestException(
        'Upload chunk conflicts, is out of order, or exceeds the declared file size.',
      );
    return { id, uploaded, total: session.totalRows };
  }

  async start(
    id: string,
    organizationId: string,
    userId: string,
    dryRun: boolean,
  ) {
    const session = await this.session(id, organizationId, userId);
    const client = this.redis.getClient();
    const chunks = Number(
      await client.eval(
        `
      if tonumber(redis.call('HGET', KEYS[1], 'uploaded')) ~= tonumber(ARGV[1]) then return -1 end
      redis.call('HSET', KEYS[1], 'sealed', '1')
      redis.call('EXPIRE', KEYS[1], ARGV[2])
      return tonumber(redis.call('HGET', KEYS[1], 'chunks'))
    `,
        1,
        this.key(id),
        session.totalRows,
        IMPORT_RETENTION_SECONDS,
      ),
    );
    if (chunks < 1)
      throw new BadRequestException(
        'Finish uploading all rows before starting.',
      );
    if (!dryRun) {
      const verification = await this.queue.getJob(this.jobId(id, true));
      if (!verification || (await verification.getState()) !== 'completed') {
        throw new BadRequestException(
          'Wait for verification to finish before importing.',
        );
      }
    }
    // Stable IDs make repeated requests safe (including after a lost HTTP response).
    await this.queue.add(
      'import',
      { ...session, sessionId: id, dryRun, chunks } satisfies LeadImportJobData,
      {
        jobId: this.jobId(id, dryRun),
        attempts: 1,
        removeOnComplete: { age: IMPORT_RETENTION_SECONDS },
        removeOnFail: { age: IMPORT_RETENTION_SECONDS },
      },
    );
    return this.status(id, organizationId, userId, dryRun);
  }

  async status(
    id: string,
    organizationId: string,
    userId: string,
    dryRun: boolean,
  ) {
    const session = await this.session(id, organizationId, userId);
    const job = await this.queue.getJob(this.jobId(id, dryRun));
    const client = this.redis.getClient();
    const uploaded = Number(await client.hget(this.key(id), 'uploaded'));
    if (!job)
      return {
        id,
        dryRun,
        state: 'uploading',
        uploaded,
        total: session.totalRows,
      };
    const state = await job.getState();
    return {
      id,
      dryRun,
      state,
      uploaded,
      total: session.totalRows,
      progress: job.progress as LeadImportProgress,
      result: state === 'completed' ? job.returnvalue : undefined,
      error:
        state === 'failed'
          ? dryRun
            ? 'Verification stopped. Upload the file again to retry.'
            : 'Import stopped. Some rows may already have been saved. Upload again to continue; existing phones are skipped.'
          : undefined,
    };
  }

  async chunk(
    id: string,
    index: number,
  ): Promise<UploadLeadImportChunkDto['rows']> {
    const client = this.redis.getClient();
    await client.expire(this.key(id), IMPORT_RETENTION_SECONDS);
    const raw = await client.hget(this.key(id), `chunk:${index}`);
    if (!raw)
      throw new BadRequestException(
        'Import data expired. Upload the file again.',
      );
    return JSON.parse(raw);
  }
}
