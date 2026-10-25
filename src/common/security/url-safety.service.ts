import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { lookup } from 'dns/promises';
import type { NormalizedTargetUrl } from './target-url.service';

export class UrlValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UrlValidationError';
  }
}

export interface SafeAddress {
  address: string;
  family: number;
}

export type PinnedLookup = (
  hostname: string,
  options: { all?: boolean },
  callback: (
    err: Error | null,
    address?: string | SafeAddress | SafeAddress[],
    family?: number,
  ) => void,
) => void;

@Injectable()
export class UrlSafetyService {
  private readonly logger = new Logger(UrlSafetyService.name);
  private readonly allowPrivateUrls: boolean;

  constructor(private readonly configService: ConfigService) {
    this.allowPrivateUrls =
      this.configService.get<string>('ALLOW_PRIVATE_URLS') === 'true';
  }

  async validate(targetUrl: string): Promise<void> {
    let parsed: URL;
    try {
      parsed = new URL(targetUrl);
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

    if (this.allowPrivateUrls) {
      return;
    }

    await this.resolveSafeAddresses(parsed.hostname);
  }

  /**
   * Valida o hostname da URL JÁ normalizada por TargetUrlService. Não
   * reparseia a string original: a autorização e os scanners compartilham
   * exatamente o mesmo hostname canônico.
   */
  async validateTarget(target: NormalizedTargetUrl): Promise<SafeAddress[]> {
    if (this.allowPrivateUrls) {
      return [];
    }
    return this.resolveSafeAddresses(target.url.hostname);
  }

  /**
   * `lookup` do http/https/axios que devolve APENAS os IPs já validados.
   * Fecha a janela de DNS rebinding entre a validação e a conexão: o socket
   * não faz uma nova resolução DNS.
   */
  pinnedLookup(addresses: SafeAddress[]): PinnedLookup {
    const first = addresses[0];
    return (_hostname, options, callback) => {
      if (!first) {
        callback(new Error('Host sem endereço validado.'));
        return;
      }
      if (options?.all) {
        callback(
          null,
          addresses.map((item) => ({
            address: item.address,
            family: item.family,
          })),
        );
        return;
      }
      callback(null, first.address, first.family);
    };
  }

  /**
   * Resolve o host uma única vez e valida TODOS os endereços retornados.
   * Quem for abrir uma conexão deve usar um destes IPs (via `lookup` do
   * http/https), em vez de deixar o socket resolver o DNS de novo — isso
   * fecha a janela de DNS rebinding entre a validação e a conexão.
   */
  async resolveSafeAddresses(hostname: string): Promise<SafeAddress[]> {
    const literal = this.normalizeIpLiteral(hostname);
    if (literal) {
      if (!this.allowPrivateUrls && this.isBlockedAddress(literal)) {
        throw new UrlValidationError(
          'URL bloqueada: o host é um endereço interno/privado (proteção SSRF).',
        );
      }
      return [{ address: literal, family: literal.includes(':') ? 6 : 4 }];
    }

    let records: { address: string; family: number }[];
    try {
      records = await lookup(hostname, { all: true, verbatim: true });
    } catch {
      throw new UrlValidationError(
        'URL inválida: não foi possível resolver o host informado.',
      );
    }

    if (records.length === 0) {
      throw new UrlValidationError(
        'URL inválida: não foi possível resolver o host informado.',
      );
    }

    const normalized = records.map((record) => ({
      record,
      checked: this.normalizeIpLiteral(record.address) ?? record.address,
    }));

    if (!this.allowPrivateUrls) {
      const blocked = normalized.filter(({ checked }) =>
        this.isBlockedAddress(checked),
      );
      if (blocked.length > 0) {
        this.logger.warn(
          `SSRF blocked: ${hostname} resolve para endereço interno/privado (${blocked.map((b) => b.checked).join(', ')})`,
        );
        throw new UrlValidationError(
          'URL bloqueada: o host resolve para um endereço interno/privado (proteção SSRF).',
        );
      }
    }

    return records;
  }

  private normalizeIpLiteral(host: string): string | null {
    let value = host.trim();
    if (value.startsWith('[') && value.endsWith(']')) {
      value = value.slice(1, -1);
    }

    if (!value.includes(':')) {
      return /^\d{1,3}(\.\d{1,3}){3}$/.test(value) ? value : null;
    }

    const dotted = /^::(?:ffff:)?(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(value);
    if (dotted) {
      const parts = dotted[1].split('.').map(Number);
      if (parts.every((part) => part >= 0 && part <= 255)) {
        return dotted[1];
      }
      return value.toLowerCase();
    }

    const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(value);
    if (hex) {
      const high = parseInt(hex[1], 16);
      const low = parseInt(hex[2], 16);
      return `${high >> 8}.${high & 0xff}.${low >> 8}.${low & 0xff}`;
    }

    return value.toLowerCase();
  }

  private isBlockedAddress(address: string): boolean {
    const host = address.replace(/^\[|\]$/g, '');
    if (host.includes(':')) {
      return this.isBlockedIpv6(host.toLowerCase());
    }
    return this.isBlockedIpv4(host);
  }

  private isBlockedIpv4(host: string): boolean {
    const parts = host.split('.').map(Number);
    if (
      parts.length !== 4 ||
      parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)
    ) {
      return true;
    }

    const [a, b] = parts;

    if (a === 10) return true;
    if (a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a === 0) return true;
    if (a === 255) return true;
    if (a === 192 && b === 0) return true;
    if (a === 198 && (b === 18 || b === 19)) return true;

    return false;
  }

  private isBlockedIpv6(host: string): boolean {
    if (host === '::1' || host === '::') return true;

    const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(host);
    if (mapped) {
      return this.isBlockedIpv4(mapped[1]);
    }

    if (host.startsWith('fc') || host.startsWith('fd')) return true;
    if (/^fe[89a-f]/.test(host)) return true;

    return false;
  }
}
