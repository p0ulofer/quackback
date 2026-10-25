import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { LessThanOrEqual, Repository } from 'typeorm';
import { DomainsService } from './domains.service';
import { DomainVerification } from './domain-verification.entity';
import { DomainVerificationStatus } from './domain-verification.enums';

/** Janela antes de expiresAt em que a reverificação começa. */
const RENEWAL_WINDOW_MS = 3 * 24 * 60 * 60 * 1000;

@Injectable()
export class DomainReverificationService {
  private readonly logger = new Logger(DomainReverificationService.name);

  constructor(
    @InjectRepository(DomainVerification)
    private readonly domainRepository: Repository<DomainVerification>,
    private readonly domainsService: DomainsService,
  ) {}

  @Cron(CronExpression.EVERY_6_HOURS)
  async handleCron(): Promise<void> {
    await this.reverifyDueDomains();
  }

  async reverifyDueDomains(): Promise<void> {
    const now = new Date();
    const windowEnd = new Date(now.getTime() + RENEWAL_WINDOW_MS);

    try {
      const expiredPending = await this.domainsService.expireStalePending(now);
      if (expiredPending > 0) {
        this.logger.warn(
          JSON.stringify({
            event: 'domain.pending_expired',
            count: expiredPending,
          }),
        );
      }

      const due = await this.domainRepository.find({
        where: {
          status: DomainVerificationStatus.VERIFIED,
          expiresAt: LessThanOrEqual(windowEnd),
        },
      });

      let renewed = 0;
      for (const domain of due) {
        if (!domain.method) continue;
        await this.domainsService.reverifyDomain(domain);
        if (domain.status === DomainVerificationStatus.VERIFIED) renewed += 1;
      }

      if (due.length > 0) {
        this.logger.log(
          JSON.stringify({
            event: 'domain.reverification_batch',
            checked: due.length,
            renewed,
          }),
        );
      }
    } catch (error) {
      this.logger.error(
        `Falha na reverificação periódica de domínios: ${(error as Error).message}`,
      );
    }
  }
}
