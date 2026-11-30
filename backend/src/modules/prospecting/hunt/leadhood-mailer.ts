import { Logger } from '@nestjs/common';
import nodemailer from 'nodemailer';

/**
 * Monitor alert emails for Leadhood through plain SMTP (SMTP_HOST, SMTP_PORT, SMTP_USER,
 * SMTP_PASS, EMAIL_FROM). Without SMTP_HOST the email is only logged (subject and recipient), so
 * local runs and the demo never send mail.
 */
export class LeadhoodMailer {
  private readonly logger = new Logger('LeadhoodMailer');

  configured(): boolean {
    return !!(process.env.SMTP_HOST || '').trim();
  }

  async send(to: string, subject: string, text: string): Promise<'sent' | 'logged' | 'failed'> {
    if (!this.configured()) {
      this.logger.log(`Email not configured (SMTP_HOST empty); would send "${subject}" to ${to.replace(/^(.).*(@.*)$/, '$1***$2')}`);
      return 'logged';
    }
    try {
      const port = Number(process.env.SMTP_PORT) || 587;
      const transport = nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port,
        secure: port === 465,
        auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS || '' } : undefined,
      });
      await transport.sendMail({ from: process.env.EMAIL_FROM || 'Leadhood <alerts@localhost>', to, subject, text });
      return 'sent';
    } catch (err: any) {
      this.logger.warn(`Monitor email failed: ${err?.message || err}`);
      return 'failed';
    }
  }
}
