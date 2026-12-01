import type { DoubletickTemplateHeader } from '../utils/doubletick-template-header.util.js';
import { Processor, WorkerHost, InjectQueue } from '@nestjs/bullmq';
import { DelayedError, Job, Queue } from 'bullmq';
import { Injectable, Logger, Optional } from '@nestjs/common';
import { MetaTokenService } from '../../meta-connection/meta-token.service.js';
import { EvolutionProvider } from '../providers/evolution.provider.js';
import { DoubletickProvider } from '../providers/doubletick.provider.js';
import {
  MetaCloudApiClient,
  type MetaCloudCredentials,
} from '../providers/meta-cloud-api.client.js';
import { META_CLOUD_PROVIDER } from '../providers/meta-cloud-env.js';
import { isDoubletickApiDisabled } from '../providers/doubletick-env.js';
import { MetaCloudTemplateSenderService } from '../services/meta-cloud-template-sender.service.js';
import { metaCloudErrorFromException } from '../utils/meta-cloud-template.util.js';
import { InstagramGraphService } from '../../instagram/services/instagram-graph.service.js';
import { MessengerGraphService } from '../../messenger/services/messenger-graph.service.js';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  whatsappWebhookLogs,
  whatsappInstances,
} from '../../../core/database/schema/whatsapp.js';
import {
  conversations,
  messages,
} from '../../../core/database/schema/conversations.js';
import { organizations } from '../../../core/database/schema/organizations.js';
import { eq, and, desc, sql } from 'drizzle-orm';
import {
  metaDmWindow,
  type MetaDmWindow,
} from '../../../shared/utils/meta-dm-window.util.js';
import { instagramInstances } from '../../../core/database/schema/instagram.js';
import { messengerInstances } from '../../../core/database/schema/messenger.js';
import { emailAddresses } from '../../../core/database/schema/email.js';
import { EmailOutboundService } from '../../email/services/email-outbound.service.js';
import { whatsappOutboundTemplateSends } from '../../../core/database/schema/whatsapp_outbound_template_sends.js';
import { randomUUID } from 'crypto';
import { MessageDeliveryStatusService } from '../services/message-delivery-status.service.js';
import { extractProviderMessageId } from '../utils/message-delivery-status.util.js';
import { StorageService } from '../../../infrastructure/storage/storage.service.js';
import { SentPhotoLogoService } from '../services/sent-photo-logo.service.js';
import { WhatsappSendSafetyService } from '../services/whatsapp-send-safety.service.js';
import { OutboundTemplateInboxMirrorService } from '../services/outbound-template-inbox-mirror.service.js';
import { orgModuleOn } from '../../../shared/utils/org-modules-gate.util.js';
import { aiFooterFor, withAiFooter } from '../utils/ai-footer.util.js';
import { isAgentWhatsAppNotificationsEnabled } from '../../organizations/agent-whatsapp-notifications.util.js';
import {
  INTERNAL_TEXT_LEAK_RE,
  isUnsafeOutboundCustomerText,
} from '../../inbox/utils/parse-outbound-content.util.js';
import { pickTimezone } from '../../../shared/utils/org-timezone.util.js';

interface OutboundMessageJob {
  providerInstanceId: string;
  to: string;
  type: 'text' | 'media' | 'template' | 'email';
  /** email channel */
  subject?: string;
  attachments?: Array<{ key: string; fileName: string; mimeType?: string }>;
  text?: string;
  mediaUrl?: string;
  /** Prefer reading private storage bytes when set (or derived from mediaUrl). */
  storageKey?: string;
  mediaType?: string;
  caption?: string;
  isAutomated?: boolean;
  fileName?: string;
  channel?: string;
  isAgentNotification?: boolean;
  provider?: string;
  apiKey?: any;
  allowWhilePaused?: boolean;
  /** Scheduled silence followups — allowed even when AI is paused or instance is passive. */
  isFollowup?: boolean;
  conversationId?: string;
  organizationId?: string;
  templateName?: string;
  templateLanguage?: string;
  templateBodyVars?: string[];
  /** DoubleTick media/text header for the template send. */
  templateHeader?: DoubletickTemplateHeader;
  whatsappInstanceId?: string;
  /** CRM messages.id — used to attach provider delivery status. */
  crmMessageId?: string;
  /**
   * A security code (Super Admin gate OTP): sent at once (no business-hours hold, no agent
   * alert switch), never mirrored into the inbox and no template send record kept.
   */
  isSecurityCode?: boolean;
  /** A team invite the owner sent on purpose (Team page / agent): not held by alert switches or hours. */
  isDirectInvite?: boolean;
  /** Template button values by index (e.g. the code on an Authentication template's button). */
  templateButtonValues?: Record<number, string>;
  /** Set by the send burst guard when it parked this job until its slot: send at once then. */
  burstSlotReserved?: boolean;
}

