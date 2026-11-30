import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
  HttpException,
  forwardRef,
} from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { RedisService } from '../../../core/redis/redis.service.js';
import {
  socialInboxInsights,
  type InboxQuestionTopic,
} from '../../../core/database/schema/marketing_growth.js';
import { AiCoreService } from '../../ai/services/ai-core.service.js';
import { SocialContentService } from '../content/social-content.service.js';
import { MARKETING_OPS } from '../content/social-spend.service.js';
import { pickQuestions } from './inbox-questions.util.js';

const PERIOD_DAYS = 30;
/** Newest customer messages read per refresh (questions are picked from these). */
const MESSAGE_SCAN_LIMIT = 4000;
const MIN_QUESTIONS = 5;
const MAX_TOPICS = 6;
const REFRESH_SECONDS = 60 * 60;

const TOPICS_SCHEMA = {
  type: 'object',
  properties: {
    topics: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          example: { type: 'string' },
          asked: { type: 'number' },
          postIdea: { type: 'string' },
        },
        required: ['title', 'example', 'asked', 'postIdea'],
      },
    },
  },
  required: ['topics'],
};

export interface InboxIdeasView {
  topics: InboxQuestionTopic[];
  questionsFound: number;
  periodDays: number;
  createdAt: string;
}

/**
 * G2.2: what customers keep asking on WhatsApp/Instagram/Messenger, grouped into topics,
 * each with a post idea that answers it. The questions never leave without phone numbers,
 * emails and links being removed; the org's own AI groups them.
 */
@Injectable()
export class SocialIdeasService {
  private readonly logger = new Logger(SocialIdeasService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    @Inject(forwardRef(() => AiCoreService))
    private readonly ai: AiCoreService,
    private readonly content: SocialContentService,
  ) {}

  private get db() {
    return this.database.db;
  }

  async latest(organizationId: string): Promise<InboxIdeasView | null> {
    const [row] = await this.db
      .select()
      .from(socialInboxInsights)
      .where(eq(socialInboxInsights.organizationId, organizationId));
    return row
      ? {
          topics: row.topics,
          questionsFound: row.questionsFound,
          periodDays: row.periodDays,
          createdAt: row.createdAt.toISOString(),
        }
      : null;
  }

  /** Read recent customer questions and group them. At most once an hour per org. */
  async refresh(organizationId: string): Promise<InboxIdeasView | null> {
    const fresh = await this.redis.setIfNotExists(
      `social:ideas:refresh:${organizationId}`,
      '1',
      REFRESH_SECONDS,
    );
    if (!fresh) return this.latest(organizationId);

    const rows = (await this.db.execute(sql`
      SELECT content FROM messages
      WHERE organization_id = ${organizationId}
        AND sender_type = 'customer' AND deleted_at IS NULL AND is_internal = false
        AND created_at >= now() - make_interval(days => ${PERIOD_DAYS})
      ORDER BY created_at DESC
      LIMIT ${MESSAGE_SCAN_LIMIT}
    `)) as unknown as { content: string }[];
    const { questions, asked } = pickQuestions(rows.map((r) => r.content));
    if (questions.length < MIN_QUESTIONS) {
      await this.redis.del(`social:ideas:refresh:${organizationId}`);
      throw new BadRequestException(
        `Only ${questions.length} customer question(s) in the last ${PERIOD_DAYS} days — not enough to find patterns yet.`,
      );
    }

    await this.content.assertBudget(organizationId);
    const profile = await this.content.getProfile(organizationId);
    let topics: InboxQuestionTopic[];
    try {
      const out = await this.ai.generateStructured<{
        topics: InboxQuestionTopic[];
      }>(
        organizationId,
        MARKETING_OPS.questions,
        [
          `Below are questions customers sent this business in the last ${PERIOD_DAYS} days, most-asked first, "(×n)" = asked n times.`,
          `Group them into at most ${MAX_TOPICS} topics that matter for marketing (prices, sizes, delivery, care, comparisons…), biggest first.`,
          'For each topic: a short title, one real example question from the list (keep its wording), "asked" = how many questions in the list belong to it (count the ×n), and one post idea that would answer it for everyone.',
          'Skip chit-chat, order-status and complaints about one order. Never invent prices or facts; the post idea only says what to explain.',
          `Write titles and ideas in ${profile.strategy.language || 'English'}.`,
          '',
          questions
            .map((q) => `- ${q.times > 1 ? `(×${q.times}) ` : ''}${q.text}`)
            .join('\n'),
        ].join('\n'),
        TOPICS_SCHEMA,
        'You help a small business turn what customers ask into useful social media posts.',
        'low',
      );
      topics = (out?.topics ?? [])
        .filter((t) => t?.title && t?.postIdea)
        .slice(0, MAX_TOPICS)
        .map((t) => ({
          title: String(t.title).slice(0, 120),
          example: String(t.example ?? '').slice(0, 220),
          asked: Math.max(1, Math.min(asked, Math.round(Number(t.asked) || 1))),
          postIdea: String(t.postIdea).slice(0, 300),
        }))
        .sort((a, b) => b.asked - a.asked);
    } catch (err) {
      await this.redis.del(`social:ideas:refresh:${organizationId}`);
      if (err instanceof HttpException) throw err;
      this.logger.warn(
        `Inbox ideas failed for ${organizationId}: ${(err as Error).message}`,
      );
      throw new ServiceUnavailableException(
        'The AI did not respond. Check AI Orchestration → AI settings (provider, API key and model), then try again.',
      );
    }

    const values = {
      organizationId,
      topics,
      questionsFound: asked,
      periodDays: PERIOD_DAYS,
      createdAt: new Date(),
    };
    await this.db
      .insert(socialInboxInsights)
      .values(values)
      .onConflictDoUpdate({
        target: socialInboxInsights.organizationId,
        set: values,
      });
    return this.latest(organizationId);
  }
}
