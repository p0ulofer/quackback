import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuditLogModule } from '../audit-log/audit-log.module';
import { EmailModule } from '../email/email.module';
import { User } from '../users/user.entity';
import { EmailVerificationToken } from './email-verification-token.entity';
import { EmailVerificationController } from './email-verification.controller';
import { EmailVerificationService } from './email-verification.service';
import { EmailValidationService } from './email-validation.service';
import { EmailVerifiedGuard } from './email-verified.guard';
import {
  ResendVerificationThrottleGuard,
  VerifyEmailThrottleGuard,
} from './email-verification-throttle.guard';
import { OptionalJwtAuthGuard } from './optional-jwt-auth.guard';

@Module({
  imports: [
    TypeOrmModule.forFeature([EmailVerificationToken, User]),
    EmailModule,
    AuditLogModule,
  ],
  controllers: [EmailVerificationController],
  providers: [
    EmailVerificationService,
    EmailValidationService,
    EmailVerifiedGuard,
    VerifyEmailThrottleGuard,
    ResendVerificationThrottleGuard,
    OptionalJwtAuthGuard,
  ],
  exports: [
    EmailVerificationService,
    EmailValidationService,
    EmailVerifiedGuard,
  ],
})
export class EmailVerificationModule {}
