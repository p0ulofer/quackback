import {
  TargetUrlService,
} from './target-url.service';
import { UrlValidationError } from './url-safety.service';

describe('TargetUrlService — parsing canônico do alvo', () => {
  const service = new TargetUrlService();

  const accepted: Array<{
    input: string;
    hostname: string;
    href?: string;
    protocol?: string;
    port?: string;
  }> = [
    {
      input: 'verificado.com',
      hostname: 'verificado.com',
      href: 'http://verificado.com/',
      protocol: 'http:',
    },
    {
      input: 'VERIFICADO.com',
      hostname: 'verificado.com',
      href: 'http://verificado.com/',
    },
    {
      input: 'verificado.com.',
      hostname: 'verificado.com',
      href: 'http://verificado.com/',
    },
    {
      input: 'verificado.com:443',
      hostname: 'verificado.com',
      href: 'http://verificado.com:443/',
      port: '443',
    },
    {
      input: 'https://verificado.com/path',
      hostname: 'verificado.com',
      href: 'https://verificado.com/path',
      protocol: 'https:',
    },
    {
      input: 'https://verificado.com:443/path',
      hostname: 'verificado.com',
      href: 'https://verificado.com/path',
    },
    {
      input: 'https://bücher.de/x',
      hostname: 'xn--bcher-kva.de',
      href: 'https://xn--bcher-kva.de/x',
    },
    {
      input: 'https://xn--bcher-kva.de/x',
      hostname: 'xn--bcher-kva.de',
      href: 'https://xn--bcher-kva.de/x',
    },
  ];

  it.each(accepted)(
    'normaliza $input para host $hostname',
    ({ input, hostname, href, protocol, port }) => {
      const target = service.normalize(input);
      expect(target.hostname).toBe(hostname);
      expect(target.url.hostname).toBe(hostname);
      if (href) expect(target.href).toBe(href);
      if (protocol) expect(target.protocol).toBe(protocol);
      if (port !== undefined) expect(target.port).toBe(port);
    },
  );

  const rejected: Array<[string, string]> = [
    ['https://evil.com%2everificado.com', 'percent-encoding'],
    ['https://evil.com\\@verificado.com', 'barra invertida'],
    ['https://evil.com\t@verificado.com', 'espaços/controles'],
    ['https://evil.com。verificado.com', 'separador de domínio Unicode'],
    ['https://verificado.com@evil.com', 'credenciais'],
    ['file:///etc/passwd', 'apenas os protocolos http e https'],
    ['ftp://verificado.com', 'apenas os protocolos http e https'],
    ['gopher://verificado.com', 'apenas os protocolos http e https'],
    ['data:text/html,x', 'apenas os protocolos http e https'],
    ['javascript:alert(1)', 'apenas os protocolos http e https'],
    ['https://', 'URL inválida'],
  ];

  it.each(rejected)('rejeita %s (%s)', (input, reason) => {
    expect(() => service.normalize(input)).toThrow(UrlValidationError);
    expect(() => service.normalize(input)).toThrow(reason);
  });

  it('preserva path/query e remove apenas o fragmento', () => {
    const target = service.normalize(
      'https://VERIFICADO.com./a/b?x=1#@evil.com',
    );
    expect(target.hostname).toBe('verificado.com');
    expect(target.href).toBe('https://verificado.com/a/b?x=1');
  });
});
