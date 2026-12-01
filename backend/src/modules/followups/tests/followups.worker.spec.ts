import { Test, TestingModule } from '@nestjs/testing';
import { FollowupsWorker } from '../workers/followups.worker.js';
import { DatabaseService } from '../../../core/database/database.service.js';
import { InboxService } from '../../inbox/inbox.service.js';
import { AiCoreService } from '../../ai/services/ai-core.service.js';
import { FollowupsService } from '../followups.service.js';
import { FollowupLifecycleService } from '../followup-lifecycle.service.js';
import { FollowupRateLimiterService } from '../followup-rate-limiter.service.js';
import { getQueueToken } from '@nestjs/bullmq';
import { ColdLeadScannerService } from '../cold-lead-scanner.service.js';
import { AutoLostScannerService } from '../auto-lost-scanner.service.js';
import { SilentLeadScannerService } from '../silent-lead-scanner.service.js';
import { FollowupBucketService } from '../followup-bucket.service.js';
import { InboundStuckScannerService } from '../inbound-stuck-scanner.service.js';
import { OpenLeadBackfillService } from '../open-lead-backfill.service.js';
import { FollowupMessageGeneratorService } from '../followup-message-generator.service.js';
import { NurtureChannelSettingsService } from '../../nurture/services/nurture-channel-settings.service.js';
import { NurturePlaybookService } from '../../nurture/services/nurture-playbook.service.js';
import { NurtureEvolutionBridgeService } from '../../nurture/services/nurture-evolution-bridge.service.js';
import { EscalationTaskService } from '../../tasks/escalation-task.service.js';
import { FollowupCampaignsService } from '../followup-campaigns.service.js';
import { FollowupContactService } from '../followup-contact.service.js';

// follow-up-fix 2026-10-05: default facts = quiet customer, no agent contact, nothing sent today.
const contactFacts = {
  facts: jest.fn().mockResolvedValue({
    now: new Date(),
    lastCustomerAt: null,
    lastOutboundAt: null,
    lastAgentContactAt: null,
    sentToday: 0,
    nextDayStart: new Date(Date.now() + 86400000),
  }),
};

