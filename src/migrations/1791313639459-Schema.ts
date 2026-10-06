import { MigrationInterface, QueryRunner } from 'typeorm';

export class Schema1791313639459 implements MigrationInterface {
  name = 'Schema1791313639459';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Baseline: o schema já existe em bancos criados antes das migrations.
    if (await queryRunner.hasTable('users')) {
      return;
    }

    await queryRunner.query(
      `CREATE TYPE "public"."vulnerabilities_severity_enum" AS ENUM('critical', 'high', 'medium', 'low', 'info')`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."vulnerabilities_status_enum" AS ENUM('open', 'confirmed', 'false_positive', 'fixed')`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."vulnerabilities_confidence_enum" AS ENUM('high', 'medium', 'low')`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."vulnerabilities_module_enum" AS ENUM('api_scanner', 'dependency_analyzer', 'config_analyzer', 'nuclei')`,
    );
    await queryRunner.query(
      `CREATE TABLE "vulnerabilities" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "title" character varying(500) NOT NULL, "description" text, "severity" "public"."vulnerabilities_severity_enum" NOT NULL, "status" "public"."vulnerabilities_status_enum" NOT NULL DEFAULT 'open', "confidence" "public"."vulnerabilities_confidence_enum" NOT NULL, "module" "public"."vulnerabilities_module_enum" NOT NULL, "affectedEndpoint" character varying(500), "evidence" text, "recommendation" text, "cveIds" text, "cweId" character varying(100), "rawPayload" text, "source" character varying(100), "scanId" uuid NOT NULL, "createdAt" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "PK_ee96a1a8d70c431bc2d86485502" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."dependencies_confidence_enum" AS ENUM('high', 'medium', 'low')`,
    );
    await queryRunner.query(
      `CREATE TABLE "dependencies" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "name" character varying(255) NOT NULL, "detectedVersion" character varying(100), "confidence" "public"."dependencies_confidence_enum" NOT NULL, "latestVersion" character varying(100), "detectionMethod" text, "scanId" uuid NOT NULL, "createdAt" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "PK_9f1f03f8207f8df418ae3eca645" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "users" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "name" character varying(255) NOT NULL, "email" character varying(255) NOT NULL, "passwordHash" character varying(255) NOT NULL, "createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "UQ_97672ac88f789774dd47f7c8be3" UNIQUE ("email"), CONSTRAINT "PK_a3ffb1c0c8416b9fc6f907b7433" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "applications" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "name" character varying(255) NOT NULL, "url" character varying(2048) NOT NULL, "description" text, "isActive" boolean NOT NULL DEFAULT true, "userId" uuid NOT NULL, "createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "PK_938c0a27255637bde919591888f" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."scans_status_enum" AS ENUM('pending', 'running', 'completed', 'failed', 'cancelled')`,
    );
    await queryRunner.query(
      `CREATE TABLE "scans" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "targetUrl" character varying(2048) NOT NULL, "userId" uuid, "applicationId" uuid, "domainVerified" character varying(255), "status" "public"."scans_status_enum" NOT NULL DEFAULT 'pending', "modules" text, "totalVulnerabilities" integer NOT NULL DEFAULT '0', "criticalCount" integer NOT NULL DEFAULT '0', "highCount" integer NOT NULL DEFAULT '0', "mediumCount" integer NOT NULL DEFAULT '0', "lowCount" integer NOT NULL DEFAULT '0', "infoCount" integer NOT NULL DEFAULT '0', "routesTested" integer NOT NULL DEFAULT '0', "securityScore" numeric(3,1), "errorMessage" text, "startedAt" TIMESTAMP, "completedAt" TIMESTAMP, "createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "PK_41156c08314b9e541c1cb18c588" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."remediation_plan_vulnerabilities_status_enum" AS ENUM('pending', 'resolved', 'false_positive', 'risk_accepted')`,
    );
    await queryRunner.query(
      `CREATE TABLE "remediation_plan_vulnerabilities" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "remediationPlanId" uuid NOT NULL, "vulnerabilityId" uuid NOT NULL, "status" "public"."remediation_plan_vulnerabilities_status_enum" NOT NULL DEFAULT 'pending', "resolutionNote" text, "resolvedAt" TIMESTAMP, "createdAt" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "PK_5f26a7238fcb04678ee50e66406" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."remediation_plans_status_enum" AS ENUM('open', 'in_progress', 'done')`,
    );
    await queryRunner.query(
      `CREATE TABLE "remediation_plans" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "title" character varying(500) NOT NULL, "description" text, "status" "public"."remediation_plans_status_enum" NOT NULL DEFAULT 'open', "assignedToId" uuid, "createdById" uuid NOT NULL, "dueDate" TIMESTAMP, "completedAt" TIMESTAMP, "createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "PK_b4f073087265788f7918c37a8b0" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `ALTER TABLE "vulnerabilities" ADD CONSTRAINT "FK_493bf8673299015924c58420c05" FOREIGN KEY ("scanId") REFERENCES "scans"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "dependencies" ADD CONSTRAINT "FK_b446d6b9045cf32821ead8d12f1" FOREIGN KEY ("scanId") REFERENCES "scans"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "applications" ADD CONSTRAINT "FK_90ad8bec24861de0180f638b9cc" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "scans" ADD CONSTRAINT "FK_3c9fda05783a207f1bb62777f17" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "scans" ADD CONSTRAINT "FK_c1d886b82b3c5c1c5dd5707f484" FOREIGN KEY ("applicationId") REFERENCES "applications"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "remediation_plan_vulnerabilities" ADD CONSTRAINT "FK_ccfa2a38b1fe38adda9ade02994" FOREIGN KEY ("remediationPlanId") REFERENCES "remediation_plans"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "remediation_plan_vulnerabilities" ADD CONSTRAINT "FK_910daf42d5bc13d0267df8e8302" FOREIGN KEY ("vulnerabilityId") REFERENCES "vulnerabilities"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "remediation_plans" ADD CONSTRAINT "FK_1c6a31ec7932046884fd227dd12" FOREIGN KEY ("assignedToId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "remediation_plans" ADD CONSTRAINT "FK_30698d88deb6d146d25fa534ca7" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    if (!(await queryRunner.hasTable('users'))) {
      return;
    }

    await queryRunner.query(
      `ALTER TABLE "remediation_plans" DROP CONSTRAINT "FK_30698d88deb6d146d25fa534ca7"`,
    );
    await queryRunner.query(
      `ALTER TABLE "remediation_plans" DROP CONSTRAINT "FK_1c6a31ec7932046884fd227dd12"`,
    );
    await queryRunner.query(
      `ALTER TABLE "remediation_plan_vulnerabilities" DROP CONSTRAINT "FK_910daf42d5bc13d0267df8e8302"`,
    );
    await queryRunner.query(
      `ALTER TABLE "remediation_plan_vulnerabilities" DROP CONSTRAINT "FK_ccfa2a38b1fe38adda9ade02994"`,
    );
    await queryRunner.query(
      `ALTER TABLE "scans" DROP CONSTRAINT "FK_c1d886b82b3c5c1c5dd5707f484"`,
    );
    await queryRunner.query(
      `ALTER TABLE "scans" DROP CONSTRAINT "FK_3c9fda05783a207f1bb62777f17"`,
    );
    await queryRunner.query(
      `ALTER TABLE "applications" DROP CONSTRAINT "FK_90ad8bec24861de0180f638b9cc"`,
    );
    await queryRunner.query(
      `ALTER TABLE "dependencies" DROP CONSTRAINT "FK_b446d6b9045cf32821ead8d12f1"`,
    );
    await queryRunner.query(
      `ALTER TABLE "vulnerabilities" DROP CONSTRAINT "FK_493bf8673299015924c58420c05"`,
    );
    await queryRunner.query(`DROP TABLE "remediation_plans"`);
    await queryRunner.query(
      `DROP TYPE "public"."remediation_plans_status_enum"`,
    );
    await queryRunner.query(`DROP TABLE "remediation_plan_vulnerabilities"`);
    await queryRunner.query(
      `DROP TYPE "public"."remediation_plan_vulnerabilities_status_enum"`,
    );
    await queryRunner.query(`DROP TABLE "scans"`);
    await queryRunner.query(`DROP TYPE "public"."scans_status_enum"`);
    await queryRunner.query(`DROP TABLE "applications"`);
    await queryRunner.query(`DROP TABLE "users"`);
    await queryRunner.query(`DROP TABLE "dependencies"`);
    await queryRunner.query(
      `DROP TYPE "public"."dependencies_confidence_enum"`,
    );
    await queryRunner.query(`DROP TABLE "vulnerabilities"`);
    await queryRunner.query(`DROP TYPE "public"."vulnerabilities_module_enum"`);
    await queryRunner.query(
      `DROP TYPE "public"."vulnerabilities_confidence_enum"`,
    );
    await queryRunner.query(`DROP TYPE "public"."vulnerabilities_status_enum"`);
    await queryRunner.query(
      `DROP TYPE "public"."vulnerabilities_severity_enum"`,
    );
  }
}