@Injectable()
@Processor('outbound-messages')
export class OutboundMessagesProcessor extends WorkerHost {
  private readonly logger = new Logger(OutboundMessagesProcessor.name);

  constructor(
    private readonly evolutionProvider: EvolutionProvider,
    private readonly doubletickProvider: DoubletickProvider,
    private readonly metaCloudApi: MetaCloudApiClient,
    private readonly instagramGraphService: InstagramGraphService,
    private readonly messengerGraphService: MessengerGraphService,
    private readonly db: DatabaseService,
    private readonly deliveryStatus: MessageDeliveryStatusService,
    private readonly storage: StorageService,
    private readonly templateInboxMirror: OutboundTemplateInboxMirrorService,
    private readonly emailOutbound: EmailOutboundService,
    private readonly sentPhotoLogo: SentPhotoLogoService,
    @InjectQueue('evolution-webhooks') private readonly webhooksQueue: Queue,
    @Optional() private readonly metaTokens?: MetaTokenService,
    @Optional()
    private readonly metaTemplateSender?: MetaCloudTemplateSenderService,
    @Optional() private readonly sendSafety?: WhatsappSendSafetyService,
  ) {
    super();
  }

  async process(job: Job<OutboundMessageJob>, token?: string) {
    const {
      providerInstanceId,
      to,
      type,
      text: rawText,
      mediaUrl,
      mediaType,
      caption: rawCaption,
      isAutomated,
      fileName,
      channel,
      isAgentNotification,
      provider,
      apiKey,
      allowWhilePaused,
      isFollowup,
      conversationId,
      organizationId,
      templateName,
      templateLanguage,
      templateBodyVars,
      whatsappInstanceId,
      crmMessageId,
      storageKey,
    } = job.data;
    let text = rawText;

    try {
      if (
        isAutomated &&
        type === 'text' &&
        isUnsafeOutboundCustomerText(text)
      ) {
        this.logger.warn(
          `Aborting automated outbound text to ${to}: unsafe body "${String(text || '').slice(0, 80)}"`,
        );
        await this.markDeliveryFailed(
          crmMessageId,
          organizationId,
          'Send aborted: unsafe automated message body',
        );
        return;
      }

      // Captions skip the text check above; a leaked system note / "[Name]" / "nullxnull" in a
      // photo caption still reached customers. Send the media without that caption instead.
      let caption = rawCaption;
      if (isAutomated && caption && INTERNAL_TEXT_LEAK_RE.test(caption)) {
        this.logger.warn(
          `Dropping unsafe automated caption to ${to}: "${caption.slice(0, 80)}"`,
        );
        caption = '';
      }

      let conversation: any = null;

      if (!isAgentNotification) {
        // Kill switch — resolve the conversation directly (Instagram/Messenger
        // must not join whatsapp_instances; that produced arbitrary rows).
        if (conversationId) {
          [conversation] = await this.db.db
            .select({
              aiStatus: conversations.aiStatus,
              organizationId: conversations.organizationId,
            })
            .from(conversations)
            .where(eq(conversations.id, conversationId))
            .limit(1);
        } else if (to) {
          const whereClause = organizationId
            ? and(
                eq(conversations.customerPhone, to),
                eq(conversations.organizationId, organizationId),
              )
            : eq(conversations.customerPhone, to);
          [conversation] = await this.db.db
            .select({
              aiStatus: conversations.aiStatus,
              organizationId: conversations.organizationId,
            })
            .from(conversations)
            .where(whereClause)
            .limit(1);
        }

        // Kill-switch: when the AI is paused, only AUTOMATED messages (AI replies,
        // handoffs) must be dropped. HUMAN agent replies and intentional exceptions
        // (escalation holding, scheduled silence followups) still go out.
        const allowAutomatedWhilePaused =
          allowWhilePaused === true || isFollowup === true;
        if (
          conversation &&
          conversation.aiStatus !== 'active' &&
          !allowAutomatedWhilePaused &&
          isAutomated
        ) {
          this.logger.warn(
            `Aborting automated outbound message to ${to}: AI is paused for this conversation.`,
          );
          await this.markDeliveryFailed(
            crmMessageId,
            organizationId,
            'Send aborted: AI is paused for this conversation',
          );
          return; // Abort send
        }

        // WhatsApp / Instagram Instance AI Mode Check
        let instanceAiMode = conversation?.aiMode || null;

        if (channel === 'instagram' && providerInstanceId) {
          const [instaInst] = await this.db.db
            .select({ aiMode: instagramInstances.aiMode })
            .from(instagramInstances)
            .where(eq(instagramInstances.id, providerInstanceId))
            .limit(1);
          if (instaInst) {
            instanceAiMode = instaInst.aiMode;
          }
        } else if (channel === 'messenger' && providerInstanceId) {
          const [messengerInst] = await this.db.db
            .select({ aiMode: messengerInstances.aiMode })
            .from(messengerInstances)
            .where(eq(messengerInstances.id, providerInstanceId))
            .limit(1);
          if (messengerInst) {
            instanceAiMode = messengerInst.aiMode;
          }
        } else if (channel === 'email' && providerInstanceId) {
          const [mailInst] = await this.db.db
            .select({ aiMode: emailAddresses.aiMode })
            .from(emailAddresses)
            .where(eq(emailAddresses.id, providerInstanceId))
            .limit(1);
          if (mailInst) {
            instanceAiMode = mailInst.aiMode;
          }
        } else if ((!channel || channel === 'whatsapp') && providerInstanceId) {
          const [waInst] = await this.db.db
            .select({ aiMode: whatsappInstances.aiMode })
            .from(whatsappInstances)
            .where(eq(whatsappInstances.providerInstanceId, providerInstanceId))
            .limit(1);
          if (waInst) {
            instanceAiMode = waInst.aiMode;
          }
        }

        // Disabled = hard off. Passive = no live AI replies, but silence followups still send.
        if (isAutomated && instanceAiMode === 'disabled') {
          this.logger.warn(
            `Aborting automated outbound message to ${to}: instance AI mode is disabled.`,
          );
          await this.markDeliveryFailed(
            crmMessageId,
            organizationId,
            'Send aborted: instance AI mode is disabled',
          );
          return;
        }
        if (
          isAutomated &&
          instanceAiMode === 'passive' &&
          !isFollowup &&
          !allowWhilePaused
        ) {
          this.logger.warn(
            `Aborting automated outbound message to ${to}: WhatsApp/Instagram instance AI mode is passive.`,
          );
          await this.markDeliveryFailed(
            crmMessageId,
            organizationId,
            'Send aborted: instance AI mode is passive',
          );
          return;
        }
      }

      // Business Hours Enforcement for Agent Notifications
      if (
        isAgentNotification &&
        organizationId &&
        !job.data.isSecurityCode &&
        !job.data.isDirectInvite
      ) {
        const [org] = await this.db.db
          .select({ settings: organizations.settings })
          .from(organizations)
          .where(eq(organizations.id, organizationId))
          .limit(1);

        const settings = (org?.settings as any) || {};
        if (!isAgentWhatsAppNotificationsEnabled(settings)) {
          this.logger.log(
            `Skipping agent WhatsApp notification to ${to}: disabled in organization settings.`,
          );
          return;
        }

        const businessHours = settings.businessHours; // { timezone, start: 'HH:mm', end: 'HH:mm', days: [0-6] }

        if (businessHours && businessHours.start && businessHours.end) {
          const tz = pickTimezone(businessHours.timezone, settings);
          const now = new Date();
          let isWorking = true;

          try {
            // Convert current time to organization's local timezone format
            const localString = now.toLocaleString('en-US', { timeZone: tz });
            const localDate = new Date(localString);

            const day = localDate.getDay();
            const hour = localDate.getHours();
            const minute = localDate.getMinutes();

            const allowedDays = (businessHours.days || [1, 2, 3, 4, 5]).map(
              Number,
            );
            const startParts = (businessHours.start || '').split(':');
            const endParts = (businessHours.end || '').split(':');
            const startH = parseInt(startParts[0], 10) || 0;
            const startM = parseInt(startParts[1], 10) || 0;
            const endH = parseInt(endParts[0], 10) || 0;
            const endM = parseInt(endParts[1], 10) || 0;

            const currentMins = hour * 60 + minute;
            const startMins = startH * 60 + startM;
            const endMins = endH * 60 + endM;

            const isWorkingDay = allowedDays.includes(day);
            const isWorkingHour =
              currentMins >= startMins && currentMins < endMins;

            isWorking = isWorkingDay && isWorkingHour;
          } catch (err) {
            this.logger.error(
              `Error calculating local time for timezone ${tz}:`,
              err,
            );
            // Basic fallback check using server local time if calculation fails
            const day = now.getDay();
            const hour = now.getHours();
            const allowedDays = (businessHours.days || [1, 2, 3, 4, 5]).map(
              Number,
            );
            const startHour =
              parseInt((businessHours.start || '9').split(':')[0], 10) || 9;
            const endHour =
              parseInt((businessHours.end || '18').split(':')[0], 10) || 18;

            isWorking =
              allowedDays.includes(day) && hour >= startHour && hour < endHour;
          }

          if (!isWorking) {
            this.logger.warn(
              `Outside business hours. Message to agent ${to} delayed by 1 hour.`,
            );
            await job.moveToDelayed(Date.now() + 60 * 60 * 1000, job.token);
            return;
          }
        }
      }

      // "powered by ventaiq.ai" under every AI message to a customer (Super Admin switch, on by
      // default). Added here only, so the saved message and the AI's history stay without it.
      if (
        isAutomated &&
        !isAgentNotification &&
        type !== 'template' &&
        (await orgModuleOn(this.db.db, organizationId, 'aiFooter'))
      ) {
        const footer = aiFooterFor(channel);
        if (type === 'text' || type === 'email')
          text = withAiFooter(text, footer);
        else if (caption?.trim()) caption = withAiFooter(caption, footer);
      }

      if (channel === 'email') {
        const sent = await this.emailOutbound.sendConversationMessage({
          organizationId: organizationId!,
          conversationId: conversationId!,
          crmMessageId: crmMessageId!,
          providerInstanceId,
          to,
          text: text || '',
          subject: job.data.subject,
          attachments: job.data.attachments,
        });
        if (sent.ok) {
          await this.markDeliverySent(
            crmMessageId,
            organizationId,
            sent.messageId,
          );
        } else {
          await this.markDeliveryFailed(
            crmMessageId,
            organizationId,
            sent.error || 'Email not delivered',
          );
        }
        return;
      }

      if (providerInstanceId.startsWith('playground_instance_')) {
        // Intercept and simulate Evolution webhook for delivery
        const playgroundMessageId = String(Date.now());
        const mockPayload = {
          event: 'messages.upsert',
          instance: providerInstanceId,
          data: {
            key: {
              id: playgroundMessageId,
              fromMe: true,
              remoteJid: `${to}@s.whatsapp.net`,
            },
            message:
              type === 'text'
                ? { conversation: text }
                : mediaType === 'document'
                  ? {
                      documentMessage: {
                        caption: caption || '',
                        url: mediaUrl,
                        fileName,
                      },
                    }
                  : mediaType === 'video'
                    ? {
                        videoMessage: {
                          caption: caption || '',
                          url: mediaUrl,
                        },
                      }
                    : {
                        imageMessage: { caption: caption || '', url: mediaUrl },
                      },
            messageTimestamp: Math.floor(Date.now() / 1000),
          },
        };

        const [log] = await this.db.db
          .insert(whatsappWebhookLogs)
          .values({
            providerInstanceId,
            eventType: 'messages.upsert',
            payload: mockPayload,
          })
          .returning();

        await this.webhooksQueue.add('process-webhook', {
          logId: log.id,
          payload: mockPayload,
        });

        await this.markDeliverySent(
          crmMessageId,
          organizationId,
          playgroundMessageId,
        );

        this.logger.log(
          `Intercepted outbound message for playground instance ${providerInstanceId} to ${to}`,
        );
        return;
      }

      // Resolve WhatsApp instance credentials for provider routing (DoubleTick vs Evolution).
      // Scoped to WhatsApp only — Instagram/Messenger use their own Graph APIs above.
      const isWhatsappChannel = !channel || channel === 'whatsapp';
      let whatsappInstance: {
        provider?: string | null;
        apiKey?: unknown;
        fromPhone?: string | null;
      } | null = null;
      if (
        isWhatsappChannel &&
        providerInstanceId &&
        !providerInstanceId.startsWith('playground_instance_')
      ) {
        [whatsappInstance] = await this.db.db
          .select({
            provider: whatsappInstances.provider,
            apiKey: whatsappInstances.metadata,
            fromPhone: whatsappInstances.phoneNumber,
          })
          .from(whatsappInstances)
          .where(eq(whatsappInstances.providerInstanceId, providerInstanceId))
          .limit(1);
      }

      const isDoubletick =
        isWhatsappChannel &&
        ((whatsappInstance?.provider === 'doubletick' &&
          whatsappInstance?.apiKey) ||
          (provider === 'doubletick' && apiKey));
      const doubletickMetadata: any = whatsappInstance?.apiKey || apiKey;
      const doubletickFromPhone = whatsappInstance?.fromPhone || undefined;
      const isMetaCloud =
        isWhatsappChannel && whatsappInstance?.provider === META_CLOUD_PROVIDER;
      let metaCreds: MetaCloudCredentials | null = null;
      if (isMetaCloud) {
        const savedToken = (whatsappInstance?.apiKey as any)?.accessToken;
        const wabaId = (whatsappInstance?.apiKey as any)?.wabaId;
        // "Connect Meta" token first (fresh after a reconnect); the number's saved token as fallback.
        const accessToken =
          (wabaId && organizationId
            ? await this.metaTokens
                ?.tokenOr(organizationId, { waba: String(wabaId) }, savedToken)
                .catch(() => null)
            : null) || savedToken;
        if (!accessToken) {
          await this.markDeliveryFailed(
            crmMessageId,
            organizationId,
            'WhatsApp Cloud API number is not connected (missing token)',
          );
          return;
        }
        metaCreds = { phoneNumberId: providerInstanceId, accessToken };
      }

      // Messenger / Instagram reply window: 24 h for anyone, up to 7 days for a person (Human Agent
      // tag), nothing after that. Blocked sends fail with a clear reason instead of a Meta error.
      let metaHumanAgent = false;
      if (
        (channel === 'instagram' || channel === 'messenger') &&
        conversationId &&
        !isAgentNotification
      ) {
        const window = await this.metaDmWindowFor(
          conversationId,
          crmMessageId,
          {
            isAutomated: isAutomated === true || isFollowup === true,
          },
        );
        if (window.mode === 'blocked') {
          this.logger.warn(
            `Blocked ${channel} message to ${to} (conversation ${conversationId}): ${window.reason}`,
          );
          await this.markDeliveryFailed(
            crmMessageId,
            organizationId,
            window.reason,
          );
          return;
        }
        metaHumanAgent = window.mode === 'human_agent';
      }
      const metaDmOpts = { humanAgent: metaHumanAgent };

      // Send burst guard (WhatsApp Web numbers): bursts to one chat, from one number or of the
      // same text get a number flagged by WhatsApp. The send waits for its slot instead of being
      // dropped; security codes always go at once.
      if (
        this.sendSafety &&
        isWhatsappChannel &&
        !isDoubletick &&
        !metaCreds &&
        (type === 'text' || type === 'media') &&
        providerInstanceId &&
        !providerInstanceId.startsWith('playground_instance_') &&
        !job.data.isSecurityCode &&
        !job.data.burstSlotReserved
      ) {
        const waitMs = await this.sendSafety.reserveSendSlot({
          organizationId,
          providerInstanceId,
          to,
          text: type === 'text' ? text : caption,
        });
        if (waitMs > 1000) {
          this.logger.log(
            `Send burst guard: message to ${to} from ${providerInstanceId} waits ${Math.round(waitMs / 1000)}s`,
          );
          await job.updateData({ ...job.data, burstSlotReserved: true });
          await job.moveToDelayed(Date.now() + waitMs, token ?? job.token);
          throw new DelayedError();
        }
      }

      if (type === 'text') {
        if (!text) throw new Error('Text is required for text messages');

        let sendResult: unknown;
        if (channel === 'instagram') {
          sendResult = await this.instagramGraphService.sendText(
            providerInstanceId,
            to,
            text,
            metaDmOpts,
          );
        } else if (channel === 'messenger') {
          sendResult = await this.messengerGraphService.sendText(
            providerInstanceId,
            to,
            text,
            metaDmOpts,
          );
        } else if (metaCreds) {
          sendResult = await this.metaCloudApi.sendText(metaCreds, to, text);
        } else if (isWhatsappChannel && isDoubletick) {
          if (isDoubletickApiDisabled()) {
            this.logger.warn(
              `Skipping DoubleTick outbound text to ${to} (DISABLE_DOUBLETICK_API)`,
            );
            await this.markDeliveryFailed(
              crmMessageId,
              organizationId,
              'DoubleTick API disabled',
            );
            return;
          }
          sendResult = await this.doubletickProvider.sendText(
            doubletickMetadata.apiKey,
            to,
            text,
            doubletickFromPhone,
          );
        } else if (isWhatsappChannel) {
          sendResult = await this.evolutionProvider.sendText(
            providerInstanceId,
            to,
            text,
          );
        } else {
          this.logger.warn(
            `Skipping outbound text to ${to}: unsupported channel "${channel}".`,
          );
          await this.markDeliveryFailed(
            crmMessageId,
            organizationId,
            `Unsupported channel: ${channel}`,
          );
          return;
        }
        if (
          await this.handleSkippedSend(sendResult, crmMessageId, organizationId)
        ) {
          return;
        }
        await this.markDeliverySent(
          crmMessageId,
          organizationId,
          extractProviderMessageId(sendResult),
        );
      } else if (type === 'media') {
        if ((!mediaUrl && !storageKey) || !mediaType)
          throw new Error(
            'Media URL/storageKey and MediaType are required for media messages',
          );
        // Company logo on photos to customers (Product Photos setting), stamped now, nothing saved.
        const logoOrg =
          mediaType === 'image' && !isAgentNotification ? organizationId : null;
        const photoSource = { key: storageKey, url: mediaUrl };
        let sentWithLogo = false;
        const logoLink = async () => {
          const link = await this.sentPhotoLogo.linkForSend(
            logoOrg,
            photoSource,
          );
          if (link) sentWithLogo = true;
          return link;
        };
        let sendResult: unknown;
        if (channel === 'instagram') {
          const targetMediaUrl = (await logoLink()) || mediaUrl!;
          try {
            sendResult = await this.instagramGraphService.sendMedia(
              providerInstanceId,
              to,
              targetMediaUrl,
              mediaType,
              metaDmOpts,
            );
          } catch (igErr: any) {
            if (targetMediaUrl !== mediaUrl && mediaUrl) {
              this.logger.warn(
                `Instagram media send with signed logo URL failed for ${to}, falling back to raw media URL: ${igErr?.message || igErr}`,
              );
              sentWithLogo = false;
              sendResult = await this.instagramGraphService.sendMedia(
                providerInstanceId,
                to,
                mediaUrl,
                mediaType,
                metaDmOpts,
              );
            } else {
              throw igErr;
            }
          }
        } else if (channel === 'messenger') {
          const targetMediaUrl = (await logoLink()) || mediaUrl!;
          try {
            sendResult = await this.messengerGraphService.sendMedia(
              providerInstanceId,
              to,
              targetMediaUrl,
              mediaType,
              metaDmOpts,
            );
          } catch (fbErr: any) {
            if (targetMediaUrl !== mediaUrl && mediaUrl) {
              this.logger.warn(
                `Messenger media send with signed logo URL failed for ${to}, falling back to raw media URL: ${fbErr?.message || fbErr}`,
              );
              sentWithLogo = false;
              sendResult = await this.messengerGraphService.sendMedia(
                providerInstanceId,
                to,
                mediaUrl,
                mediaType,
                metaDmOpts,
              );
            } else {
              throw fbErr;
            }
          }
        } else if (metaCreds) {
          // R2 is private: send our own files as bytes (uploaded to Meta), else a public link.
          const stamped = await this.sentPhotoLogo.stampForSend(
            logoOrg,
            photoSource,
          );
          if (stamped) sentWithLogo = true;
          const resolved = stamped
            ? {
                media: stamped.base64,
                mimeType: stamped.mimeType,
                fromStorage: true,
              }
            : await this.storage.resolveProviderMediaPayload({
                mediaUrl,
                storageKey,
              });
          sendResult = await this.metaCloudApi.sendMedia(
            metaCreds,
            to,
            resolved.fromStorage
              ? {
                  kind: 'bytes',
                  base64: resolved.media,
                  mimeType: resolved.mimeType || mediaType,
                  fileName,
                }
              : { kind: 'link', url: resolved.media },
            mediaType,
            caption,
            fileName,
          );
        } else if (isWhatsappChannel && isDoubletick) {
          if (isDoubletickApiDisabled()) {
            this.logger.warn(
              `Skipping DoubleTick outbound media to ${to} (DISABLE_DOUBLETICK_API)`,
            );
            await this.markDeliveryFailed(
              crmMessageId,
              organizationId,
              'DoubleTick API disabled',
            );
            return;
          }
          const targetMediaUrl = (await logoLink()) || mediaUrl!;
          try {
            sendResult = await this.doubletickProvider.sendMedia(
              doubletickMetadata.apiKey,
              to,
              targetMediaUrl,
              mediaType,
              caption,
              fileName,
              doubletickFromPhone,
            );
          } catch (dtErr: any) {
            if (targetMediaUrl !== mediaUrl && mediaUrl) {
              this.logger.warn(
                `DoubleTick media send with signed logo URL failed for ${to}, falling back to raw media URL: ${dtErr?.message || dtErr}`,
              );
              sentWithLogo = false;
              sendResult = await this.doubletickProvider.sendMedia(
                doubletickMetadata.apiKey,
                to,
                mediaUrl,
                mediaType,
                caption,
                fileName,
                doubletickFromPhone,
              );
            } else {
              throw dtErr;
            }
          }
        } else if (isWhatsappChannel) {
          // Garage/S3 is private — Evolution cannot fetch publicBase URLs (403).
          // Read bytes with our credentials and send base64 instead.
          const stamped = await this.sentPhotoLogo.stampForSend(
            logoOrg,
            photoSource,
          );
          if (stamped) sentWithLogo = true;
          const resolved = stamped
            ? {
                media: stamped.base64,
                mimeType: stamped.mimeType,
                fromStorage: true,
              }
            : await this.storage.resolveProviderMediaPayload({
                mediaUrl,
                storageKey,
              });
          if (resolved.fromStorage) {
            this.logger.log(
              `Sending Evolution media as base64 from storage (key=${storageKey || 'derived'})`,
            );
          }
          sendResult = await this.evolutionProvider.sendMedia(
            providerInstanceId,
            to,
            resolved.media,
            mediaType,
            caption,
            fileName,
            resolved.mimeType,
          );
        } else {
          this.logger.warn(
            `Skipping outbound media to ${to}: unsupported channel "${channel}".`,
          );
          await this.markDeliveryFailed(
            crmMessageId,
            organizationId,
            `Unsupported channel: ${channel}`,
          );
          return;
        }
        if (
          await this.handleSkippedSend(sendResult, crmMessageId, organizationId)
        ) {
          return;
        }
        await this.markDeliverySent(
          crmMessageId,
          organizationId,
          extractProviderMessageId(sendResult),
        );
        if (sentWithLogo) {
          await this.markSentWithLogo(
            crmMessageId,
            organizationId,
            photoSource,
          );
        }
      } else if (type === 'template') {
        if (!templateName) {
          throw new Error('templateName is required for template messages');
        }
        if (!isWhatsappChannel || (!isDoubletick && !metaCreds)) {
          throw new Error(
            'Template outbound is only supported for DoubleTick or WhatsApp Cloud API instances',
          );
        }
        if (!metaCreds && isDoubletickApiDisabled()) {
          this.logger.warn(
            `Skipping DoubleTick outbound template ${templateName} to ${to} (DISABLE_DOUBLETICK_API)`,
          );
          await this.markDeliveryFailed(
            crmMessageId,
            organizationId,
            'DoubleTick API disabled',
          );
          return;
        }
        const result = metaCreds
          ? this.metaTemplateSender
            ? // Named / numbered body values, header file (uploaded to the number), buttons.
              await this.metaTemplateSender.send({
                creds: metaCreds,
                to,
                templateName,
                language: templateLanguage || 'en',
                bodyValues: templateBodyVars || [],
                header: job.data.templateHeader,
                buttonValues: job.data.templateButtonValues,
              })
            : await this.metaCloudApi.sendTemplate(
                metaCreds,
                to,
                templateName,
                templateLanguage || 'en',
                templateBodyVars || [],
              )
          : await this.doubletickProvider.sendTemplate(
              doubletickMetadata.apiKey,
              to,
              templateName,
              templateLanguage || 'en',
              templateBodyVars || [],
              doubletickFromPhone,
              job.data.templateHeader,
            );
        if (
          await this.handleSkippedSend(result, crmMessageId, organizationId)
        ) {
          return;
        }
        const providerMessageId = String(
          result?.messageId ||
            result?.messages?.[0]?.messageId ||
            result?.data?.messageId ||
            // Cloud API: { messages: [{ id: 'wamid…' }] }
            extractProviderMessageId(result) ||
            randomUUID(),
        );
        if (organizationId && whatsappInstanceId && !job.data.isSecurityCode) {
          try {
            await this.db.db.insert(whatsappOutboundTemplateSends).values({
              organizationId,
              whatsappInstanceId,
              customerPhone: to,
              providerMessageId,
              templateName,
              templateLanguage: templateLanguage || 'en',
              raw: result || {},
            });
          } catch (err: any) {
            this.logger.warn(
              `Failed to persist template send record: ${err.message}`,
            );
          }
        }
        if (organizationId && !job.data.isSecurityCode) {
          await this.templateInboxMirror.mirrorTemplateSend({
            organizationId,
            conversationId: conversationId || null,
            customerPhone: to,
            templateName,
            templateLanguage: templateLanguage || 'en',
            providerMessageId,
            raw: result || {},
            bodyText: text || null,
          });
        }
        await this.markDeliverySent(
          crmMessageId,
          organizationId,
          providerMessageId,
        );
        this.logger.log(
          `Sent ${metaCreds ? 'Meta Cloud' : 'DoubleTick'} template ${templateName} to ${to} (${providerMessageId})`,
        );
      }
    } catch (error: any) {
      if (error instanceof DelayedError) throw error;
      const responseData = error.response?.data;

      // WhatsApp Cloud API: a known Meta code that a retry cannot fix (window closed, number not
      // on WhatsApp, template paused / wrong values, marketing limit, experiment) fails this
      // send once with a readable reason. Rate limits and account problems fall through to
      // the normal retry.
      const metaCode = Number(responseData?.error?.code);
      if (
        String(error?.config?.url || '').includes('graph.facebook.com') &&
        Number.isFinite(metaCode) &&
        String(job.data?.channel || 'whatsapp') === 'whatsapp'
      ) {
        const info = metaCloudErrorFromException(error);
        if (info.kind !== 'unknown' && !info.retryable) {
          this.logger.warn(
            `Meta Cloud send to ${to} failed (${info.code} ${info.kind}); not retried`,
          );
          await this.markDeliveryFailed(
            crmMessageId,
            organizationId,
            info.message,
          );
          return;
        }
      }

      // Check for 24-hour window policy violation errors
      const errorMsg = String(
        responseData?.message ||
          responseData?.error?.message ||
          error.message ||
          '',
      ).toLowerCase();
      const errorCode =
        responseData?.error?.code ||
        responseData?.code ||
        responseData?.error?.error_subcode ||
        null;

      const isWindowError =
        errorMsg.includes('24-hour') ||
        errorMsg.includes('24 hours') ||
        errorMsg.includes('24h') ||
        errorMsg.includes('policy') ||
        errorMsg.includes('window') ||
        errorCode === 2018065 ||
        errorCode === 131047;

      const friendlyError =
        responseData?.error?.message ||
        responseData?.message ||
        error.message ||
        'Failed to send message';

      // Official/DoubleTick 24h window closed: fail this send only.
      // Do NOT move the lead to Lost — window policy is handled by followup
      // routing (template / Evolution bridge / snooze / escalate), not stage.
      if (isWindowError) {
        this.logger.warn(
          `24-hour messaging window closed for conversation ${conversationId || 'unknown'}; marking delivery failed (no stage change).`,
        );
        await this.markDeliveryFailed(
          crmMessageId,
          organizationId,
          '24-hour messaging window closed',
        );
        return; // Do not throw — avoid retries / spam
      }

      // Check if it's a 400 Bad Request error indicating the number doesn't exist
      if (
        error.response?.status === 400 &&
        responseData?.response?.message?.[0]?.exists === false
      ) {
        this.logger.warn(
          `Number ${to} does not exist on WhatsApp. Aborting message.`,
        );
        await this.markDeliveryFailed(
          crmMessageId,
          organizationId,
          'Number does not exist on WhatsApp',
        );
        return; // Do not throw to prevent retries
      }

      this.logger.error(
        `Failed to send outbound message to ${to}`,
        error.stack,
      );

      const maxAttempts = job.opts.attempts ?? 1;
      const isLastAttempt = job.attemptsMade + 1 >= maxAttempts;
      if (isLastAttempt) {
        await this.markDeliveryFailed(
          crmMessageId,
          organizationId,
          String(friendlyError),
        );
      }

      throw error;
    }
  }

