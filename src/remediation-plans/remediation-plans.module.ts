import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { RemediationPlan } from './remediation-plan.entity';
import { RemediationPlanVulnerability } from './remediation-plan-vulnerability.entity';
import { Vulnerability } from '../vulnerabilities/vulnerability.entity';
import { RemediationPlansService } from './remediation-plans.service';
import { RemediationPlansController } from './remediation-plans.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      RemediationPlan,
      RemediationPlanVulnerability,
      Vulnerability,
    ]),
  ],
  controllers: [RemediationPlansController],
  providers: [RemediationPlansService],
  exports: [RemediationPlansService],
})
export class RemediationPlansModule {}
