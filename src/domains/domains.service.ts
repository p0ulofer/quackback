import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { randomBytes } from 'crypto';
import { Repository } from 'typeorm';
import {
  DomainVerificationMethod,
  DomainVerificationStatus,
} from './domain-verification.enums';
import { DomainVerification } from './domain-verification.entity';
import { DomainHostService, NormalizedDomainHost } from './domain-host.service';
import { DomainVerificationService } from './domain-verification.service';
import { CreateDomainDto } from './dto/create-domain.dto';
import { VerifyDomainDto } from './dto/verify-domain.dto';
import { VERIFICATION_FILE_PATH } from './domain-file-verifier.service';

const PENDING_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const VERIFY_COOLDOWN_MS = 10_000;
const MAX_ERROR_LENGTH = 300;
export const DEFAULT_VERIFICATION_TTL_DAYS = 30;
export const DEFAULT_MAX_DOMAINS_PER_USER = 5;

export interface DomainInstructions {
  dns: {
    type: 'TXT';
    name: string;
    value: string;
    apexName: string | null;
    note?: string;
  } | null;
  file: {
    path: string;
    url: string;
    content: string;
  };
}

export interface DomainResponse {
  id: string;
  hostname: string;
  method: DomainVerificationMethod | null;
  status: DomainVerificationStatus;
  verifiedAt: Date | null;
  lastCheckedAt: Date | null;
  expiresAt: Date | null;
  lastError: string | null;
  createdAt: Date;
  updatedAt: Date;
  token: string;
  instructions: DomainInstructions;
}

interface RequesterAudit {
  requesterIp?: string;
}

@Injectable()
export class DomainsService {
  private readonly logger = new Logger(DomainsService.name);

  constructor(
    @InjectRepository(DomainVerification)
    private readonly domainRepository: Repository<DomainVerification>,
    private readonly hosts: DomainHostService,
    private readonly verification: DomainVerificationService,
    private readonly config: ConfigService,
  ) {}

  get ttlDays(): number {
    const parsed = parseInt(
      this.config.get<string>('VERIFICATION_TTL_DAYS') ?? '',
      10,
    );
    return Number.isFinite(parsed) && parsed > 0
      ? parsed
      : DEFAULT_VERIFICATION_TTL_DAYS;
  }

  get maxDomainsPerUser(): number {
    const parsed = parseInt(
      this.config.get<string>('MAX_DOMAINS_PER_USER') ?? '',
      10,
    );
    return Number.isFinite(parsed) && parsed > 0
      ? parsed
      : DEFAULT_MAX_DOMAINS_PER_USER;
  }

  async create(
    userId: string,
    dto: CreateDomainDto,
    audit: RequesterAudit = {},
  ): Promise<DomainResponse> {
    let host: NormalizedDomainHost;
    try {
      host = this.hosts.normalize(dto.hostname);
    } catch (error) {
      throw new BadRequestException((error as Error).message);
    }

    const now = new Date();
    let domain = await this.domainRepository.findOne({
      where: { userId, hostname: host.hostname },
    });

    if (
      domain &&
      domain.status === DomainVerificationStatus.VERIFIED &&
      domain.expiresAt &&
      domain.expiresAt.getTime() > now.getTime()
    ) {
      this.logEvent('domain.reused', domain, audit);
      return this.toResponse(domain);
    }

    if (!domain) {
      const total = await this.domainRepository.count({ where: { userId } });
      if (total >= this.maxDomainsPerUser) {
        throw new ForbiddenException(
          `Limite de ${this.maxDomainsPerUser} domínios por usuário atingido. Remova um domínio existente para cadastrar outro.`,
        );
      }
      domain = this.domainRepository.create({
        userId,
        hostname: host.hostname,
        token: this.generateToken(),
        status: DomainVerificationStatus.PENDING,
        method: null,
        verifiedAt: null,
        lastCheckedAt: null,
        expiresAt: new Date(now.getTime() + PENDING_TTL_MS),
        lastError: null,
        failureCount: 0,
      });
    } else {
      // Recadastro/renovação: expirado ganha token novo; pendente/falho
      // reaproveita o token para não invalidar um registro já publicado.
      if (domain.status === DomainVerificationStatus.EXPIRED) {
        domain.token = this.generateToken();
      }
      domain.status = DomainVerificationStatus.PENDING;
      domain.method = null;
      domain.verifiedAt = null;
      domain.lastCheckedAt = null;
      domain.expiresAt = new Date(now.getTime() + PENDING_TTL_MS);
      domain.lastError = null;
      domain.failureCount = 0;
    }

    const saved = await this.domainRepository.save(domain);
    this.logEvent('domain.created', saved, audit);
    return this.toResponse(saved);
  }

