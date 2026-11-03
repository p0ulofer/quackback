import 'dotenv/config';
import 'reflect-metadata';
import { join } from 'path';
import { DataSource } from 'typeorm';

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

const isCompiled = __filename.endsWith('.js');

export default new DataSource({
  type: 'postgres',
  url: process.env.DIRECT_URL || process.env.DATABASE_URL,
  ssl:
    process.env.DATABASE_SSL === 'false'
      ? false
      : { rejectUnauthorized: false },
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
  migrations: [join(__dirname, 'migrations', isCompiled ? '*.js' : '*.ts')],
  migrationsTableName: 'quacksec_migrations',
  synchronize: false,
  migrationsRun: false,
});
