import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DomainVerification } from './domain-verification.entity';
import { DomainsController } from './domains.controller';
import { DomainsService } from './domains.service';
import { DomainAuthorizationService } from './domain-authorization.service';
import { DomainDnsVerifierService } from './domain-dns-verifier.service';
import { DomainFileVerifierService } from './domain-file-verifier.service';
import { DomainHostService } from './domain-host.service';
import { DomainReverificationService } from './domain-reverification.service';
import { DomainVerificationService } from './domain-verification.service';
import { DomainVerifyThrottleGuard } from './domain-verify-throttle.guard';
import { EmailVerificationModule } from '../email-verification/email-verification.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([DomainVerification]),
    EmailVerificationModule,
  ],
  controllers: [DomainsController],
  providers: [
    DomainsService,
    DomainHostService,
    DomainDnsVerifierService,
    DomainFileVerifierService,
    DomainVerificationService,
    DomainAuthorizationService,
    DomainReverificationService,
    DomainVerifyThrottleGuard,
  ],
  exports: [DomainsService, DomainAuthorizationService, DomainHostService],
})
export class DomainsModule {}
