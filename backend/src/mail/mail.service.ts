import { Injectable, Logger } from '@nestjs/common';

/** Development mail: stores messages in memory and logs them. Swap for SMTP in production. */
@Injectable()
export class MailService {
  private logger = new Logger('Mail');
  readonly outbox: { to: string; subject: string; token: string }[] = [];
  send(to: string, subject: string, token: string) {
    this.outbox.push({ to, subject, token });
    if (process.env.NODE_ENV !== 'test') this.logger.log(`To ${to}: ${subject} (token: ${token})`);
  }
}
