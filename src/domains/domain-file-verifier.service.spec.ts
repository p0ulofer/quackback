import { createServer, Server } from 'http';
import { AddressInfo } from 'net';
import { DomainFileVerifierService } from './domain-file-verifier.service';

// Cada verificação tenta HTTPS (porta 1, recusada) antes de cair para HTTP.
// Em máquinas com resolução/connect mais lenta, o caso pode passar de 5s.
jest.setTimeout(20_000);

describe('DomainFileVerifierService (integração HTTP local)', () => {
  const token = 'quacksec-verification=cccccccccccccccccccccccccccccccc';
  let server: Server;
  let port: number;
  let mode:
    'ok' | 'mismatch' | 'redirect-other' | 'redirect-same' | 'large' | 'slow';
  let service: DomainFileVerifierService;

  beforeAll(async () => {
    server = createServer((req, res) => {
      switch (mode) {
        case 'ok':
          res.writeHead(200, { 'Content-Type': 'text/plain' });
          res.end(`${token}\n`);
          return;
        case 'mismatch':
          res.writeHead(200, { 'Content-Type': 'text/plain' });
          res.end('outro-conteudo');
          return;
        case 'redirect-other':
          res.writeHead(302, { Location: 'http://evil.example/steal' });
          res.end();
          return;
        case 'redirect-same':
          res.writeHead(302, {
            Location: '/.well-known/quacksec-verification.txt',
          });
          res.end();
          return;
        case 'large':
          res.writeHead(200, { 'Content-Type': 'text/plain' });
          res.end('x'.repeat(5_000));
          return;
        case 'slow':
          // Nunca responde: o verifier deve abortar em 5s.
          return;
        default:
          res.writeHead(500);
          res.end();
      }
    });

    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    port = (server.address() as AddressInfo).port;

    service = new DomainFileVerifierService({
      resolveSafeAddresses: jest
        .fn()
        .mockResolvedValue([{ address: '127.0.0.1', family: 4 }]),
    } as any);
    // Produção usa 443/80; no teste apontamos para o servidor local efêmero.
    (service as any).ports = { 'https:': 1, 'http:': port };
  });

  afterAll(async () => {
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  beforeEach(() => {
    mode = 'ok';
  });

  it('aceita arquivo com o token exato (trim)', async () => {
    await expect(service.verify('verify.test', token)).resolves.toEqual({
      verified: true,
    });
  });

  it('rejeita conteúdo diferente do token', async () => {
    mode = 'mismatch';
    const result = await service.verify('verify.test', token);
    expect(result.verified).toBe(false);
  });

  it('falha em redirect para outro host (não segue)', async () => {
    mode = 'redirect-other';
    const result = await service.verify('verify.test', token);
    expect(result.verified).toBe(false);
    expect(result.error).toContain('outro host');
  });

  it('segue redirect no mesmo host', async () => {
    mode = 'redirect-same';
    const result = await service.verify('verify.test', token);
    expect(result.verified).toBe(false); // loop no mesmo path: excede redirects
    expect(result.error).toBeDefined();
  });

  it('rejeita arquivo maior que 4 KB abortando o stream', async () => {
    mode = 'large';
    const result = await service.verify('verify.test', token);
    expect(result.verified).toBe(false);
    expect(result.error).toContain('4 KB');
  });

  it('falha por timeout curto (5s) em servidor lento', async () => {
    mode = 'slow';
    const result = await service.verify('verify.test', token);
    expect(result.verified).toBe(false);
    expect(result.error?.toLowerCase()).toContain('timeout');
  }, 15_000);
});
