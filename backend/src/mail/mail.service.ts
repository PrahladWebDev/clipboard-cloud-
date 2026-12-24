import { Injectable, Logger } from '@nestjs/common';
import { createTransport, Transporter } from 'nodemailer';

/** Sends mail when SMTP_HOST is set in .env; otherwise it is switched off. */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private transport: Transporter | null = null;

  constructor() {
    const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS } = process.env;
    if (!SMTP_HOST) return;
    const port = Number(SMTP_PORT) || 587;
    this.transport = createTransport({
      host: SMTP_HOST,
      port,
      secure: port === 465,
      auth: SMTP_USER ? { user: SMTP_USER, pass: SMTP_PASS } : undefined,
    });
  }

  get enabled() {
    return Boolean(this.transport);
  }

  async send(to: string, subject: string, text: string) {
    if (!this.transport) return;
    try {
      await this.transport.sendMail({ from: process.env.MAIL_FROM || process.env.SMTP_USER, to, subject, text });
    } catch (err) {
      this.logger.error(`Mail could not be sent: ${(err as Error).message}`);
    }
  }
}
