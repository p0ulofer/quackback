import { QueryRunner } from 'typeorm';
import { AddEmailVerificationCodes1793145600000 } from './1793145600000-AddEmailVerificationCodes';

describe('AddEmailVerificationCodes migration', () => {
  async function run(method: 'up' | 'down'): Promise<string[]> {
    const queries: string[] = [];
    const queryRunner = {
      query: jest.fn(async (sql: string) => {
        queries.push(sql);
        return [];
      }),
    } as unknown as QueryRunner;

    const migration = new AddEmailVerificationCodes1793145600000();
    await migration[method](queryRunner);
    return queries;
  }

  it('adiciona codeHash, codeExpiresAt e attempts', async () => {
    const joined = (await run('up')).join('\n');

    expect(joined).toContain('ADD "codeHash" character varying(64)');
    expect(joined).toContain('ADD "codeExpiresAt" TIMESTAMP WITH TIME ZONE');
    expect(joined).toContain(`ADD "attempts" integer NOT NULL DEFAULT '0'`);
    expect(joined).toContain(
      'CREATE INDEX "IDX_email_verification_tokens_userId_createdAt"',
    );
  });

  it('down remove índice e colunas na ordem inversa', async () => {
    const joined = (await run('down')).join('\n');

    const indexDrop = joined.indexOf(
      'DROP INDEX "public"."IDX_email_verification_tokens_userId_createdAt"',
    );
    const attemptsDrop = joined.indexOf('DROP COLUMN "attempts"');
    const codeHashDrop = joined.indexOf('DROP COLUMN "codeHash"');

    expect(indexDrop).toBeGreaterThanOrEqual(0);
    expect(indexDrop).toBeLessThan(attemptsDrop);
    expect(attemptsDrop).toBeLessThan(codeHashDrop);
  });
});