  async findAllByUser(userId: string): Promise<DomainResponse[]> {
    const domains = await this.domainRepository.find({
      where: { userId },
      order: { createdAt: 'DESC' },
    });
    return domains.map((domain) => this.toResponse(domain));
  }

  async verify(
    id: string,
    userId: string,
    dto: VerifyDomainDto,
    audit: RequesterAudit = {},
  ): Promise<DomainResponse> {
    const domain = await this.findOwned(id, userId);

    const now = new Date();
    if (domain.lastCheckedAt) {
      const elapsed = now.getTime() - domain.lastCheckedAt.getTime();
      if (elapsed < VERIFY_COOLDOWN_MS) {
        const retryAfter = Math.ceil((VERIFY_COOLDOWN_MS - elapsed) / 1000);
        throw new HttpException(
          {
            statusCode: HttpStatus.TOO_MANY_REQUESTS,
            message: `Aguarde ${retryAfter}s antes de tentar novamente.`,
            retryAfterSeconds: retryAfter,
          },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
    }

    const host = this.normalizeStored(domain);
    if (dto.method === DomainVerificationMethod.DNS && host.isPrivateSuffix) {
      throw new BadRequestException(
        'Sufixos privados (ex.: vercel.app/onrender.com) só podem ser verificados por arquivo.',
      );
    }

    domain.method = dto.method;
    domain.lastCheckedAt = now;
    await this.domainRepository.save(domain);

    const result = await this.verification.verify(
      host,
      dto.method,
      domain.token,
    );

    if (result.verified) {
      domain.status = DomainVerificationStatus.VERIFIED;
      domain.verifiedAt = new Date();
      domain.expiresAt = new Date(
        now.getTime() + this.ttlDays * 24 * 60 * 60 * 1000,
      );
      domain.lastError = null;
      domain.failureCount = 0;
    } else {
      domain.status = DomainVerificationStatus.FAILED;
      domain.lastError = this.truncateError(result.error);
    }

    const saved = await this.domainRepository.save(domain);
    this.logEvent('domain.verification', saved, audit, {
      method: dto.method,
      result: result.verified ? 'verified' : 'failed',
      error: saved.lastError ?? undefined,
    });
    return this.toResponse(saved);
  }

  async remove(
    id: string,
    userId: string,
    audit: RequesterAudit = {},
  ): Promise<{ message: string }> {
    const domain = await this.findOwned(id, userId);
    await this.domainRepository.remove(domain);
    this.logEvent('domain.removed', domain, audit);
    return { message: 'Domínio removido com sucesso.' };
  }

  /**
   * Reverificação periódica de um domínio já verificado. Falha transitória
   * incrementa failureCount, mas só marca EXPIRED após pelo menos 2 falhas
   * consecutivas E com expiresAt já vencido.
   */
  async reverifyDomain(domain: DomainVerification): Promise<void> {
    if (!domain.method) return;

    const now = new Date();
    let host: NormalizedDomainHost;
    try {
      host = this.normalizeStored(domain);
    } catch (error) {
      domain.status = DomainVerificationStatus.EXPIRED;
      domain.lastError = this.truncateError((error as Error).message);
      domain.lastCheckedAt = now;
      await this.domainRepository.save(domain);
      return;
    }

    let result;
    try {
      result = await this.verification.verify(
        host,
        domain.method,
        domain.token,
      );
    } catch (error) {
      result = {
        verified: false,
        error: this.truncateError((error as Error).message),
      };
    }

    domain.lastCheckedAt = now;

    if (result.verified) {
      domain.status = DomainVerificationStatus.VERIFIED;
      domain.verifiedAt = now;
      domain.expiresAt = new Date(
        now.getTime() + this.ttlDays * 24 * 60 * 60 * 1000,
      );
      domain.lastError = null;
      domain.failureCount = 0;
      await this.domainRepository.save(domain);
      this.logEvent(
        'domain.reverification',
        domain,
        {},
        { result: 'verified' },
      );
      return;
    }

    domain.failureCount += 1;
    domain.lastError = this.truncateError(result.error);
    const expired = domain.expiresAt
      ? domain.expiresAt.getTime() <= now.getTime()
      : true;
    if (expired && domain.failureCount >= 2) {
      domain.status = DomainVerificationStatus.EXPIRED;
    }
    await this.domainRepository.save(domain);
    this.logEvent(
      'domain.reverification',
      domain,
      {},
      {
        result: 'failed',
        failureCount: domain.failureCount,
        status: domain.status,
        error: domain.lastError ?? undefined,
      },
    );
  }

  /** Marca como EXPIRED pendências que nunca foram concluídas. */
  async expireStalePending(now: Date): Promise<number> {
    const stale = await this.domainRepository
      .createQueryBuilder()
      .update(DomainVerification)
      .set({
        status: DomainVerificationStatus.EXPIRED,
        lastError: 'Token de verificação expirou sem confirmação.',
      })
      .where('status = :status', { status: DomainVerificationStatus.PENDING })
      .andWhere('"expiresAt" IS NOT NULL')
      .andWhere('"expiresAt" <= :now', { now })
      .execute();
    return stale.affected ?? 0;
  }

  private async findOwned(
    id: string,
    userId: string,
  ): Promise<DomainVerification> {
    // Escopo por userId já garante 404 (e não 403) para domínio de outro
    // usuário, sem revelar que o ID existe.
    const domain = await this.domainRepository.findOne({
      where: { id, userId },
    });
    if (!domain) {
      throw new NotFoundException('Domínio não encontrado.');
    }
    return domain;
  }

  private normalizeStored(domain: DomainVerification): NormalizedDomainHost {
    return this.hosts.normalize(domain.hostname);
  }

  private generateToken(): string {
    // 128 bits aleatórios (16 bytes = 32 caracteres hex).
    return `quacksec-verification=${randomBytes(16).toString('hex')}`;
  }

  private truncateError(error: string | undefined): string {
    const value = (error ?? 'Verificação falhou.').replace(/\s+/g, ' ').trim();
    return value.length > MAX_ERROR_LENGTH
      ? `${value.slice(0, MAX_ERROR_LENGTH)}…`
      : value;
  }

  private toResponse(domain: DomainVerification): DomainResponse {
    const host = this.hosts.normalize(domain.hostname);
    return {
      id: domain.id,
      hostname: domain.hostname,
      method: domain.method,
      status: domain.status,
      verifiedAt: domain.verifiedAt,
      lastCheckedAt: domain.lastCheckedAt,
      expiresAt: domain.expiresAt,
      lastError: domain.lastError,
      createdAt: domain.createdAt,
      updatedAt: domain.updatedAt,
      token: domain.token,
      instructions: this.buildInstructions(host, domain.token),
    };
  }

  private buildInstructions(
    host: NormalizedDomainHost,
    token: string,
  ): DomainInstructions {
    return {
      dns: host.isPrivateSuffix
        ? null
        : {
            type: 'TXT',
            name: `_quacksec-challenge.${host.hostname}`,
            value: token,
            apexName:
              host.registrableDomain && host.registrableDomain !== host.hostname
                ? `_quacksec-challenge.${host.registrableDomain}`
                : null,
            note: 'O TXT no apex também é aceito e cobre os subdomínios do domínio verificado.',
          },
      file: {
        path: VERIFICATION_FILE_PATH,
        url: `https://${host.hostname}${VERIFICATION_FILE_PATH}`,
        content: token,
      },
    };
  }

  private logEvent(
    event: string,
    domain: DomainVerification,
    audit: RequesterAudit,
    extra: Record<string, unknown> = {},
  ): void {
    this.logger.log(
      JSON.stringify({
        event,
        userId: domain.userId,
        hostname: domain.hostname,
        domainId: domain.id,
        requesterIp: audit.requesterIp ?? 'unknown',
        status: domain.status,
        ...extra,
      }),
    );
  }
}
