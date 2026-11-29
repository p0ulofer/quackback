import {
  DomainHostService,
  InvalidDomainHostError,
} from './domain-host.service';

describe('DomainHostService', () => {
  const service = new DomainHostService();

  it('normaliza maiúsculas, credenciais, porta, path e ponto final', () => {
    const result = service.normalize(
      'HTTPS://user:pass@Example.COM.:8443/admin?x=1',
    );
    expect(result.hostname).toBe('example.com');
  });

  it('converte IDN para punycode', () => {
    expect(service.normalize('münich.de').hostname).toBe('xn--mnich-kva.de');
  });

  it('rejeita IP literal IPv4 e IPv6', () => {
    expect(() => service.normalize('127.0.0.1')).toThrow(
      InvalidDomainHostError,
    );
    expect(() => service.normalize('[::1]')).toThrow(InvalidDomainHostError);
  });

  it('rejeita localhost e subdomínio de localhost', () => {
    expect(() => service.normalize('localhost')).toThrow(
      InvalidDomainHostError,
    );
    expect(() => service.normalize('app.localhost')).toThrow(
      InvalidDomainHostError,
    );
  });

  it('rejeita sufixos públicos ICANN e privados', () => {
    expect(() => service.normalize('com')).toThrow(InvalidDomainHostError);
    expect(() => service.normalize('com.br')).toThrow(InvalidDomainHostError);
    expect(() => service.normalize('vercel.app')).toThrow(
      InvalidDomainHostError,
    );
    expect(() => service.normalize('onrender.com')).toThrow(
      InvalidDomainHostError,
    );
  });

  it('marca host sob sufixo privado para permitir apenas verificação por arquivo', () => {
    const host = service.normalize('myapp.vercel.app');
    expect(host.hostname).toBe('myapp.vercel.app');
    expect(host.isPrivateSuffix).toBe(true);
    expect(host.registrableDomain).toBe('myapp.vercel.app');

    const onrender = service.normalize('myapp.onrender.com');
    expect(onrender.isPrivateSuffix).toBe(true);
  });

  it('não trata sufixo ICANN (com.br) como privado', () => {
    const host = service.normalize('app.example.com.br');
    expect(host.hostname).toBe('app.example.com.br');
    expect(host.registrableDomain).toBe('example.com.br');
    expect(host.isPrivateSuffix).toBe(false);
  });

  it('cobertura: domínio verificado cobre subdomínios, não o contrário', () => {
    expect(service.isCoveredBy('app.example.com', 'example.com')).toBe(true);
    expect(service.isCoveredBy('deep.app.example.com', 'example.com')).toBe(
      true,
    );
    expect(service.isCoveredBy('example.com', 'app.example.com')).toBe(false);
    expect(service.isCoveredBy('evil-example.com', 'example.com')).toBe(false);
  });

  it('parseia DEMO_TARGETS como hosts exatos (aceita URL)', () => {
    const targets = service.parseDemoTargets(
      'demo.example.com, https://outro.example.com/path, invalido com espaco',
    );
    expect([...targets]).toEqual(['demo.example.com', 'outro.example.com']);
  });
});
