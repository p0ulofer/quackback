import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BullModule } from '@nestjs/bullmq';
import { ScansModule } from './scans/scans.module';
import { VulnerabilitiesModule } from './vulnerabilities/vulnerabilities.module';
import { DependenciesModule } from './dependencies/dependencies.module';
import { CommonModule } from './common/common.module';
import { AiModule } from './ai/ai.module';
import { AuthModule } from './auth/auth.module';
import { UsersModule } from './users/users.module';
import { ApplicationsModule } from './applications/applications.module';
import { RemediationPlansModule } from './remediation-plans/remediation-plans.module';
import { Scan } from './scans/scan.entity';
import { Vulnerability } from './vulnerabilities/vulnerability.entity';
import { Dependency } from './dependencies/dependency.entity';
import { User } from './users/user.entity';
import { Application } from './applications/application.entity';
import { RemediationPlan } from './remediation-plans/remediation-plan.entity';
import { RemediationPlanVulnerability } from './remediation-plans/remediation-plan-vulnerability.entity';
import { ScanProcessor } from './scans/scan.processor';
import { ApiScannerWorker } from './scans/workers/api-scanner.worker';
import { DependencyAnalyzerWorker } from './scans/workers/dependency-analyzer.worker';
import { ConfigAnalyzerWorker } from './scans/workers/config-analyzer.worker';
import { NucleiWorker } from './scans/workers/nuclei.worker';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        type: 'postgres' as const,
        host: config.get<string>('DB_HOST') || 'localhost',
        port: parseInt(config.get<string>('DB_PORT') || '5433', 10),
        username: config.get<string>('DB_USERNAME') || 'quacksec',
        password: config.get<string>('DB_PASSWORD') || 'quacksec',
        database: config.get<string>('DB_DATABASE') || 'quacksec',
        entities: [Scan, Vulnerability, Dependency, User, Application, RemediationPlan, RemediationPlanVulnerability],
        synchronize: true,
      }),
    }),
    BullModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        connection: {
          host: config.get<string>('REDIS_HOST') || 'localhost',
          port: parseInt(config.get<string>('REDIS_PORT') || '6379', 10),
        },
      }),
    }),
    ScansModule,
    VulnerabilitiesModule,
    DependenciesModule,
    CommonModule,
    AiModule,
    AuthModule,
    UsersModule,
    ApplicationsModule,
    RemediationPlansModule,
  ],
  providers: [
    ScanProcessor,
    ApiScannerWorker,
    DependencyAnalyzerWorker,
    ConfigAnalyzerWorker,
    NucleiWorker,
  ],
})
export class AppModule {}
