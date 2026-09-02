import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { lookup } from 'dns/promises';

export class UrlValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UrlValidationError';
  }
}

@Injectable()
export class UrlSafetyService {
  private readonly logger = new Logger(UrlSafetyService.name);
  private readonly allowPrivateUrls: boolean;

  constructor(private readonly configService: ConfigService) {
    this.allowPrivateUrls =
      configService.get<string>('ALLOW_PRIVATE_URLS') === 'true';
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

    const ip = await this.resolveHost(parsed.hostname);

    if (!this.allowPrivateUrls && this.isBlockedAddress(ip)) {
      this.logger.warn(
        `SSRF blocked: ${targetUrl} resolves to blocked address ${ip}`,
      );
      throw new UrlValidationError(
        'URL bloqueada: o host resolve para um endereço interno/privado (proteção SSRF).',
      );
    }
  }

  private async resolveHost(hostname: string): Promise<string> {
    if (this.isIpLiteral(hostname)) {
      return hostname;
    }

    try {
      const { address } = await lookup(hostname, { family: 4 });
      return address;
    } catch {
      throw new UrlValidationError(
        'URL inválida: não foi possível resolver o host informado.',
      );
    }
  }

  private isIpLiteral(host: string): boolean {
    if (host.startsWith('[') && host.endsWith(']')) {
      return true;
    }
    return /^\d{1,3}(\.\d{1,3}){3}$/.test(host);
  }

  private isBlockedAddress(address: string): boolean {
    const host = address.replace(/^\[|\]$/g, '');

    if (host === '::1' || host === '0.0.0.0') {
      return true;
    }

    if (host.includes(':')) {
      const lower = host.toLowerCase();
      if (lower.startsWith('fc') || lower.startsWith('fd')) return true;
      if (lower.startsWith('fe8')) return true;
      return false;
    }

    const parts = host.split('.').map(Number);
    if (parts.length !== 4 || parts.some((p) => p < 0 || p > 255)) {
      return false;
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
}
