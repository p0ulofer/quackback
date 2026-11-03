import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as dns from 'dns';
import disposableDomains from 'disposable-email-domains';

const INVALID_DOMAIN_MESSAGE =
  'Domínio de e-mail inválido ou sem registro MX. Use um e-mail que possa receber mensagens.';
const DISPOSABLE_MESSAGE =
  'E-mails descartáveis não são permitidos. Use um e-mail permanente.';

/**
 * Validação complementar do e-mail de cadastro:
 * 1. normalização (trim + minúsculas);
 * 2. bloqueio de domínios descartáveis;
 * 3. existência de registro MX.
 *
 * A checagem de MX pode ser desligada com EMAIL_VERIFICATION_MX_CHECK=false
 * (útil em ambientes de teste sem DNS).
 */
@Injectable()
export class EmailValidationService {
  private readonly logger = new Logger(EmailValidationService.name);
  private readonly disposable: Set<string>;

  constructor(private readonly config: ConfigService) {
    this.disposable = new Set(
      disposableDomains.map((domain) => domain.toLowerCase()),
    );
  }

  normalize(email: string): string {
    return email.trim().toLowerCase();
  }

  isDisposable(email: string): boolean {
    const domain = this.domainOf(this.normalize(email));
    if (!domain) return false;

    let current = domain;
    while (current.includes('.')) {
      if (this.disposable.has(current)) return true;
      current = current.slice(current.indexOf('.') + 1);
    }
    return this.disposable.has(current);
  }

  async assertDeliverable(email: string): Promise<string> {
    const normalized = this.normalize(email);
    const domain = this.domainOf(normalized);

    if (!domain || !domain.includes('.')) {
      throw new BadRequestException(INVALID_DOMAIN_MESSAGE);
    }

    if (this.isDisposable(normalized)) {
      throw new BadRequestException(DISPOSABLE_MESSAGE);
    }

    if (this.config.get<string>('EMAIL_VERIFICATION_MX_CHECK') === 'false') {
      return normalized;
    }

    let records: dns.MxRecord[];
    try {
      records = await dns.promises.resolveMx(domain);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENODATA' || code === 'ENOTFOUND' || code === 'ESERVFAIL') {
        throw new BadRequestException(INVALID_DOMAIN_MESSAGE);
      }
      this.logger.warn(
        `Falha ao consultar MX de ${domain}: ${(error as Error).message}`,
      );
      throw new BadRequestException(INVALID_DOMAIN_MESSAGE);
    }

    if (!records || records.length === 0) {
      throw new BadRequestException(INVALID_DOMAIN_MESSAGE);
    }

    return normalized;
  }

  private domainOf(email: string): string {
    const at = email.lastIndexOf('@');
    if (at <= 0 || at === email.length - 1) return '';
    return email.slice(at + 1).replace(/\.$/, '');
  }
}
