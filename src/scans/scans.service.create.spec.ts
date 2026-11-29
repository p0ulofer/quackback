import { ForbiddenException } from '@nestjs/common';
import { ScansService } from './scans.service';
import { ScanStatus } from '../common/enums';
import { TargetUrlService } from '../common/security/target-url.service';

describe('ScansService.create — autorização de domínio', () => {
  let repository: { save: jest.Mock };
  let queue: { add: jest.Mock };
  let urlSafety: { validate: jest.Mock; validateTarget: jest.Mock };
  let cancellation: Record<string, jest.Mock>;
  let domainAuthorization: { assertCanScan: jest.Mock };
  let service: ScansService;
  const targetUrls = new TargetUrlService();

  beforeEach(() => {
    repository = {
      save: jest.fn(async (scan) => ({ ...scan, id: 'scan-1' })),
    };
    queue = { add: jest.fn().mockResolvedValue(undefined) };
    urlSafety = {
      validate: jest.fn().mockResolvedValue(undefined),
      validateTarget: jest.fn().mockResolvedValue([]),
    };
    cancellation = {};
    domainAuthorization = {
      assertCanScan: jest.fn().mockResolvedValue(undefined),
    };

    service = new ScansService(
      repository as any,
      queue as any,
      urlSafety as any,
      targetUrls,
      cancellation as any,
      { get: jest.fn() } as any,
      domainAuthorization as any,
    );
  });

  it('scan em domínio não verificado → 403 e job não é enfileirado', async () => {
    domainAuthorization.assertCanScan.mockRejectedValue(
      new ForbiddenException(
        'O host "nao-verificado.example.com" não está autorizado.',
      ),
    );

    await expect(
      service.create(
        'user-1',
        { targetUrl: 'https://nao-verificado.example.com' },
        '1.2.3.4',
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(repository.save).not.toHaveBeenCalled();
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('scan em domínio verificado é criado com userId no job', async () => {
    const scan = await service.create(
      'user-1',
      { targetUrl: 'https://app.example.com' },
      '1.2.3.4',
    );

    expect(scan.status).toBe(ScanStatus.PENDING);
    expect(queue.add).toHaveBeenCalledWith(
      'run-scan',
      expect.objectContaining({
        scanId: 'scan-1',
        userId: 'user-1',
        targetUrl: 'https://app.example.com/',
      }),
      expect.any(Object),
    );
  });

  it('persiste e enfileira a MESMA URL canônica usada na autorização', async () => {
    const scan = await service.create(
      'user-1',
      { targetUrl: 'https://APP.example.com./path?x=1#frag' },
      '1.2.3.4',
    );

    expect(scan.targetUrl).toBe('https://app.example.com/path?x=1');
    expect(domainAuthorization.assertCanScan).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({
        hostname: 'app.example.com',
        href: 'https://app.example.com/path?x=1',
      }),
      '1.2.3.4',
    );
    expect(queue.add).toHaveBeenCalledWith(
      'run-scan',
      expect.objectContaining({
        targetUrl: 'https://app.example.com/path?x=1',
      }),
      expect.any(Object),
    );
  });

  it('rejeita ambiguidade de parsing antes de autorizar', async () => {
    await expect(
      service.create('user-1', {
        targetUrl: 'https://evil.com%2everificado.com',
      }),
    ).rejects.toThrow('percent-encoding');

    expect(domainAuthorization.assertCanScan).not.toHaveBeenCalled();
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('rejeita esquema não http(s) antes de autorizar', async () => {
    await expect(
      service.create('user-1', { targetUrl: 'gopher://verificado.com' }),
    ).rejects.toThrow('apenas os protocolos http e https');

    expect(domainAuthorization.assertCanScan).not.toHaveBeenCalled();
  });
});