  /** Which Meta DM window this send falls in (see meta-dm-window.util.ts). */
  private async metaDmWindowFor(
    conversationId: string,
    crmMessageId: string | undefined,
    opts: { isAutomated: boolean },
  ): Promise<MetaDmWindow> {
    try {
      const [lastInbound] = await this.db.db
        .select({ at: messages.createdAt })
        .from(messages)
        .where(
          and(
            eq(messages.conversationId, conversationId),
            eq(messages.senderType, 'customer'),
          ),
        )
        .orderBy(desc(messages.createdAt))
        .limit(1);
      let senderType: string | null = null;
      if (crmMessageId) {
        const [own] = await this.db.db
          .select({ senderType: messages.senderType })
          .from(messages)
          .where(eq(messages.id, crmMessageId))
          .limit(1);
        senderType = own?.senderType ?? null;
      }
      const isHuman =
        !opts.isAutomated && (senderType ? senderType === 'user' : true);
      return metaDmWindow({ lastInboundAt: lastInbound?.at ?? null, isHuman });
    } catch (err: any) {
      // Never lose a reply because the window check failed; Meta still enforces its own rule.
      this.logger.warn(
        `Meta DM window check failed for ${conversationId}: ${err?.message || err}`,
      );
      return { mode: 'standard' };
    }
  }

