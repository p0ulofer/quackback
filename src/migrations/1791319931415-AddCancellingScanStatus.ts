import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddCancellingScanStatus1791319931415
  implements MigrationInterface
{
  name = 'AddCancellingScanStatus1791319931415';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // PG12+: ADD VALUE pode rodar dentro da transação da migration desde que
    // o valor novo não seja usado na mesma transação (só o adicionamos aqui).
    // IF NOT EXISTS torna a migration idempotente sobre o banco existente.
    await queryRunner.query(
      `ALTER TYPE "public"."scans_status_enum" ADD VALUE IF NOT EXISTS 'cancelling'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Postgres não permite remover valores de um enum: recria o tipo sem
    // 'cancelling', remapeando linhas em cancelling para cancelled.
    if (!(await queryRunner.hasColumn('scans', 'status'))) return;

    // o DEFAULT da coluna ('pending'::scans_status_enum) também depende do
    // tipo — remover antes do DROP TYPE, senão o Postgres recusa o drop.
    await queryRunner.query(
      `ALTER TABLE "scans" ALTER COLUMN "status" DROP DEFAULT`,
    );
    await queryRunner.query(
      `ALTER TABLE "scans" ALTER COLUMN "status" TYPE text USING "status"::text`,
    );
    await queryRunner.query(
      `UPDATE "scans" SET "status" = 'cancelled' WHERE "status" = 'cancelling'`,
    );
    await queryRunner.query(`DROP TYPE "public"."scans_status_enum"`);
    await queryRunner.query(
      `CREATE TYPE "public"."scans_status_enum" AS ENUM('pending', 'running', 'completed', 'failed', 'cancelled')`,
    );
    await queryRunner.query(
      `ALTER TABLE "scans" ALTER COLUMN "status" TYPE "public"."scans_status_enum" USING "status"::"public"."scans_status_enum"`,
    );
    await queryRunner.query(
      `ALTER TABLE "scans" ALTER COLUMN "status" SET DEFAULT 'pending'`,
    );
  }
}
