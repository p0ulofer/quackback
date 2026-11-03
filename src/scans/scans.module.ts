import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BullModule } from '@nestjs/bullmq';
import { Scan } from './scan.entity';
import { ScansService } from './scans.service';
import { ScansController } from './scans.controller';
import { DomainsModule } from '../domains/domains.module';
import { EmailVerificationModule } from '../email-verification/email-verification.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([Scan]),
    BullModule.registerQueue({ name: 'scan' }),
    DomainsModule,
    EmailVerificationModule,
  ],
  controllers: [ScansController],
  providers: [ScansService],
  exports: [ScansService],
})
export class ScansModule {}