describe('FollowupsWorker', () => {
  let worker: FollowupsWorker;
  let db: any;
  let inboxService: any;
  let aiCore: any;
  let followupsService: any;
  let followupLifecycle: any;
  const bucketService = { bucketForLead: jest.fn().mockResolvedValue(null) };
  let rateLimiter: any;
  let followupsQueue: any;
  let memoryExtractionQueue: any;
  let escalationTasks: any;
  let messageGenerator: any;

  // Drizzle query builder mock structure
  let queryResult: any[];
  let mockFollowupCount: number;
  let mockWhatsappInstance: any;
  let leadFollowupQueryCount: number;

  beforeEach(async () => {
    queryResult = [];
    mockFollowupCount = 0;
    mockWhatsappInstance = { aiMode: 'active', followupsEnabled: true };
    leadFollowupQueryCount = 0;

    // Drizzle-style builder: each `from(table)` gets its OWN builder so a Promise.all of several
    // selects (the polish step reads messages, leads, notes, calls and open work at once) resolves
    // every query with its own table's rows — a shared "current table" gave them all the last one.
    const getTableName = (t: any) => {
      if (!t) return '';
      if (typeof t === 'string') return t;
      return t[Symbol.for('drizzle:Name')] || t.name || '';
    };
    const rowsFor = (table: any): any[] => {
      const name = getTableName(table);
      if (name === 'lead_followups') {
        leadFollowupQueryCount++;
        if (leadFollowupQueryCount === 1) {
          return [
            {
              id: 'f-1',
              status: 'scheduled',
              organizationId: 'org-1',
              leadId: 'lead-1',
              conversationId: 'conv-1',
              type: 'ai_initiated',
              ...(queryResult[0] || {}),
            },
          ];
        } else {
          return [{ count: mockFollowupCount }];
        }
      } else if (name === 'conversations') {
        return [{ aiStatus: 'active' }];
      } else if (name === 'leads') {
        return [
          {
            id: 'lead-1',
            aiMemory: { followup_count: mockFollowupCount },
            stageName: 'open',
          },
        ];
      } else if (name === 'messages') {
        return [
          {
            senderType: 'ai',
            content: 'Earlier AI message',
            isInternal: false,
            metadata: { providerInstanceId: 'inst-1' },
          },
        ];
      } else if (name === 'whatsapp_instances') {
        return [mockWhatsappInstance];
      } else {
        return queryResult;
      }
    };
    const makeBuilder = (table: any): any => {
      const b: any = {};
      for (const m of ['where', 'leftJoin', 'innerJoin', 'limit', 'orderBy', 'set', 'returning']) b[m] = jest.fn(() => b);
      b.from = jest.fn((t: any) => makeBuilder(t));
      b.then = jest.fn((resolve: any, reject?: any) => Promise.resolve().then(() => rowsFor(table)).then(resolve, reject));
      b.catch = jest.fn((reject: any) => Promise.resolve().then(() => rowsFor(table)).catch(reject));
      return b;
    };
    const queryBuilder = makeBuilder(null);

    db = {
      db: {
        select: jest.fn().mockReturnValue(queryBuilder),
        update: jest.fn().mockReturnValue(queryBuilder),
        insert: jest.fn().mockReturnValue(queryBuilder),
        transaction: jest.fn((cb) => cb(db.db)),
        execute: jest.fn().mockResolvedValue([{ at: null }]),
      },
    };

    inboxService = {
      sendMessage: jest.fn(),
      addNote: jest.fn(),
    };

    aiCore = {
      generateText: jest.fn(),
      generateStructured: jest.fn(),
    };

    followupsService = {
      scheduleFollowupWithQueue: jest.fn(),
      refreshNfdCache: jest.fn().mockResolvedValue(undefined),
    };

    followupLifecycle = {
      resolveMessagingPolicy: jest.fn(),
      onLeadClosed: jest.fn(),
      routeToWindowClosedEscalation: jest.fn(),
      markLeadLostNoResponse: jest.fn(),
      markLeadFutureNoResponse: jest.fn(),
    };

    rateLimiter = {
      checkRateLimit: jest.fn(),
      recordSend: jest.fn(),
    };

    followupsQueue = {
      add: jest.fn(),
      getJob: jest.fn(),
    };

    memoryExtractionQueue = {
      add: jest.fn().mockResolvedValue(undefined),
      // requeueMemoryExtraction looks the pending job up before it adds (shared debounce).
      getJob: jest.fn().mockResolvedValue(null),
    };

    const coldLeadScanner = {
      scanColdLeads: jest.fn(),
    };

    const autoLostScanner = {
      scanAutoLost: jest.fn(),
    };

    const inboundStuckScanner = {
      scanStuckInbound: jest.fn(),
    };

    const openLeadBackfill = {
      runBackfill: jest.fn(),
    };

    messageGenerator = {
      loadMarketingCandidates: jest.fn().mockResolvedValue([]),
      recordMarketingSent: jest.fn().mockResolvedValue(undefined),
      getMarketingMaterial: jest.fn().mockResolvedValue(null),
      generatePlannedMessage: jest
        .fn()
        .mockResolvedValue('Personalized follow-up message 😊'),
      buildFollowupProductSuggestion: jest.fn().mockResolvedValue({
        products: [],
        images: [],
        matchMode: 'empty',
        interestQuery: '',
      }),
      enrichMessageWithSuggestion: jest
        .fn()
        .mockImplementation((msg: string) => msg),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        FollowupsWorker,
        { provide: DatabaseService, useValue: db },
        { provide: FollowupContactService, useValue: contactFacts },
        { provide: InboxService, useValue: inboxService },
        { provide: AiCoreService, useValue: aiCore },
        { provide: FollowupsService, useValue: followupsService },
        { provide: FollowupLifecycleService, useValue: followupLifecycle },
        { provide: FollowupRateLimiterService, useValue: rateLimiter },
        { provide: ColdLeadScannerService, useValue: coldLeadScanner },
        { provide: AutoLostScannerService, useValue: autoLostScanner },
        { provide: SilentLeadScannerService, useValue: { scanSilentLeads: jest.fn() } },
        { provide: FollowupBucketService, useValue: bucketService },
        { provide: InboundStuckScannerService, useValue: inboundStuckScanner },
        { provide: OpenLeadBackfillService, useValue: openLeadBackfill },
        {
          provide: FollowupMessageGeneratorService,
          useValue: messageGenerator,
        },
        { provide: getQueueToken('followups'), useValue: followupsQueue },
        {
          provide: getQueueToken('memory-extraction'),
          useValue: memoryExtractionQueue,
        },
        {
          provide: NurtureChannelSettingsService,
          useValue: {
            findOne: jest.fn().mockResolvedValue({
              sessionKeeperEnabled: true,
              sessionKeeperMaxTouches: 3,
              sessionKeeperGapMinutes: 90,
              windowClosedAction: 'escalate_human',
              playbookEnabled: false,
            }),
          },
        },
        {
          provide: NurturePlaybookService,
          useValue: {
            resolveForLead: jest.fn().mockResolvedValue({
              strategy: 'soft_checkin',
              step: null,
              body: 'Soft check-in',
              assignHuman: false,
              reason: 'test',
            }),
          },
        },
        {
          provide: NurtureEvolutionBridgeService,
          useValue: {
            executeBridge: jest.fn().mockResolvedValue({
              ok: true,
              reason: 'bridged_evolution',
            }),
          },
        },
        {
          provide: EscalationTaskService,
          useValue: {
            onScheduledFollowupDue: jest.fn().mockResolvedValue(undefined),
          },
        },
        {
          provide: FollowupCampaignsService,
          useValue: {
            shouldAllowAutoSend: jest.fn().mockResolvedValue({ ok: true }),
            resolveCampaignForLead: jest.fn().mockResolvedValue(null),
            leadReachedCampaignFollowupMax: jest.fn().mockResolvedValue(false),
            getCampaignSchedule: jest.fn().mockResolvedValue(null),
          },
        },
      ],
    }).compile();

    worker = module.get<FollowupsWorker>(FollowupsWorker);
    // Covered on its own in only-auto-replies.spec.ts; here the customer has written normally.
    (worker as any).onlyAutoRepliesFromCustomer = jest.fn().mockResolvedValue(false);
    escalationTasks = module.get(EscalationTaskService);
  });

  it('should be defined', () => {
    expect(worker).toBeDefined();
  });

  describe('processFollowup pre-flight & guards', () => {
    it('cancels a queued AI follow-up of a cold lead without sending (§10bh)', async () => {
      queryResult = [
        { id: 'f-1', status: 'scheduled', organizationId: 'org-1', leadId: 'lead-1', conversationId: 'conv-1' },
      ];
      bucketService.bucketForLead.mockResolvedValueOnce('cold');

      await (worker as any).processFollowup({
        followupId: 'f-1',
        organizationId: 'org-1',
        leadId: 'lead-1',
        conversationId: 'conv-1',
      });

      expect(db.db.update).toHaveBeenCalled();
      expect(followupLifecycle.resolveMessagingPolicy).not.toHaveBeenCalled();
      expect(inboxService.sendMessage).not.toHaveBeenCalled();
    });

    it('should suppress followup if messaging policy is ESCALATE', async () => {
      const jobData = {
        followupId: 'f-1',
        organizationId: 'org-1',
        leadId: 'lead-1',
        conversationId: 'conv-1',
      };

      // Mock followup select
      queryResult = [
        {
          id: 'f-1',
          status: 'scheduled',
          organizationId: 'org-1',
          leadId: 'lead-1',
          conversationId: 'conv-1',
        },
      ];

      followupLifecycle.resolveMessagingPolicy.mockResolvedValue({
        decision: 'ESCALATE_HUMAN',
        reason: '24hr DoubleTick window closed — needs template or human',
      });

      await (worker as any).processFollowup(jobData);

      expect(db.db.update).toHaveBeenCalled();
      expect(
        followupLifecycle.routeToWindowClosedEscalation,
      ).toHaveBeenCalledWith(
        'lead-1',
        'org-1',
        'conv-1',
        '24hr DoubleTick window closed — needs template or human',
      );
      expect(followupLifecycle.onLeadClosed).not.toHaveBeenCalled();
      expect(inboxService.sendMessage).not.toHaveBeenCalled();
    });

    it('should park lead to Future if followup count exceeds 5', async () => {
      const jobData = {
        followupId: 'f-1',
        organizationId: 'org-1',
        leadId: 'lead-1',
        conversationId: 'conv-1',
      };

      mockFollowupCount = 6;

      followupLifecycle.resolveMessagingPolicy.mockResolvedValue({
        decision: 'AUTO_FOLLOWUP_PLAYBOOK',
      });

      await (worker as any).processFollowup(jobData);

      expect(followupLifecycle.markLeadFutureNoResponse).toHaveBeenCalledWith(
        'lead-1',
        'org-1',
        'conv-1',
      );
      expect(inboxService.sendMessage).not.toHaveBeenCalled();
    });

    describe("don't disturb the customer (follow-up-fix 2026-10-05)", () => {
      const jobData = { followupId: 'f-1', organizationId: 'org-1', leadId: 'lead-1', conversationId: 'conv-1' };
      const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000);
      beforeEach(() => {
        mockFollowupCount = 1;
        followupLifecycle.resolveMessagingPolicy.mockResolvedValue({ decision: 'AUTO_FOLLOWUP_PLAYBOOK' });
        followupsService.deferFollowup = jest.fn().mockResolvedValue(undefined);
      });
      afterEach(() => contactFacts.facts.mockReset().mockResolvedValue({
        now: new Date(), lastCustomerAt: null, lastOutboundAt: null, lastAgentContactAt: null, sentToday: 0,
        nextDayStart: new Date(Date.now() + 86400000),
      }));

      it('waits when an agent messaged or called the customer in the last 24h', async () => {
        contactFacts.facts.mockResolvedValueOnce({
          now: new Date(), lastCustomerAt: hoursAgo(6), lastOutboundAt: hoursAgo(5), lastAgentContactAt: hoursAgo(3),
          sentToday: 0, nextDayStart: new Date(Date.now() + 86400000),
        });
        await (worker as any).processFollowup(jobData);
        expect(followupsService.deferFollowup).toHaveBeenCalledWith('org-1', 'f-1', expect.any(Date), 'deferred: agent contact');
        expect(inboxService.sendMessage).not.toHaveBeenCalled();
      });

      it('sends at most one AI follow-up per customer per day', async () => {
        const nextDayStart = new Date(Date.now() + 10 * 3600_000);
        contactFacts.facts.mockResolvedValueOnce({
          now: new Date(), lastCustomerAt: hoursAgo(30), lastOutboundAt: hoursAgo(2), lastAgentContactAt: null,
          sentToday: 1, nextDayStart,
        });
        await (worker as any).processFollowup(jobData);
        expect(followupsService.deferFollowup).toHaveBeenCalledWith('org-1', 'f-1', nextDayStart, 'deferred: daily limit');
        expect(inboxService.sendMessage).not.toHaveBeenCalled();
      });

      it('opens an agent task instead of a nudge when the customer is waiting for a reply', async () => {
        contactFacts.facts.mockResolvedValueOnce({
          now: new Date(), lastCustomerAt: hoursAgo(2), lastOutboundAt: hoursAgo(3), lastAgentContactAt: null,
          sentToday: 0, nextDayStart: new Date(Date.now() + 86400000),
        });
        db.db.execute.mockResolvedValueOnce([]); // no open "waiting" task yet
        escalationTasks.createAiInitiatedTask = jest.fn().mockResolvedValue({ id: 't-1' });
        await (worker as any).processFollowup(jobData);
        expect(escalationTasks.createAiInitiatedTask).toHaveBeenCalledWith(
          expect.objectContaining({ leadId: 'lead-1', title: expect.stringContaining('Customer is waiting for a reply') }),
        );
        expect(inboxService.sendMessage).not.toHaveBeenCalled();
      });
    });

    it('should reschedule followup if rate limited', async () => {
      const jobData = {
        followupId: 'f-1',
        organizationId: 'org-1',
        leadId: 'lead-1',
        conversationId: 'conv-1',
      };

      mockFollowupCount = 1;

      followupLifecycle.resolveMessagingPolicy.mockResolvedValue({
        decision: 'AUTO_FOLLOWUP_PLAYBOOK',
      });
      rateLimiter.checkRateLimit.mockResolvedValue({
        allowed: false,
        reason: 'gap_limit',
        backoffMs: 8000,
      });
      followupsQueue.getJob.mockResolvedValue({ remove: jest.fn() });

      await (worker as any).processFollowup(jobData);

      expect(followupsQueue.add).toHaveBeenCalledWith(
        'process-delayed-followup',
        jobData,
        expect.objectContaining({ delay: 8000 }),
      );
      expect(inboxService.sendMessage).not.toHaveBeenCalled();
    });

    it('opens a human task for human_initiated even when policy would escalate', async () => {
      const jobData = {
        followupId: 'f-1',
        organizationId: 'org-1',
        leadId: 'lead-1',
        conversationId: 'conv-1',
      };

      leadFollowupQueryCount = 0;
      queryResult = [
        {
          id: 'f-1',
          status: 'scheduled',
          type: 'human_initiated',
          organizationId: 'org-1',
          leadId: 'lead-1',
          conversationId: 'conv-1',
          subject: 'Call tomorrow',
          dueAt: new Date(),
        },
      ];
      followupLifecycle.resolveMessagingPolicy.mockResolvedValue({
        decision: 'ESCALATE_HUMAN',
        reason: '24hr DoubleTick window closed — needs template or human',
      });

      await (worker as any).processFollowup(jobData);

      expect(escalationTasks.onScheduledFollowupDue).toHaveBeenCalledWith(
        expect.objectContaining({
          organizationId: 'org-1',
          leadId: 'lead-1',
          followupId: 'f-1',
        }),
      );
      expect(
        followupLifecycle.routeToWindowClosedEscalation,
      ).not.toHaveBeenCalled();
      expect(followupLifecycle.markLeadFutureNoResponse).not.toHaveBeenCalled();
      expect(inboxService.sendMessage).not.toHaveBeenCalled();
    });

    it('should park followup until the instance toggle is turned back on', async () => {
      const jobData = {
        followupId: 'f-1',
        organizationId: 'org-1',
        leadId: 'lead-1',
        conversationId: 'conv-1',
      };

      mockFollowupCount = 1;
      mockWhatsappInstance = { aiMode: 'active', followupsEnabled: false };

      followupLifecycle.resolveMessagingPolicy.mockResolvedValue({
        decision: 'AUTO_FOLLOWUP_PLAYBOOK',
      });
      followupsQueue.getJob.mockResolvedValue({ remove: jest.fn() });

      await (worker as any).processFollowup(jobData);

      expect(followupsQueue.add).not.toHaveBeenCalled();
      expect(inboxService.sendMessage).not.toHaveBeenCalled();
      expect(rateLimiter.checkRateLimit).not.toHaveBeenCalled();
    });
  });

  describe('marketing materials', () => {
    const jobData = {
      followupId: 'f-1',
      organizationId: 'org-1',
      leadId: 'lead-1',
      conversationId: 'conv-1',
    };
    const showroom = {
      id: 'mm-1',
      name: 'Showroom tour',
      description: 'Walkthrough of our showroom',
      mediaType: 'video',
      url: 'https://cdn/products/org-1/marketing/1-tour.mp4',
      storageKey: 'products/org-1/marketing/1-tour.mp4',
      tags: [],
    };

    beforeEach(() => {
      mockFollowupCount = 1;
      followupLifecycle.resolveMessagingPolicy.mockResolvedValue({
        decision: 'AUTO_FOLLOWUP_PLAYBOOK',
      });
      rateLimiter.checkRateLimit.mockResolvedValue({ allowed: true });
      jest.spyOn(worker as any, 'scheduleNextIfSilent').mockResolvedValue(undefined);
      messageGenerator.buildFollowupProductSuggestion.mockResolvedValue({
        products: [{ id: 'p-1', name: 'Statuario' }],
        images: [{ url: 'https://cdn/products/org-1/p-1/a.jpg', caption: 'Statuario' }],
        matchMode: 'discussed',
        source: 'discussed',
        interestQuery: '',
      });
      messageGenerator.loadMarketingCandidates.mockResolvedValue([showroom]);
    });

    it('sends the material the AI picked instead of the product photo and logs it', async () => {
      aiCore.generateStructured.mockResolvedValue({
        reason: 'Showroom builds trust',
        updated_message: 'Here is a quick look at our showroom!',
        marketing_material_id: 'mm-1',
      });

      await (worker as any).processFollowup(jobData);

      const [, schema] = aiCore.generateStructured.mock.calls[0].slice(2);
      expect(schema.required).toContain('marketing_material_id');
      expect(aiCore.generateStructured.mock.calls[0][2]).toContain('id=mm-1 (video) "Showroom tour"');
      const payload = JSON.parse(inboxService.sendMessage.mock.calls[0][3]);
      expect(payload.images).toEqual([
        { url: showroom.url, key: showroom.storageKey, caption: 'Showroom tour' },
      ]);
      expect(messageGenerator.enrichMessageWithSuggestion).not.toHaveBeenCalled();
      const trace = inboxService.sendMessage.mock.calls[0][4].decisionTrace;
      expect(trace.toolsCalled).toEqual(['followup_marketing_material']);
      expect(trace.marketingMaterial).toEqual({ id: 'mm-1', name: 'Showroom tour', mediaType: 'video' });
      expect(messageGenerator.recordMarketingSent).toHaveBeenCalledWith('org-1', ['mm-1']);
    });

    it('always sends a material pinned on the follow-up (app/MCP) without offering a choice', async () => {
      // Loaded follow-up row carries the pinned material.
      queryResult = [{ marketingMaterialId: 'mm-1' }];
      const loadSpy = messageGenerator.loadMarketingCandidates;
      messageGenerator.getMarketingMaterial.mockResolvedValue(showroom);
      aiCore.generateStructured.mockResolvedValue({
        reason: 'ok',
        updated_message: 'Sharing a quick showroom tour!',
      });

      await (worker as any).processFollowup(jobData);

      expect(messageGenerator.getMarketingMaterial).toHaveBeenCalledWith('org-1', 'mm-1');
      expect(loadSpy).not.toHaveBeenCalled();
      const [prompt, schema] = aiCore.generateStructured.mock.calls[0].slice(2);
      expect(prompt).toContain('ATTACHMENT: this follow-up sends the video "Showroom tour"');
      expect(schema.required).not.toContain('marketing_material_id');
      const payload = JSON.parse(inboxService.sendMessage.mock.calls[0][3]);
      expect(payload.images).toEqual([
        { url: showroom.url, key: showroom.storageKey, caption: 'Showroom tour' },
      ]);
      expect(messageGenerator.recordMarketingSent).toHaveBeenCalledWith('org-1', ['mm-1']);
    });

    it('keeps the product photo when the AI picks none or an unknown id', async () => {
      aiCore.generateStructured.mockResolvedValue({
        reason: 'Product fits better',
        updated_message: 'Statuario is still available!',
        marketing_material_id: 'made-up',
      });

      await (worker as any).processFollowup(jobData);

      const payload = JSON.parse(inboxService.sendMessage.mock.calls[0][3]);
      expect(payload.images).toEqual([
        { url: 'https://cdn/products/org-1/p-1/a.jpg', caption: 'Statuario' },
      ]);
      expect(messageGenerator.recordMarketingSent).not.toHaveBeenCalled();
    });
  });

  describe('context polish never skips send', () => {
    it('still sends when model only returns a polished message', async () => {
      const jobData = {
        followupId: 'f-1',
        organizationId: 'org-1',
        leadId: 'lead-1',
        conversationId: 'conv-1',
      };

      mockFollowupCount = 1;
      followupLifecycle.resolveMessagingPolicy.mockResolvedValue({
        decision: 'AUTO_FOLLOWUP_PLAYBOOK',
      });
      rateLimiter.checkRateLimit.mockResolvedValue({ allowed: true });
      aiCore.generateStructured.mockResolvedValue({
        reason: 'Tweaked for recent chat',
        updated_message: 'Hi — just checking in, any questions?',
      });

      jest
        .spyOn(worker as any, 'scheduleNextIfSilent')
        .mockResolvedValue(undefined);

      await (worker as any).processFollowup(jobData);

      expect(inboxService.sendMessage).toHaveBeenCalled();
      expect(inboxService.sendMessage.mock.calls[0][3]).toContain(
        'just checking in',
      );
      // The send queues the summary run at once through the shared debounce (same job id as the
      // chat / note producers), trigger 'followup' so the org switch never skips it.
      expect(memoryExtractionQueue.getJob).toHaveBeenCalledWith('conv-1');
      expect(memoryExtractionQueue.add).toHaveBeenCalledWith(
        'extract-memory',
        expect.objectContaining({ conversationId: 'conv-1', organizationId: 'org-1', trigger: 'followup' }),
        expect.objectContaining({ jobId: 'conv-1', delay: 0 }),
      );
    });

    it('sends planned/default body even if polish returns empty-looking legacy shape', async () => {
      const jobData = {
        followupId: 'f-1',
        organizationId: 'org-1',
        leadId: 'lead-1',
        conversationId: 'conv-1',
      };

      mockFollowupCount = 1;
      followupLifecycle.resolveMessagingPolicy.mockResolvedValue({
        decision: 'AUTO_FOLLOWUP_PLAYBOOK',
      });
      rateLimiter.checkRateLimit.mockResolvedValue({ allowed: true });
      // Legacy shape from old should_send=false responses must not cancel send
      aiCore.generateStructured.mockResolvedValue({
        should_send: false,
        reason: 'would have been skipped before',
        updated_message: '',
      });

      jest
        .spyOn(worker as any, 'scheduleNextIfSilent')
        .mockResolvedValue(undefined);

      await (worker as any).processFollowup(jobData);

      expect(inboxService.sendMessage).toHaveBeenCalled();
    });

    it('keeps planned nudge when polish invents an unplanned booking confirmation', async () => {
      const jobData = {
        followupId: 'f-1',
        organizationId: 'org-1',
        leadId: 'lead-1',
        conversationId: 'conv-1',
      };

      mockFollowupCount = 1;
      followupLifecycle.resolveMessagingPolicy.mockResolvedValue({
        decision: 'AUTO_FOLLOWUP_PLAYBOOK',
      });
      rateLimiter.checkRateLimit.mockResolvedValue({ allowed: true });
      aiCore.generateStructured.mockResolvedValue({
        reason: 'Customer said ok so confirmed booking',
        updated_message:
          "Great! I've booked the Agora Beige for you at ₹265 per sqft.",
      });

      jest
        .spyOn(worker as any, 'scheduleNextIfSilent')
        .mockResolvedValue(undefined);

      await (worker as any).processFollowup(jobData);

      expect(inboxService.sendMessage).toHaveBeenCalled();
      const sent = String(inboxService.sendMessage.mock.calls[0][3]);
      expect(sent).not.toMatch(/I've booked|booked the Agora/i);
      expect(sent).toContain('Personalized follow-up message');
    });
  });

  describe('AI stop label gate', () => {
    /** Every .set(...) payload passed to db.update() (select and update share one builder mock). */
    const updatePayloads = () =>
      db.db.update.mock.results.length
        ? (db.db.update.mock.results[0].value.set as jest.Mock).mock.calls.map((c) => c[0])
        : [];
    const jobData = {
      followupId: 'f-1',
      organizationId: 'org-1',
      leadId: 'lead-1',
      conversationId: 'conv-1',
    };

    it('cancels the follow-up (outcome ai_stop_label) when the chat carries a stop label', async () => {
      const stoppedBy = jest.fn().mockResolvedValue('Auto-Reply');
      (worker as any).aiStopLabels = { stoppedBy };

      await (worker as any).processFollowup(jobData);

      expect(stoppedBy).toHaveBeenCalledWith('org-1', undefined);
      const setCalls = updatePayloads();
      expect(setCalls).toContainEqual(
        expect.objectContaining({ status: 'cancelled', outcome: 'ai_stop_label' }),
      );
      expect(followupsService.refreshNfdCache).toHaveBeenCalledWith('lead-1');
      expect(followupLifecycle.resolveMessagingPolicy).not.toHaveBeenCalled();
      expect(inboxService.sendMessage).not.toHaveBeenCalled();
    });

    it('no stop label → continues to the messaging policy', async () => {
      (worker as any).aiStopLabels = { stoppedBy: jest.fn().mockResolvedValue(null) };
      followupLifecycle.resolveMessagingPolicy.mockResolvedValue({
        decision: 'SNOOZE_UNTIL_WINDOW',
        reason: 'window closed',
      });

      await (worker as any).processFollowup(jobData);

      expect(followupLifecycle.resolveMessagingPolicy).toHaveBeenCalledWith('lead-1', 'conv-1');
      const setCalls = updatePayloads();
      expect(setCalls).not.toContainEqual(
        expect.objectContaining({ outcome: 'ai_stop_label' }),
      );
    });

    it('cancels the follow-up (outcome only_auto_replies) when the customer only ever sent auto-replies', async () => {
      (worker as any).aiStopLabels = { stoppedBy: jest.fn().mockResolvedValue(null) };
      (worker as any).onlyAutoRepliesFromCustomer = jest.fn().mockResolvedValue(true);

      await (worker as any).processFollowup(jobData);

      expect(updatePayloads()).toContainEqual(
        expect.objectContaining({ status: 'cancelled', outcome: 'only_auto_replies' }),
      );
      expect(followupLifecycle.resolveMessagingPolicy).not.toHaveBeenCalled();
      expect(inboxService.sendMessage).not.toHaveBeenCalled();
    });

    it('human-initiated follow-ups (agent tasks) skip the gate', async () => {
      const stoppedBy = jest.fn().mockResolvedValue('Auto-Reply');
      (worker as any).aiStopLabels = { stoppedBy };
      queryResult = [{ type: 'human_initiated', subject: 'Call back', dueAt: new Date() }];

      await (worker as any).processFollowup(jobData);

      expect(stoppedBy).not.toHaveBeenCalled();
      expect(escalationTasks.onScheduledFollowupDue).toHaveBeenCalled();
    });
  });
});
