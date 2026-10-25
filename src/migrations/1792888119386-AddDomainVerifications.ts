import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddDomainVerifications1792888119386
  implements MigrationInterface
{
  name = 'AddDomainVerifications1792888119386';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE "public"."domain_verifications_method_enum" AS ENUM('dns', 'file')`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."domain_verifications_status_enum" AS ENUM('pending', 'verified', 'failed', 'expired')`,
    );
    await queryRunner.query(
      `CREATE TABLE "domain_verifications" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "userId" uuid NOT NULL,
        "hostname" character varying(253) NOT NULL,
        "token" character varying(64) NOT NULL,
        "method" "public"."domain_verifications_method_enum",
        "status" "public"."domain_verifications_status_enum" NOT NULL DEFAULT 'pending',
        "verifiedAt" TIMESTAMP,
        "lastCheckedAt" TIMESTAMP,
        "expiresAt" TIMESTAMP,
        "lastError" text,
        "failureCount" integer NOT NULL DEFAULT '0',
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_domain_verifications_id" PRIMARY KEY ("id")
      )`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_domain_verifications_user_hostname" ON "domain_verifications" ("userId", "hostname")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_domain_verifications_hostname_status" ON "domain_verifications" ("hostname", "status")`,
    );
    await queryRunner.query(
      `ALTER TABLE "domain_verifications" ADD CONSTRAINT "FK_domain_verifications_userId" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "domain_verifications" DROP CONSTRAINT "FK_domain_verifications_userId"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_domain_verifications_hostname_status"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."UQ_domain_verifications_user_hostname"`,
    );
    await queryRunner.query(`DROP TABLE "domain_verifications"`);
    await queryRunner.query(
      `DROP TYPE "public"."domain_verifications_status_enum"`,
    );
    await queryRunner.query(
      `DROP TYPE "public"."domain_verifications_method_enum"`,
    );
  }
}
