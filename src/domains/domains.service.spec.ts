import { ConfigService } from '@nestjs/config';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { DomainsService } from './domains.service';
import { DomainHostService } from './domain-host.service';
import {
  DomainVerificationMethod,
  DomainVerificationStatus,
} from './domain-verification.enums';

describe('DomainsService', () => {
  const hosts = new DomainHostService();
  const now = new Date('2026-01-01T00:00:00Z');
  let repository: {
    findOne: jest.Mock;
    find: jest.Mock;
    count: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
    remove: jest.Mock;
  };
  let verification: { verify: jest.Mock };
  let service: DomainsService;

  const makeDomain = (overrides: Record<string, unknown> = {}) => ({
    id: 'domain-1',
    userId: 'user-1',
    hostname: 'example.com',
    token: 'quacksec-verification=dddddddddddddddddddddddddddddddd',
    method: null,
    status: DomainVerificationStatus.PENDING,
    verifiedAt: null,
    lastCheckedAt: null,
    expiresAt: new Date(now.getTime() + 7 * 86_400_000),
    lastError: null,
    failureCount: 0,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  });

  beforeEach(() => {
    repository = {
      findOne: jest.fn(),
      find: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
      create: jest.fn((value) => ({ ...value, createdAt: now, updatedAt: now })),
      save: jest.fn(async (value) => value),
      remove: jest.fn(),
    };
    verification = { verify: jest.fn() };
    const config = {
      get: jest.fn((key: string) => {
        if (key === 'VERIFICATION_TTL_DAYS') return '30';
        if (key === 'MAX_DOMAINS_PER_USER') return '5';
        return undefined;
      }),
    } as unknown as ConfigService;

    service = new DomainsService(
      repository as any,
      hosts,
      verification as any,
      config,
    );
  });

  it('cria desafio pendente com token de 128 bits e instruções', async () => {
    repository.findOne.mockResolvedValue(null);

    const result = await service.create('user-1', { hostname: 'example.com' });

    expect(result.token).toMatch(
      /^quacksec-verification=[0-9a-f]{32}$/,
    );
    expect(result.status).toBe(DomainVerificationStatus.PENDING);
    expect(result.instructions.dns?.name).toBe(
      '_quacksec-challenge.example.com',
    );
    expect(result.instructions.file.content).toBe(result.token);
    expect(result.instructions.file.path).toBe(
      '/.well-known/quacksec-verification.txt',
    );
    expect(repository.count).toHaveBeenCalledWith({ where: { userId: 'user-1' } });
  });

  it('rejeita host inválido (IP literal)', async () => {
    await expect(
      service.create('user-1', { hostname: '10.0.0.1' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it.each(['com.br', 'vercel.app', 'onrender.com'])(
    'rejeita apex de sufixo público %s',
    async (hostname) => {
      await expect(
        service.create('user-1', { hostname }),
      ).rejects.toBeInstanceOf(BadRequestException);
    },
  );

  it('aplica MAX_DOMAINS_PER_USER', async () => {
    repository.findOne.mockResolvedValue(null);
    repository.count.mockResolvedValue(5);

    await expect(
      service.create('user-1', { hostname: 'example.com' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('404 para domínio de outro usuário (query escopada por id+userId)', async () => {
    repository.findOne.mockResolvedValue(null);

    await expect(
      service.verify(
        'domain-1',
        'user-2',
        { method: DomainVerificationMethod.FILE },
      ),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(repository.findOne).toHaveBeenCalledWith({
      where: { id: 'domain-1', userId: 'user-2' },
    });
  });

  it('verificação por arquivo bem-sucedida define VERIFIED e expiresAt', async () => {
    const domain = makeDomain({ hostname: 'app.example.com' });
    repository.findOne.mockResolvedValue(domain);
    verification.verify.mockResolvedValue({ verified: true });

    const result = await service.verify(
      'domain-1',
      'user-1',
      { method: DomainVerificationMethod.FILE },
      { requesterIp: '1.2.3.4' },
    );

    expect(verification.verify).toHaveBeenCalledWith(
      expect.objectContaining({ hostname: 'app.example.com' }),
      DomainVerificationMethod.FILE,
      domain.token,
    );
    expect(result.status).toBe(DomainVerificationStatus.VERIFIED);
    expect(result.verifiedAt).toBeInstanceOf(Date);
    expect(result.expiresAt).toBeInstanceOf(Date);
  });

  it('sufixo privado não aceita verificação DNS', async () => {
    repository.findOne.mockResolvedValue(
      makeDomain({ hostname: 'myapp.vercel.app' }),
    );

    await expect(
      service.verify(
        'domain-1',
        'user-1',
        { method: DomainVerificationMethod.DNS },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(verification.verify).not.toHaveBeenCalled();
  });

  it('subdomínio de sufixo privado aceita somente verificação por arquivo', async () => {
    const domain = makeDomain({ hostname: 'myapp.onrender.com' });
    repository.findOne.mockResolvedValue(domain);
    verification.verify.mockResolvedValue({ verified: true });

    const result = await service.verify(
      'domain-1',
      'user-1',
      { method: DomainVerificationMethod.FILE },
    );

    expect(verification.verify).toHaveBeenCalledWith(
      expect.objectContaining({ hostname: 'myapp.onrender.com' }),
      DomainVerificationMethod.FILE,
      domain.token,
    );
    expect(result.status).toBe(DomainVerificationStatus.VERIFIED);
  });

  it('cooldown entre tentativas responde 429', async () => {
    repository.findOne.mockResolvedValue(
      makeDomain({ lastCheckedAt: new Date() }),
    );

    await expect(
      service.verify(
        'domain-1',
        'user-1',
        { method: DomainVerificationMethod.FILE },
      ),
    ).rejects.toMatchObject({ status: 429 });
  });

  it('uma falha transitória na reverificação não expira o domínio', async () => {
    const domain = makeDomain({
      status: DomainVerificationStatus.VERIFIED,
      method: DomainVerificationMethod.FILE,
      expiresAt: new Date(Date.now() + 86_400_000),
      failureCount: 0,
    });
    verification.verify.mockResolvedValue({
      verified: false,
      error: 'Falha temporária ao consultar o DNS.',
    });

    await service.reverifyDomain(domain as any);

    expect(domain.status).toBe(DomainVerificationStatus.VERIFIED);
    expect(domain.failureCount).toBe(1);
  });

  it('após 2 falhas com expiresAt vencido marca EXPIRED', async () => {
    const domain = makeDomain({
      status: DomainVerificationStatus.VERIFIED,
      method: DomainVerificationMethod.FILE,
      expiresAt: new Date(Date.now() - 1_000),
      failureCount: 1,
    });
    verification.verify.mockResolvedValue({
      verified: false,
      error: 'conteúdo não confere',
    });

    await service.reverifyDomain(domain as any);

    expect(domain.status).toBe(DomainVerificationStatus.EXPIRED);
    expect(domain.failureCount).toBe(2);
  });

  it('reverificação bem-sucedida renova expiresAt', async () => {
    const domain = makeDomain({
      status: DomainVerificationStatus.VERIFIED,
      method: DomainVerificationMethod.FILE,
      expiresAt: new Date(Date.now() + 86_400_000),
      failureCount: 1,
    });
    verification.verify.mockResolvedValue({ verified: true });

    await service.reverifyDomain(domain as any);

    expect(domain.status).toBe(DomainVerificationStatus.VERIFIED);
    expect(domain.failureCount).toBe(0);
    expect(domain.expiresAt!.getTime()).toBeGreaterThan(
      Date.now() + 20 * 86_400_000,
    );
  });
});
