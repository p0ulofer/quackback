import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BullModule } from '@nestjs/bullmq';
import { HealthController } from './health.controller';
import { MetricsModule } from './metrics/metrics.module';
import { ScansModule } from './scans/scans.module';
import { VulnerabilitiesModule } from './vulnerabilities/vulnerabilities.module';
import { DependenciesModule } from './dependencies/dependencies.module';
import { CommonModule } from './common/common.module';
import { AiModule } from './ai/ai.module';
import { AuthModule } from './auth/auth.module';
import { UsersModule } from './users/users.module';
import { ApplicationsModule } from './applications/applications.module';
import { RemediationPlansModule } from './remediation-plans/remediation-plans.module';
import { DomainsModule } from './domains/domains.module';
import { ScheduleModule } from '@nestjs/schedule';
import { Scan } from './scans/scan.entity';
import { Vulnerability } from './vulnerabilities/vulnerability.entity';
import { Dependency } from './dependencies/dependency.entity';
import { User } from './users/user.entity';
import { Application } from './applications/application.entity';
import { RemediationPlan } from './remediation-plans/remediation-plan.entity';
import { RemediationPlanVulnerability } from './remediation-plans/remediation-plan-vulnerability.entity';
import { DomainVerification } from './domains/domain-verification.entity';
import { EmailVerificationToken } from './email-verification/email-verification-token.entity';
import { AuditLog } from './audit-log/audit-log.entity';
import { EmailVerificationModule } from './email-verification/email-verification.module';
import { AuditLogModule } from './audit-log/audit-log.module';
import { ScanProcessor } from './scans/scan.processor';
import { ApiScannerWorker } from './scans/workers/api-scanner.worker';
import { DependencyAnalyzerWorker } from './scans/workers/dependency-analyzer.worker';
import { ConfigAnalyzerWorker } from './scans/workers/config-analyzer.worker';
import { NucleiWorker } from './scans/workers/nuclei.worker';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ScheduleModule.forRoot(),
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const isProduction = config.get<string>('NODE_ENV') === 'production';
        const sslDisabled = config.get<string>('DATABASE_SSL') === 'false';
        return {
          type: 'postgres' as const,
          url: config.get<string>('DATABASE_URL'),
          ssl: sslDisabled ? false : { rejectUnauthorized: false },
          entities: [
            Scan,
            Vulnerability,
            Dependency,
            User,
            Application,
            RemediationPlan,
            RemediationPlanVulnerability,
            DomainVerification,
            EmailVerificationToken,
            AuditLog,
          ],
          synchronize: !isProduction,
          migrationsRun: false,
        };
      },
    }),
    BullModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const redisUrl = config.get<string>('REDIS_URL');
        if (redisUrl) {
          const parsed = new URL(redisUrl);
          return {
            connection: {
              host: parsed.hostname,
              port: parsed.port ? parseInt(parsed.port, 10) : 6379,
              username: parsed.username || undefined,
              password: parsed.password || undefined,
              tls: parsed.protocol === 'rediss:' ? {} : undefined,
              maxRetriesPerRequest: null,
            } as const,
          };
        }
        return {
          connection: {
            host: config.get<string>('REDIS_HOST') || 'localhost',
            port: parseInt(config.get<string>('REDIS_PORT') || '6379', 10),
            maxRetriesPerRequest: null,
          },
        };
      },
    }),
    MetricsModule,
    ScansModule,
    VulnerabilitiesModule,
    DependenciesModule,
    CommonModule,
    AiModule,
    AuthModule,
    UsersModule,
    ApplicationsModule,
    RemediationPlansModule,
    DomainsModule,
    AuditLogModule,
    EmailVerificationModule,
  ],
  providers: [
    ScanProcessor,
    ApiScannerWorker,
    DependencyAnalyzerWorker,
    ConfigAnalyzerWorker,
    NucleiWorker,
  ],
  controllers: [HealthController],
})
export class AppModule {}
