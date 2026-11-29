import { Injectable, Logger } from '@nestjs/common';
import { resolveTxt } from 'dns/promises';
import { NormalizedDomainHost } from './domain-host.service';

export interface VerificationResult {
  verified: boolean;
  error?: string;
}

/** Códigos de DNS que significam "não há registro" (não são falha de rede). */
const NO_RECORD_CODES = new Set([
  'ENODATA',
  'ENOTFOUND',
  'ENOTIMP',
  'NXDOMAIN',
]);

@Injectable()
export class DomainDnsVerifierService {
  private readonly logger = new Logger(DomainDnsVerifierService.name);

  /**
   * Procura o token nos TXT de `_quacksec-challenge.<host>` e do apex
   * (domínio registrável). O apex permite provar um subdomínio publicando o
   * TXT uma única vez no domínio principal.
   */
  async verify(
    domain: NormalizedDomainHost,
    token: string,
  ): Promise<VerificationResult> {
    if (domain.isPrivateSuffix) {
      return {
        verified: false,
        error:
          'DNS não é aceito em sufixo privado (ex.: vercel.app/onrender.com); use a verificação por arquivo.',
      };
    }

    const names = this.challengeNames(domain);
    const expected = token.trim();
    let transientError: string | null = null;

    for (const name of names) {
      try {
        const records = await resolveTxt(name);
        // TXT pode vir dividido em chunks de 255 bytes: juntar antes de
        // comparar. Verificamos TODOS os registros retornados.
        const matched = records.some(
          (chunks) => chunks.join('').trim() === expected,
        );
        if (matched) {
          return { verified: true };
        }
      } catch (error) {
        const code = (error as NodeJS.ErrnoException)?.code;
        if (!code || !NO_RECORD_CODES.has(code)) {
          transientError =
            'Falha temporária ao consultar o DNS. Tente novamente.';
          this.logger.warn(
            `DNS TXT lookup falhou para ${name}: ${code ?? 'erro desconhecido'}`,
          );
        }
      }
    }

    return {
      verified: false,
      error:
        transientError ??
        `Nenhum TXT com o token esperado foi encontrado em ${names.join(
          ' ou ',
        )}.`,
    };
  }

  private challengeNames(domain: NormalizedDomainHost): string[] {
    const hosts = [domain.hostname];
    if (
      domain.registrableDomain &&
      domain.registrableDomain !== domain.hostname
    ) {
      hosts.push(domain.registrableDomain);
    }
    return [...new Set(hosts)].map(
      (hostname) => `_quacksec-challenge.${hostname}`,
    );
  }
}
