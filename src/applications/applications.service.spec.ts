import { ForbiddenException } from '@nestjs/common';
import { ApplicationsService } from './applications.service';
import { TargetUrlService } from '../common/security/target-url.service';
import { UrlSafetyService } from '../common/security/url-safety.service';

describe('ApplicationsService.update', () => {
  let applicationRepository: {
    findOne: jest.Mock;
    save: jest.Mock;
  };
  let scanRepository: { createQueryBuilder: jest.Mock };
  let domainAuthorization: { assertCanScan: jest.Mock };
  let urlSafety: { validateTarget: jest.Mock };
  let service: ApplicationsService;
  const targetUrls = new TargetUrlService();

  beforeEach(() => {
    const application = {
      id: 'app-1',
      userId: 'user-1',
      name: 'App',
      url: 'https://example.com',
      description: null,
      isActive: true,
    };
    applicationRepository = {
      findOne: jest.fn().mockResolvedValue(application),
      save: jest.fn(async (value) => value),
    };
    scanRepository = { createQueryBuilder: jest.fn() };
    domainAuthorization = {
      assertCanScan: jest.fn().mockResolvedValue(undefined),
    };
    urlSafety = { validateTarget: jest.fn().mockResolvedValue([]) };
    service = new ApplicationsService(
      applicationRepository as any,
      scanRepository as any,
      domainAuthorization as any,
      targetUrls,
      urlSafety as unknown as UrlSafetyService,
    );
  });

  it('bloqueia PATCH que troca a URL para host não verificado', async () => {
    domainAuthorization.assertCanScan.mockRejectedValue(
      new ForbiddenException('host não autorizado'),
    );

    await expect(
      service.update(
        'app-1',
        'user-1',
        { url: 'https://nao-verificado.example.com' },
        '1.2.3.4',
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(domainAuthorization.assertCanScan).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ hostname: 'nao-verificado.example.com' }),
      '1.2.3.4',
    );
    expect(applicationRepository.save).not.toHaveBeenCalled();
  });

  it('PATCH que mantém a URL não revalida autorização', async () => {
    await service.update('app-1', 'user-1', { name: 'Novo nome' });

    expect(domainAuthorization.assertCanScan).not.toHaveBeenCalled();
    expect(applicationRepository.save).toHaveBeenCalled();
  });

  it('PATCH com URL verificada é permitido e grava a forma canônica', async () => {
    const result = await service.update(
      'app-1',
      'user-1',
      { url: 'https://APP.example.com./path' },
      '1.2.3.4',
    );

    expect(domainAuthorization.assertCanScan).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ hostname: 'app.example.com' }),
      '1.2.3.4',
    );
    expect(result.url).toBe('https://app.example.com/path');
  });

  it('PATCH rejeita URL com esquema não http(s) antes de autorizar', async () => {
    await expect(
      service.update('app-1', 'user-1', { url: 'file:///etc/passwd' }),
    ).rejects.toThrow('apenas os protocolos http e https');

    expect(domainAuthorization.assertCanScan).not.toHaveBeenCalled();
    expect(applicationRepository.save).not.toHaveBeenCalled();
  });
});
