import { Injectable } from '@nestjs/common';
import { isIP } from 'net';
import { domainToASCII } from 'url';
import { parse as parseDomain } from 'tldts';

export interface NormalizedDomainHost {
  /** Host ASCII/minúsculo, sem porta, credenciais, path ou ponto final. */
  hostname: string;
  /** Domínio registrável (ex.: app.example.com -> example.com). */
  registrableDomain: string | null;
  publicSuffix: string | null;
  /**
   * true quando o host está sob um sufixo privado da PSL (vercel.app,
   * onrender.com, github.io, ...). Nesses casos o DNS não prova posse do
   * apex (o sufixo é compartilhado), então só a verificação por arquivo vale.
   */
  isPrivateSuffix: boolean;
}

export class InvalidDomainHostError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidDomainHostError';
  }
}

/**
 * Normaliza hosts e aplica as regras de domínio aceitáveis para verificação:
 * IP literal, localhost e sufixos públicos (ICANN ou privados) são rejeitados.
 */
@Injectable()
export class DomainHostService {
  normalize(input: string): NormalizedDomainHost {
    const raw = (input ?? '').trim();
    if (!raw) {
      throw new InvalidDomainHostError('Informe um hostname.');
    }

    if (/\s/.test(raw)) {
      throw new InvalidDomainHostError('Hostname não pode conter espaços.');
    }

    let parsed: URL;
    try {
      const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw)
        ? raw
        : `http://${raw.replace(/^\/\//, '')}`;
      parsed = new URL(withScheme);
    } catch {
      throw new InvalidDomainHostError('Hostname inválido.');
    }

    const hostname = this.normalizeHostname(parsed.hostname);
    this.assertNotIpLiteral(hostname);
    this.assertNotLocalhost(hostname);

    const tld = parseDomain(hostname, { allowPrivateDomains: true });
    if (!tld.domain) {
      throw new InvalidDomainHostError(
        'O hostname informado é um sufixo público e não pode ser verificado. Informe um domínio registrável (ex.: exemplo.com).',
      );
    }

    return {
      hostname,
      registrableDomain: tld.domain,
      publicSuffix: tld.publicSuffix ?? null,
      isPrivateSuffix: tld.isPrivate === true,
    };
  }

  /**
   * Extrai o host de uma URL de alvo para comparação de cobertura. Não aplica
   * regra de sufixo público: a autorização apenas verifica se o host está
   * coberto por um domínio verificado (IP literal nunca estará).
   */
  hostnameFromUrl(targetUrl: string): string {
    let parsed: URL;
    try {
      parsed = new URL(targetUrl);
    } catch {
      throw new InvalidDomainHostError('URL do alvo inválida.');
    }
    return this.normalizeHostname(parsed.hostname);
  }

  /** Normaliza um host para comparação (sem validar PSL). */
  normalizeHostname(input: string): string {
    let value = (input ?? '').trim().toLowerCase();
    if (value.startsWith('[') && value.endsWith(']')) {
      value = value.slice(1, -1);
    }
    value = value.replace(/\.+$/, '');

    const ascii = domainToASCII(value);
    if (!ascii) {
      throw new InvalidDomainHostError('Hostname inválido.');
    }
    const normalized = ascii.toLowerCase().replace(/\.+$/, '');

    if (
      !normalized ||
      normalized.length > 253 ||
      normalized.startsWith('.') ||
      normalized.includes('..') ||
      !/^[a-z0-9.-]+$/.test(normalized)
    ) {
      throw new InvalidDomainHostError('Hostname inválido.');
    }

    for (const label of normalized.split('.')) {
      if (
        label.length === 0 ||
        label.length > 63 ||
        label.startsWith('-') ||
        label.endsWith('-')
      ) {
        throw new InvalidDomainHostError('Hostname inválido.');
      }
    }

    return normalized;
  }

  /**
   * O host do alvo está coberto por `verifiedHost`? Igual ou subdomínio.
   * Ex.: app.example.com é coberto por example.com.
   */
  isCoveredBy(targetHostname: string, verifiedHostname: string): boolean {
    try {
      const target = this.normalizeHostname(targetHostname);
      const verified = this.normalizeHostname(verifiedHostname);
      return target === verified || target.endsWith(`.${verified}`);
    } catch {
      // IP literal, host inválido etc. nunca é coberto por um domínio.
      return false;
    }
  }

  /** Converte DEMO_TARGETS (hosts ou URLs separados por vírgula) em um set. */
  parseDemoTargets(raw: string | undefined): Set<string> {
    const result = new Set<string>();
    for (const entry of (raw ?? '').split(',')) {
      const value = entry.trim();
      if (!value) continue;
      try {
        const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(value)
          ? value
          : `http://${value.replace(/^\/\//, '')}`;
        result.add(this.hostnameFromUrl(withScheme));
      } catch {
        // Entrada inválida em DEMO_TARGETS é ignorada (e não libera nada).
      }
    }
    return result;
  }

  private assertNotIpLiteral(hostname: string): void {
    if (isIP(hostname) !== 0) {
      throw new InvalidDomainHostError(
        'IP literal não é aceito para verificação de propriedade.',
      );
    }
  }

  private assertNotLocalhost(hostname: string): void {
    if (hostname === 'localhost' || hostname.endsWith('.localhost')) {
      throw new InvalidDomainHostError('localhost não é aceito.');
    }
  }
}
