import { Injectable } from '@nestjs/common';
import { isIP } from 'net';
import { domainToASCII } from 'url';
import { UrlValidationError } from './url-safety.service';

/**
 * URL de alvo já normalizada. A MESMA instância (ou seu `href` canônico)
 * deve ser usada pela autorização e pelos scanners: nunca se deve reparsear
 * a string original enviada pelo usuário depois da autorização.
 */
export interface NormalizedTargetUrl {
  url: URL;
  href: string;
  /** Host ASCII/minúsculo, sem colchetes de IPv6 e sem ponto final. */
  hostname: string;
  protocol: 'http:' | 'https:';
  port: string;
}

const SCHEME_WITH_AUTHORITY = /^([a-z][a-z0-9+.-]*):\/\//i;
const SCHEME_LIKE = /^([a-z][a-z0-9+.-]*):/i;

/**
 * Normaliza URLs de scan uma única vez e rejeita ambiguidades de parsing:
 * - só http/https;
 * - sem credenciais, barra invertida ou percent-encoding no authority;
 * - hostname em ASCII/minúsculo, sem ponto final;
 * - portas explícitas só com dígitos.
 *
 * A validação SSRF (DNS/IPs internos) é feita separadamente por
 * UrlSafetyService sobre o hostname desta URL já normalizada.
 */
@Injectable()
export class TargetUrlService {
  normalize(input: string): NormalizedTargetUrl {
    const raw = (input ?? '').trim();
    if (!raw) {
      throw new UrlValidationError('URL inválida: informe um alvo.');
    }

    const withScheme = this.withDefaultScheme(raw);
    const authority = this.extractAuthority(withScheme);

    // O parser WHATWG decodifica %2e no host e transforma \ em /. As duas
    // formas já foram usadas para confundir autorização x scanner; rejeitar
    // no authority elimina a ambiguidade na origem.
    if (authority.includes('\\')) {
      throw new UrlValidationError(
        'URL inválida: barra invertida no host não é permitida.',
      );
    }
    if (authority.includes('%')) {
      throw new UrlValidationError(
        'URL inválida: percent-encoding no host não é permitido.',
      );
    }
    // O parser WHATWG remove tab/CR/LF e converte pontos Unicode (。．｡)
    // em ".". Rejeitar no authority impede que o host autorizado seja
    // diferente do host que o scanner enxerga.
    if (/[\u0000-\u0020\u007f]/.test(authority)) {
      throw new UrlValidationError(
        'URL inválida: espaços/controles no host não são permitidos.',
      );
    }
    if (/[\u3002\uff0e\uff61]/.test(authority)) {
      throw new UrlValidationError(
        'URL inválida: separador de domínio Unicode não é permitido.',
      );
    }

    let parsed: URL;
    try {
      parsed = new URL(withScheme);
    } catch {
      throw new UrlValidationError(
        'URL inválida: não foi possível interpretar a URL fornecida.',
      );
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new UrlValidationError(
        'URL inválida: apenas os protocolos http e https são permitidos.',
      );
    }

    if (parsed.username || parsed.password) {
      throw new UrlValidationError(
        'URL inválida: credenciais embutidas na URL não são permitidas.',
      );
    }

    if (!parsed.hostname) {
      throw new UrlValidationError('URL inválida: host ausente.');
    }

    if (parsed.port && !/^\d+$/.test(parsed.port)) {
      throw new UrlValidationError('URL inválida: porta inválida.');
    }

    const hostname = this.normalizeHostname(parsed.hostname);

    // Reescreve a URL canônica. A partir daqui, `url`, `href` e `hostname`
    // descrevem exatamente o mesmo alvo que será autorizado e escaneado.
    parsed.hostname = isIP(hostname) === 6 ? `[${hostname}]` : hostname;
    parsed.hash = '';

    return {
      url: parsed,
      href: parsed.href,
      hostname,
      protocol: parsed.protocol as 'http:' | 'https:',
      port: parsed.port,
    };
  }

  private withDefaultScheme(raw: string): string {
    if (SCHEME_WITH_AUTHORITY.test(raw)) {
      return raw;
    }

    const schemeLike = SCHEME_LIKE.exec(raw);
    if (schemeLike) {
      const afterColon = raw.slice(schemeLike[0].length);
      // `host:porta` sem esquema é aceito; qualquer outro `esquema:...` é
      // tratado como esquema e só http/https passam.
      if (/^\d+(?:[/?#]|$)/.test(afterColon)) {
        return `http://${raw}`;
      }
      throw new UrlValidationError(
        'URL inválida: apenas os protocolos http e https são permitidos.',
      );
    }

    return `http://${raw.replace(/^\/\//, '')}`;
  }

  private extractAuthority(withScheme: string): string {
    const separator = withScheme.indexOf('://');
    const rest =
      separator >= 0 ? withScheme.slice(separator + 3) : withScheme;
    return rest.split(/[/?#]/, 1)[0] ?? '';
  }

  private normalizeHostname(input: string): string {
    let value = (input ?? '').trim().toLowerCase();
    if (value.startsWith('[') && value.endsWith(']')) {
      value = value.slice(1, -1);
    }
    value = value.replace(/\.+$/, '');

    if (isIP(value) !== 0) {
      return value;
    }

    const ascii = domainToASCII(value);
    if (!ascii) {
      throw new UrlValidationError('URL inválida: hostname inválido.');
    }
    const normalized = ascii.toLowerCase().replace(/\.+$/, '');

    if (
      !normalized ||
      normalized.length > 253 ||
      normalized.startsWith('.') ||
      normalized.includes('..') ||
      !/^[a-z0-9.-]+$/.test(normalized)
    ) {
      throw new UrlValidationError('URL inválida: hostname inválido.');
    }

    for (const label of normalized.split('.')) {
      if (
        label.length === 0 ||
        label.length > 63 ||
        label.startsWith('-') ||
        label.endsWith('-')
      ) {
        throw new UrlValidationError('URL inválida: hostname inválido.');
      }
    }

    return normalized;
  }
}
