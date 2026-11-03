import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Adiciona o fluxo de verificação por código de 6 dígitos ao desafio já
 * existente. Mantemos a tabela `email_verification_tokens` para que links
 * emitidos antes desta migration continuem válidos até expirarem.
 */
export class AddEmailVerificationCodes1793145600000 implements MigrationInterface {
  name = 'AddEmailVerificationCodes1793145600000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "email_verification_tokens" ADD "codeHash" character varying(64)`,
    );
    await queryRunner.query(
      `ALTER TABLE "email_verification_tokens" ADD "codeExpiresAt" TIMESTAMP WITH TIME ZONE`,
    );
    await queryRunner.query(
      `ALTER TABLE "email_verification_tokens" ADD "attempts" integer NOT NULL DEFAULT '0'`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_email_verification_tokens_userId_createdAt" ON "email_verification_tokens" ("userId", "createdAt")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX "public"."IDX_email_verification_tokens_userId_createdAt"`,
    );
    await queryRunner.query(
      `ALTER TABLE "email_verification_tokens" DROP COLUMN "attempts"`,
    );
    await queryRunner.query(
      `ALTER TABLE "email_verification_tokens" DROP COLUMN "codeExpiresAt"`,
    );
    await queryRunner.query(
      `ALTER TABLE "email_verification_tokens" DROP COLUMN "codeHash"`,
    );
  }
}
