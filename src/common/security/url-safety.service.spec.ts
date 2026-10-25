import { UrlSafetyService, UrlValidationError } from './url-safety.service';

describe('UrlSafetyService (SSRF)', () => {
  const build = (env: Record<string, string> = {}) =>
    new UrlSafetyService({
      get: jest.fn((key: string) => env[key]),
    } as any);

  it('rejeita IP literal interno', async () => {
    const service = build();
    await expect(service.validate('http://127.0.0.1')).rejects.toBeInstanceOf(
      UrlValidationError,
    );
  });

  it('rejeita host que resolve para IP interno (localhost)', async () => {
    const service = build();
    await expect(service.validate('http://localhost')).rejects.toBeInstanceOf(
      UrlValidationError,
    );
  });

  it('resolve e devolve os IPs validados para a conexão', async () => {
    const service = build({ ALLOW_PRIVATE_URLS: 'true' });
    const addresses = await service.resolveSafeAddresses('localhost');
    expect(addresses.length).toBeGreaterThan(0);
  });

  it('ALLOW_PRIVATE_URLS=true permite uso local explícito', async () => {
    const service = build({ ALLOW_PRIVATE_URLS: 'true' });
    await expect(service.validate('http://127.0.0.1')).resolves.toBeUndefined();
  });
});
