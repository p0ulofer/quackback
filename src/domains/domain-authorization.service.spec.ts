import { ConfigService } from '@nestjs/config';
import { ForbiddenException } from '@nestjs/common';
import { DomainAuthorizationService } from './domain-authorization.service';
import { DomainHostService } from './domain-host.service';
import {
  DomainVerificationMethod,
  DomainVerificationStatus,
} from './domain-verification.enums';
import { TargetUrlService } from '../common/security/target-url.service';

describe('DomainAuthorizationService', () => {
  const hosts = new DomainHostService();
  const targets = new TargetUrlService();
  let repository: { find: jest.Mock };
  let emailVerification: { assertVerified: jest.Mock };
  let service: DomainAuthorizationService;

  const verified = (
    hostname: string,
    overrides: Record<string, unknown> = {},
  ) => ({
    id: `id-${hostname}`,
    userId: 'user-1',
    hostname,
    method: DomainVerificationMethod.DNS,
    status: DomainVerificationStatus.VERIFIED,
    expiresAt: new Date(Date.now() + 86_400_000),
    ...overrides,
  });

  const authorize = (input: string, userId = 'user-1') =>
    service.assertCanScan(userId, targets.normalize(input), '1.2.3.4');

  beforeEach(() => {
    repository = { find: jest.fn().mockResolvedValue([]) };
    emailVerification = {
      assertVerified: jest.fn().mockResolvedValue(undefined),
    };
    const config = {
      get: jest.fn((key: string) =>
        key === 'DEMO_TARGETS' ? 'demo.example.com' : undefined,
      ),
    } as unknown as ConfigService;
    service = new DomainAuthorizationService(
      repository as any,
      hosts,
      config,
      emailVerification as any,
    );
  });

  const accepted = [
    'verificado.com',
    'VERIFICADO.com',
    'verificado.com.',
    'verificado.com:443',
    'https://verificado.com/path',
  ];

  it.each(accepted)('aceita host exato %s', async (input) => {
    repository.find.mockResolvedValue([verified('verificado.com')]);
    await expect(authorize(input)).resolves.toBeUndefined();
  });

  it('aceita subdomínio quando o apex foi verificado por DNS', async () => {
    repository.find.mockResolvedValue([verified('verificado.com')]);
    await expect(authorize('sub.verificado.com')).resolves.toBeUndefined();
  });

  it('aceita punycode e Unicode do mesmo IDN', async () => {
    repository.find.mockResolvedValue([verified('xn--bcher-kva.de')]);
    await expect(authorize('https://bücher.de/x')).resolves.toBeUndefined();
    await expect(
      authorize('https://xn--bcher-kva.de/x'),
    ).resolves.toBeUndefined();
  });

  const rejectedHosts = [
    'notverificado.com',
    'verificado.com.evil.com',
    'evil.com/verificado.com',
    'https://verificado.com@evil.com',
    'https://evil.com\\@verificado.com',
    'https://evil.com#@verificado.com',
    'https://evil.com%2everificado.com',
  ];

  it.each(rejectedHosts)('recusa %s', async (input) => {
    repository.find.mockResolvedValue([verified('verificado.com')]);

    let target;
    try {
      target = targets.normalize(input);
    } catch {
      // Rejeitado antes da autorização, no parsing canônico.
      return;
    }

    await expect(
      service.assertCanScan('user-1', target, '1.2.3.4'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('não aceita subdomínio quando só o apex foi verificado por arquivo', async () => {
    repository.find.mockResolvedValue([
      verified('verificado.com', { method: DomainVerificationMethod.FILE }),
    ]);

    await expect(authorize('sub.verificado.com')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(authorize('www.verificado.com')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('aceita subdomínio verificado por arquivo no próprio host', async () => {
    repository.find.mockResolvedValue([
      verified('sub.verificado.com', {
        method: DomainVerificationMethod.FILE,
      }),
    ]);

    await expect(authorize('sub.verificado.com')).resolves.toBeUndefined();
    await expect(authorize('outro.verificado.com')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it.each([
    '127.0.0.1',
    '127.1',
    '2130706433',
    '0x7f.0.0.1',
    '0177.0.0.1',
    '[::1]',
    '[::ffff:127.0.0.1]',
    'localhost',
    'localhost.',
    'foo.localhost',
    '169.254.169.254',
  ])('não autoriza IP/host proibido %s por match de domínio', async (input) => {
    repository.find.mockResolvedValue([verified('verificado.com')]);
    await expect(authorize(input)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('bloqueia host sem domínio verificado (403 com mensagem clara)', async () => {
    await expect(
      authorize('https://nao-verificado.example.com'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('domínio expirado não autoriza mesmo que o banco devolva a linha', async () => {
    repository.find.mockResolvedValue([
      verified('verificado.com', { expiresAt: new Date(Date.now() - 1000) }),
    ]);

    await expect(authorize('sub.verificado.com')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('domínio de outro usuário não vaza: query é escopada por userId', async () => {
    repository.find.mockResolvedValue([]);

    await expect(
      authorize('https://verificado.com', 'user-2'),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(repository.find).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ userId: 'user-2' }),
      }),
    );
  });

  it('DEMO_TARGETS libera somente o host listado', async () => {
    await expect(
      authorize('https://demo.example.com'),
    ).resolves.toBeUndefined();

    await expect(
      authorize('https://sub.demo.example.com'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('usa exatamente o hostname normalizado do alvo na decisão', async () => {
    repository.find.mockResolvedValue([verified('verificado.com')]);
    const target = targets.normalize('https://VERIFICADO.com.:443/path');

    await service.assertCanScan('user-1', target, '1.2.3.4');

    expect(target.hostname).toBe('verificado.com');
    expect(repository.find).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ userId: 'user-1' }),
      }),
    );
  });

  it('bloqueia usuário com e-mail não verificado mesmo em DEMO_TARGETS', async () => {
    emailVerification.assertVerified.mockRejectedValue(
      new ForbiddenException('EMAIL_NOT_VERIFIED'),
    );

    await expect(
      service.assertCanScan(
        'user-1',
        targets.normalize('https://demo.example.com'),
        '1.2.3.4',
      ),
    ).rejects.toThrow('EMAIL_NOT_VERIFIED');

    expect(repository.find).not.toHaveBeenCalled();
  });

  it('bloqueia usuário com e-mail não verificado antes de consultar domínios', async () => {
    emailVerification.assertVerified.mockRejectedValue(
      new ForbiddenException('EMAIL_NOT_VERIFIED'),
    );

    await expect(authorize('https://verificado.com')).rejects.toBeInstanceOf(
      ForbiddenException,
    );

    expect(repository.find).not.toHaveBeenCalled();
  });
});
