import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { DatabaseModule } from '../../core/database/database.module.js';
import { EmailAdminService } from './services/email-admin.service.js';
import { EmailSenderService } from './services/email-sender.service.js';
import { EmailInboundService } from './services/email-inbound.service.js';
import { EmailOutboundService } from './services/email-outbound.service.js';
import { MailboxService } from './services/mailbox.service.js';
import { LoginOtpService } from './services/login-otp.service.js';
import { EmailComposeService } from './services/email-compose.service.js';
import { EmailForwardingService } from './services/email-forwarding.service.js';
import { SesService } from './services/ses.service.js';
import { EmailDeliverabilityService } from './services/email-deliverability.service.js';
import { EmailInternalController } from './controllers/email-internal.controller.js';
import { EmailSesWebhookController } from './controllers/email-ses-webhook.controller.js';
import { EmailSettingsController } from './controllers/email-settings.controller.js';
import { MailboxController } from './controllers/mailbox.controller.js';

/**
 * Self-hosted email: our MX (infra/mail-inbound) → backend → CRM inbox / mailboxes.
 * StorageModule is global (and imports AuthModule, which imports this one).
 * Sending: Amazon SES API (EMAIL_SEND_MODE=ses), straight to the recipient's MX (direct, needs
 * port 25), or an SMTP relay. SES bounces / complaints come back on /email/ses/sns.
 */
@Module({
  imports: [
    DatabaseModule,
    BullModule.registerQueue(
      { name: 'message-processing' },
      { name: 'outbound-messages' },
    ),
  ],
  controllers: [
    EmailInternalController,
    EmailSettingsController,
    MailboxController,
    EmailSesWebhookController,
  ],
  providers: [
    EmailAdminService,
    EmailSenderService,
    EmailInboundService,
    EmailOutboundService,
    MailboxService,
    LoginOtpService,
    EmailComposeService,
    EmailForwardingService,
    SesService,
    EmailDeliverabilityService,
  ],
  exports: [
    EmailAdminService,
    EmailSenderService,
    EmailInboundService,
    EmailOutboundService,
    MailboxService,
    LoginOtpService,
    EmailComposeService,
    EmailForwardingService,
    SesService,
    EmailDeliverabilityService,
  ],
})
export class EmailModule {}
