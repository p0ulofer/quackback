import { QueryRunner } from 'typeorm';
import { AddEmailVerification1793059200000 } from './1793059200000-AddEmailVerification';

describe('AddEmailVerification migration', () => {
  async function run(method: 'up' | 'down'): Promise<string[]> {
    const queries: string[] = [];
    const queryRunner = {
      query: jest.fn(async (sql: string) => {
        queries.push(sql);
        return [];
      }),
    } as unknown as QueryRunner;

    const migration = new AddEmailVerification1793059200000();
    await migration[method](queryRunner);
    return queries;
  }

  it('adiciona as colunas de verificação', async () => {
    const queries = await run('up');
    const joined = queries.join('\n');

    expect(joined).toContain('ADD "emailVerifiedAt"');
    expect(joined).toContain('ADD "pendingEmail"');
  });

  it('normaliza e-mails e garante unicidade case-insensitive', async () => {
    const queries = await run('up');
    const joined = queries.join('\n');

    expect(joined).toContain('LOWER(TRIM("email"))');
    expect(joined).toContain(
      'CREATE UNIQUE INDEX "UQ_users_email_normalized" ON "users" (LOWER("email"))',
    );
  });

  it('marca contas legadas como verificadas para não bloquear usuários existentes', async () => {
    const queries = await run('up');

    expect(queries).toContain(
      `UPDATE "users" SET "emailVerifiedAt" = now() WHERE "emailVerifiedAt" IS NULL`,
    );
  });

  it('cria tabela de tokens com hash único e exclusão em cascata', async () => {
    const queries = await run('up');
    const joined = queries.join('\n');

    expect(joined).toContain('CREATE TABLE "email_verification_tokens"');
    expect(joined).toContain('"tokenHash" character varying(64) NOT NULL');
    expect(joined).toContain(
      'CREATE UNIQUE INDEX "UQ_email_verification_tokens_tokenHash"',
    );
    expect(joined).toContain('ON DELETE CASCADE');
  });

  it('cria tabela de auditoria com FK preservando histórico', async () => {
    const queries = await run('up');
    const joined = queries.join('\n');

    expect(joined).toContain('CREATE TABLE "audit_logs"');
    expect(joined).toContain('"action" character varying(100) NOT NULL');
    expect(joined).toContain('ON DELETE SET NULL');
  });

  it('down remove tabelas, índices e colunas na ordem inversa', async () => {
    const queries = await run('down');
    const joined = queries.join('\n');

    expect(joined).toContain('DROP TABLE "audit_logs"');
    expect(joined).toContain('DROP TABLE "email_verification_tokens"');
    expect(joined).toContain('DROP INDEX "public"."UQ_users_email_normalized"');
    expect(joined).toContain('DROP COLUMN "pendingEmail"');
    expect(joined).toContain('DROP COLUMN "emailVerifiedAt"');

    const auditDrop = joined.indexOf('DROP TABLE "audit_logs"');
    const tokenDrop = joined.indexOf('DROP TABLE "email_verification_tokens"');
    const columnDrop = joined.indexOf('DROP COLUMN "emailVerifiedAt"');
    expect(auditDrop).toBeLessThan(tokenDrop);
    expect(tokenDrop).toBeLessThan(columnDrop);
  });
});
