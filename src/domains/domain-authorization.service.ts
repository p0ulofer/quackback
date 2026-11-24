import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { MoreThan, Repository } from 'typeorm';
import { DomainVerification } from './domain-verification.entity';
import {
  DomainVerificationMethod,
  DomainVerificationStatus,
} from './domain-verification.enums';
import { DomainHostService } from './domain-host.service';
import type { NormalizedTargetUrl } from '../common/security/target-url.service';
import { EmailVerificationService } from '../email-verification/email-verification.service';

interface AuditFields {
  userId: string;
  hostname: string;
  requesterIp?: string;
  allowed: boolean;
  reason: string;
}

/**
 * Único ponto de decisão de autorização de scan. O host do alvo precisa:
 * - constar em DEMO_TARGETS (lista exata), OU
 * - ser exatamente um DomainVerification VERIFIED, não expirado e do MESMO
 *   usuário (qualquer método), OU
 * - ser subdomínio de um domínio VERIFIED por DNS no apex (arquivo no apex
 *   não cobre subdomínios).
 */
@Injectable()
export class DomainAuthorizationService {
  private readonly logger = new Logger(DomainAuthorizationService.name);
  private readonly demoTargets: Set<string>;

  private readonly allowUnverifiedScans: boolean;

  constructor(
    @InjectRepository(DomainVerification)
    private readonly domainRepository: Repository<DomainVerification>,
    private readonly hosts: DomainHostService,
    config: ConfigService,
    private readonly emailVerification: EmailVerificationService,
  ) {
    this.demoTargets = this.hosts.parseDemoTargets(
      config.get<string>('DEMO_TARGETS'),
    );
    // Bypass temporário de verificação de propriedade de domínio.
    // Mantém a verificação de e-mail e o SSRF; libera qualquer alvo.
    // ATENÇÃO: deixar false em produção normal.
    this.allowUnverifiedScans =
      config.get<string>('ALLOW_UNVERIFIED_SCANS') === 'true';
  }

  async assertCanScan(
    userId: string,
    target: NormalizedTargetUrl,
    requesterIp?: string,
  ): Promise<void> {
    // E-mail não comprovado também bloqueia a autorização — inclusive para
    // requeue/reconciliação e para o início do job no ScanProcessor.
    await this.emailVerification.assertVerified(userId);

    // Bypass temporário: libera qualquer alvo sem verificação de propriedade.
    // A verificação de e-mail e o SSRF continuam obrigatórios.
    if (this.allowUnverifiedScans) {
      this.logger.warn(
        JSON.stringify({
          event: 'scan.authorization',
          userId,
          hostname: target.hostname,
          requesterIp,
          allowed: true,
          reason: 'allow_unverified_scans',
        }),
      );
      return;
    }

    // `target` já foi normalizado por TargetUrlService. A autorização usa
    // exatamente o hostname que será passado aos scanners — nunca reparseia
    // a string original.
    const targetHostname = target.hostname;

    if (this.demoTargets.has(targetHostname)) {
      this.logDecision({
        userId,
        hostname: targetHostname,
        requesterIp,
        allowed: true,
        reason: 'demo_target',
      });
      return;
    }

    const verified = await this.domainRepository.find({
      where: {
        userId,
        status: DomainVerificationStatus.VERIFIED,
        expiresAt: MoreThan(new Date()),
      },
    });

    const now = Date.now();
    const valid = verified.filter(
      (domain) =>
        domain.expiresAt !== null && new Date(domain.expiresAt).getTime() > now,
    );

    // Host exato: qualquer método de verificação prova aquele host.
    const exact = valid.find((domain) => domain.hostname === targetHostname);
    if (exact) {
      this.logDecision({
        userId,
        hostname: targetHostname,
        requesterIp,
        allowed: true,
        reason: `exact:${exact.hostname}`,
      });
      return;
    }

    // Subdomínio: só é coberto por verificação DNS no apex. Verificação por
    // arquivo de example.com NÃO autoriza www.example.com, pois o arquivo
    // pode ser servido apenas naquele host (ex.: hospedagem compartilhada).
    const apexDns = valid.find(
      (domain) =>
        domain.method === DomainVerificationMethod.DNS &&
        this.isRegistrableApex(domain.hostname) &&
        this.hosts.isCoveredBy(targetHostname, domain.hostname),
    );

    if (apexDns) {
      this.logDecision({
        userId,
        hostname: targetHostname,
        requesterIp,
        allowed: true,
        reason: `covered_by_dns_apex:${apexDns.hostname}`,
      });
      return;
    }

    this.logDecision({
      userId,
      hostname: targetHostname,
      requesterIp,
      allowed: false,
      reason: 'no_verified_domain',
    });
    throw new ForbiddenException(
      `O host "${targetHostname}" não está autorizado. Verifique a propriedade do domínio em /domains (o domínio verificado cobre seus subdomínios) ou use um alvo de demonstração.`,
    );
  }

  private isRegistrableApex(hostname: string): boolean {
    try {
      const parsed = this.hosts.normalize(hostname);
      return parsed.registrableDomain === parsed.hostname;
    } catch {
      return false;
    }
  }

  private logDecision(fields: AuditFields): void {
    const payload = JSON.stringify({
      event: 'scan.authorization',
      userId: fields.userId,
      hostname: fields.hostname,
      requesterIp: fields.requesterIp ?? 'unknown',
      allowed: fields.allowed,
      reason: fields.reason,
    });
    if (fields.allowed) {
      this.logger.log(payload);
    } else {
      this.logger.warn(payload);
    }
  }
}