  private async handleSkippedSend(
    sendResult: unknown,
    crmMessageId: string | undefined,
    organizationId: string | undefined,
  ): Promise<boolean> {
    if (
      !sendResult ||
      typeof sendResult !== 'object' ||
      !(sendResult as { skipped?: boolean }).skipped
    ) {
      return false;
    }
    const reason =
      String((sendResult as { reason?: string }).reason || '').trim() ||
      'Send skipped by provider';
    await this.markDeliveryFailed(crmMessageId, organizationId, reason);
    return true;
  }

  private async markDeliverySent(
    crmMessageId: string | undefined,
    organizationId: string | undefined,
    providerMessageId: string | null,
  ) {
    if (!crmMessageId) return;
    try {
      await this.deliveryStatus.updateByMessageId({
        messageId: crmMessageId,
        organizationId,
        status: 'sent',
        providerMessageId,
      });
    } catch (err: any) {
      this.logger.warn(
        `Failed to mark message ${crmMessageId} as sent: ${err.message}`,
      );
    }
  }

  /** Remember that this photo went out with the logo, so the inbox shows it the same way. */
  private async markSentWithLogo(
    crmMessageId: string | undefined,
    organizationId: string | undefined,
    source: { key?: string; url?: string },
  ) {
    const ref = this.sentPhotoLogo.photoRef(source);
    if (!crmMessageId || !organizationId || !ref) return;
    try {
      await this.db.db.execute(sql`
        UPDATE messages
        SET metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object(
          'logoOrgId', ${organizationId}::text,
          'logoPhotos', COALESCE(metadata->'logoPhotos', '[]'::jsonb) || to_jsonb(${ref.key || ref.url}::text)
        )
        WHERE id = ${crmMessageId} AND organization_id = ${organizationId}`);
    } catch (err: any) {
      this.logger.warn(
        `Failed to mark message ${crmMessageId} as sent with the logo: ${err.message}`,
      );
    }
  }

  private async markDeliveryFailed(
    crmMessageId: string | undefined,
    organizationId: string | undefined,
    error: string,
  ) {
    if (!crmMessageId) return;
    try {
      await this.deliveryStatus.updateByMessageId({
        messageId: crmMessageId,
        organizationId,
        status: 'failed',
        error,
      });
    } catch (err: any) {
      this.logger.warn(
        `Failed to mark message ${crmMessageId} as failed: ${err.message}`,
      );
    }
  }
}
