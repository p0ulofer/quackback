import { lookup } from 'dns/promises';
import { UrlSafetyService, UrlValidationError } from './url-safety.service';
import { TargetUrlService } from './target-url.service';

jest.mock('dns/promises', () => ({
  lookup: jest.fn(),
}));

const lookupMock = lookup as jest.MockedFunction<typeof lookup>;

describe('UrlSafetyService — IPs proibidos e DNS rebinding', () => {
  const targetUrls = new TargetUrlService();
  const build = (env: Record<string, string> = {}) =>
    new UrlSafetyService({
      get: jest.fn((key: string) => env[key]),
    } as any);

  beforeEach(() => {
    lookupMock.mockReset();
  });

  const forbiddenLiterals = [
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
  ];

  it.each(forbiddenLiterals)(
    'rejeita host proibido %s',
    async (host) => {
      if (host.includes('localhost')) {
        lookupMock.mockResolvedValue([
          { address: '127.0.0.1', family: 4 },
        ] as any);
      }
      const service = build();
      const target = targetUrls.normalize(host);
      await expect(service.validateTarget(target)).rejects.toBeInstanceOf(
        UrlValidationError,
      );
    },
  );

  it('rejeita metadata.google.internal quando resolve para IP interno', async () => {
    lookupMock.mockResolvedValue([
      { address: '169.254.169.254', family: 4 },
    ] as any);
    const service = build();
    const target = targetUrls.normalize('http://metadata.google.internal');

    await expect(service.validateTarget(target)).rejects.toBeInstanceOf(
      UrlValidationError,
    );
    expect(lookupMock).toHaveBeenCalledWith(
      'metadata.google.internal',
      expect.objectContaining({ all: true }),
    );
  });

  it('rejeita host que resolve para IP interno', async () => {
    lookupMock.mockResolvedValue([{ address: '10.0.0.7', family: 4 }] as any);
    const service = build();
    const target = targetUrls.normalize('https://interno.example.com');

    await expect(service.validateTarget(target)).rejects.toBeInstanceOf(
      UrlValidationError,
    );
  });

  it('DNS que muda de IP entre validação e conexão é rejeitado na revalidação', async () => {
    const service = build();
    const target = targetUrls.normalize('https://rebind.example.com');

    lookupMock.mockResolvedValueOnce([
      { address: '93.184.216.34', family: 4 },
    ] as any);
    await expect(service.validateTarget(target)).resolves.toEqual([
      { address: '93.184.216.34', family: 4 },
    ]);

    // Segunda resolução (início do job / antes da conexão) muda para interno.
    lookupMock.mockResolvedValueOnce([
      { address: '127.0.0.1', family: 4 },
    ] as any);
    await expect(service.validateTarget(target)).rejects.toBeInstanceOf(
      UrlValidationError,
    );
  });

  it('pinnedLookup devolve apenas os IPs validados, sem consultar DNS', () => {
    const service = build();
    const addresses = [{ address: '93.184.216.34', family: 4 }];
    const lookup = service.pinnedLookup(addresses);
    const callback = jest.fn();

    lookup('qualquer.example.com', { all: true }, callback);

    expect(callback).toHaveBeenCalledWith(null, [
      { address: '93.184.216.34', family: 4 },
    ]);
    expect(lookupMock).not.toHaveBeenCalled();
  });

  it('valida todos os IPs retornados: um interno no meio bloqueia', async () => {
    lookupMock.mockResolvedValue([
      { address: '93.184.216.34', family: 4 },
      { address: '192.168.1.10', family: 4 },
    ] as any);
    const service = build();
    const target = targetUrls.normalize('https://misto.example.com');

    await expect(service.validateTarget(target)).rejects.toBeInstanceOf(
      UrlValidationError,
    );
  });
});
