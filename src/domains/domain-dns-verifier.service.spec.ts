jest.mock('dns/promises', () => ({ resolveTxt: jest.fn() }));

import { resolveTxt } from 'dns/promises';
import { DomainDnsVerifierService } from './domain-dns-verifier.service';
import { DomainHostService } from './domain-host.service';

const resolveTxtMock = resolveTxt as unknown as jest.Mock;

describe('DomainDnsVerifierService', () => {
  const hosts = new DomainHostService();
  const service = new DomainDnsVerifierService();
  const token = 'quacksec-verification=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

  beforeEach(() => {
    resolveTxtMock.mockReset();
  });

  it('aceita token publicado no apex e cobre o subdomínio submetido', async () => {
    const host = hosts.normalize('app.example.com');
    resolveTxtMock.mockImplementation(async (name: string) => {
      if (name === '_quacksec-challenge.example.com') return [[token]];
      const error: NodeJS.ErrnoException = new Error('no record');
      error.code = 'ENODATA';
      throw error;
    });

    await expect(service.verify(host, token)).resolves.toEqual({
      verified: true,
    });
    expect(resolveTxtMock).toHaveBeenCalledWith(
      '_quacksec-challenge.app.example.com',
    );
    expect(resolveTxtMock).toHaveBeenCalledWith(
      '_quacksec-challenge.example.com',
    );
  });

  it('compara com todos os TXT retornados', async () => {
    const host = hosts.normalize('example.com');
    resolveTxtMock.mockResolvedValue([['outro-token'], [token]]);

    await expect(service.verify(host, token)).resolves.toEqual({
      verified: true,
    });
  });

  it('token de outro usuário não vale', async () => {
    const host = hosts.normalize('example.com');
    resolveTxtMock.mockResolvedValue([
      ['quacksec-verification=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'],
    ]);

    const result = await service.verify(host, token);
    expect(result.verified).toBe(false);
  });

  it('sufixo privado nunca é aceito por DNS', async () => {
    const host = hosts.normalize('myapp.vercel.app');

    const result = await service.verify(host, token);
    expect(result.verified).toBe(false);
    expect(result.error).toContain('sufixo privado');
    expect(resolveTxtMock).not.toHaveBeenCalled();
  });

  it('falha transitória de DNS retorna erro claro sem lançar', async () => {
    const host = hosts.normalize('example.com');
    const error: NodeJS.ErrnoException = new Error('timeout');
    error.code = 'ETIMEOUT';
    resolveTxtMock.mockRejectedValue(error);

    const result = await service.verify(host, token);
    expect(result.verified).toBe(false);
    expect(result.error).toContain('temporária');
  });
});
