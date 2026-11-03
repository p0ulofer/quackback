import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddEmailVerification1793059200000 implements MigrationInterface {
  name = 'AddEmailVerification1793059200000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "users" ADD "emailVerifiedAt" TIMESTAMP WITH TIME ZONE`,
    );
    await queryRunner.query(
      `ALTER TABLE "users" ADD "pendingEmail" character varying(255)`,
    );

    // Normaliza qualquer e-mail legado antes de criar o índice único.
    await queryRunner.query(
      `UPDATE "users" SET "email" = LOWER(TRIM("email"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_users_email_normalized" ON "users" (LOWER("email"))`,
    );

    // Contas criadas antes desta migration não podem ser bloqueadas: já
    // existiam e passam a ser consideradas verificadas.
    await queryRunner.query(
      `UPDATE "users" SET "emailVerifiedAt" = now() WHERE "emailVerifiedAt" IS NULL`,
    );

    await queryRunner.query(
      `CREATE TABLE "email_verification_tokens" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "userId" uuid NOT NULL,
        "tokenHash" character varying(64) NOT NULL,
        "expiresAt" TIMESTAMP WITH TIME ZONE NOT NULL,
        "usedAt" TIMESTAMP WITH TIME ZONE,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_email_verification_tokens_id" PRIMARY KEY ("id")
      )`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_email_verification_tokens_userId" ON "email_verification_tokens" ("userId")`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_email_verification_tokens_tokenHash" ON "email_verification_tokens" ("tokenHash")`,
    );
    await queryRunner.query(
      `ALTER TABLE "email_verification_tokens" ADD CONSTRAINT "FK_email_verification_tokens_userId" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );

    await queryRunner.query(
      `CREATE TABLE "audit_logs" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "userId" uuid,
        "action" character varying(100) NOT NULL,
        "metadata" jsonb,
        "requesterIp" character varying(45),
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_audit_logs_id" PRIMARY KEY ("id")
      )`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_audit_logs_userId" ON "audit_logs" ("userId")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_audit_logs_action" ON "audit_logs" ("action")`,
    );
    await queryRunner.query(
      `ALTER TABLE "audit_logs" ADD CONSTRAINT "FK_audit_logs_userId" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "audit_logs" DROP CONSTRAINT "FK_audit_logs_userId"`,
    );
    await queryRunner.query(`DROP INDEX "public"."IDX_audit_logs_action"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_audit_logs_userId"`);
    await queryRunner.query(`DROP TABLE "audit_logs"`);

    await queryRunner.query(
      `ALTER TABLE "email_verification_tokens" DROP CONSTRAINT "FK_email_verification_tokens_userId"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."UQ_email_verification_tokens_tokenHash"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_email_verification_tokens_userId"`,
    );
    await queryRunner.query(`DROP TABLE "email_verification_tokens"`);

    await queryRunner.query(`DROP INDEX "public"."UQ_users_email_normalized"`);
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "pendingEmail"`);
    await queryRunner.query(
      `ALTER TABLE "users" DROP COLUMN "emailVerifiedAt"`,
    );
  }
}
