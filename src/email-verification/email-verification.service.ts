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
import {
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from 'crypto';
import {
  DataSource,
  IsNull,
  LessThanOrEqual,
  MoreThan,
  Repository,
} from 'typeorm';
import { User } from '../users/user.entity';
import { AuditLogService } from '../audit-log/audit-log.service';
import { EmailDeliveryError, EmailService } from '../email/email.service';
import type { EmailLocale } from '../email/email.types';
import { EmailVerificationToken } from './email-verification-token.entity';
import { EmailValidationService } from './email-validation.service';

export const EMAIL_NOT_VERIFIED = 'EMAIL_NOT_VERIFIED';
export const INVALID_VERIFICATION_TOKEN_MESSAGE =
  'Link de verificação inválido ou expirado.';
export const INVALID_VERIFICATION_CODE_MESSAGE =
  'Código de verificação inválido ou expirado.';
export const CODE_ATTEMPTS_EXCEEDED_MESSAGE =
  'Muitas tentativas incorretas. Solicite um novo código de verificação.';
export const RESEND_GENERIC_MESSAGE =
  'Se o e-mail existir e não estiver verificado, enviaremos um novo código de verificação.';
export const RESEND_COOLDOWN_SECONDS = 60;
export const RESEND_HOURLY_LIMIT = 5;
export const CODE_TTL_MINUTES = 10;
export const MAX_CODE_ATTEMPTS = 5;

export interface ResendVerificationResult {
  message: string;
  retryAfterSeconds?: number;
}

export interface VerifyEmailResult {
  message: string;
  email: string;
}

/** Código numérico de 6 dígitos usando CSPRNG (nunca Math.random). */
export function generateVerificationCode(): string {
  return randomInt(0, 1_000_000).toString().padStart(6, '0');
}

export function hashVerificationToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/**
 * HMAC-SHA256 com segredo do servidor. Um SHA-256 puro de 6 dígitos teria
 * apenas 1 milhão de possibilidades; o segredo impede brute-force offline
 * caso o banco vaze.
 */
export function hashVerificationCode(code: string, secret: string): string {
  return createHmac('sha256', secret).update(code).digest('hex');
}

function hashesEqual(left: string, right: string): boolean {
  const a = Buffer.from(left, 'hex');
  const b = Buffer.from(right, 'hex');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

type VerifyCodeOutcome =
  | { status: 'ok'; user: User; changedEmail: boolean }
  | { status: 'invalid' }
  | { status: 'too_many' }
  | { status: 'email_in_use' };

@Injectable()
export class EmailVerificationService {
  private readonly logger = new Logger(EmailVerificationService.name);
  private readonly hashSecret: string;

  constructor(
    @InjectRepository(EmailVerificationToken)
    private readonly tokenRepository: Repository<EmailVerificationToken>,
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    private readonly dataSource: DataSource,
    private readonly emailService: EmailService,
    private readonly auditLog: AuditLogService,
    private readonly config: ConfigService,
    private readonly validation: EmailValidationService,
  ) {
    this.hashSecret =
      this.config.get<string>('EMAIL_VERIFICATION_HASH_SECRET')?.trim() ||
      this.config.get<string>('JWT_SECRET')?.trim() ||
      'quacksec-email-verification-dev-secret';
  }

  get ttlHours(): number {
    const parsed = parseInt(
      this.config.get<string>('EMAIL_VERIFICATION_TTL_HOURS') ?? '',
      10,
    );
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 24;
  }

  get codeTtlMinutes(): number {
    const parsed = parseInt(
      this.config.get<string>('EMAIL_VERIFICATION_CODE_TTL_MINUTES') ?? '',
      10,
    );
    return Number.isFinite(parsed) && parsed > 0 ? parsed : CODE_TTL_MINUTES;
  }

  get appUrl(): string {
    const raw = this.config.get<string>('APP_URL') || 'http://localhost:3000';
    return raw.replace(/\/+$/, '');
  }

  localeFromHeader(header?: string): EmailLocale {
    const first = (header || '').split(',')[0]?.trim().toLowerCase();
    return first?.startsWith('en') ? 'en' : 'pt-BR';
  }

  /** Usado no cadastro: rejeita descartáveis e domínios sem MX antes de criar a conta. */
  async assertRegistrationEmail(email: string): Promise<string> {
    return this.validation.assertDeliverable(email);
  }

  async sendInitialVerification(
    user: User,
    locale: EmailLocale,
    requesterIp?: string,
  ): Promise<void> {
    const challenge = await this.issueChallenge(user.id);
    await this.sendVerificationMail(user, challenge, locale, user.email);
    await this.auditLog.record({
      userId: user.id,
      action: 'email.verification.requested',
      metadata: { email: user.email },
      requesterIp,
    });
  }

  async requestEmailChange(
    user: User,
    newEmail: string,
    locale: EmailLocale,
    requesterIp?: string,
  ): Promise<void> {
    const challenge = await this.issueChallenge(user.id);
    await this.sendVerificationMail(user, challenge, locale, newEmail);
    await this.auditLog.record({
      userId: user.id,
      action: 'email.change.requested',
      metadata: { email: newEmail },
      requesterIp,
    });
  }

  /**
   * Reenvio autenticado (ou por e-mail). A resposta é sempre a mesma para
   * e-mail existente/inexistente e para conta já verificada.
   */
  async resend(input: {
    userId?: string;
    email?: string;
    locale: EmailLocale;
    requesterIp?: string;
  }): Promise<ResendVerificationResult> {
    let user: User | null = null;

    if (input.userId) {
      user = await this.userRepository.findOne({ where: { id: input.userId } });
    } else if (input.email) {
      user = await this.userRepository.findOne({
        where: { email: this.validation.normalize(input.email) },
      });
    }

    if (!user) {
      return { message: RESEND_GENERIC_MESSAGE };
    }

    const needsVerification =
      user.emailVerifiedAt === null || user.pendingEmail !== null;
    if (!needsVerification) {
      return { message: RESEND_GENERIC_MESSAGE };
    }

    const lastToken = await this.tokenRepository.findOne({
      where: { userId: user.id },
      order: { createdAt: 'DESC' },
    });
    if (lastToken) {
      const elapsed = Date.now() - new Date(lastToken.createdAt).getTime();
      if (elapsed < RESEND_COOLDOWN_SECONDS * 1000) {
        return {
          message: RESEND_GENERIC_MESSAGE,
          retryAfterSeconds: Math.ceil(
            (RESEND_COOLDOWN_SECONDS * 1000 - elapsed) / 1000,
          ),
        };
      }
    }

    const tokensLastHour = await this.tokenRepository.count({
      where: {
        userId: user.id,
        createdAt: MoreThan(new Date(Date.now() - 3_600_000)),
      },
    });
    if (tokensLastHour >= RESEND_HOURLY_LIMIT) {
      return {
        message: RESEND_GENERIC_MESSAGE,
        retryAfterSeconds: 3600,
      };
    }

    const targetEmail = user.pendingEmail ?? user.email;
    const challenge = await this.issueChallenge(user.id);
    await this.sendVerificationMail(user, challenge, input.locale, targetEmail);
    await this.auditLog.record({
      userId: user.id,
      action: 'email.verification.requested',
      metadata: { email: targetEmail },
      requesterIp: input.requesterIp,
    });

    return { message: RESEND_GENERIC_MESSAGE };
  }

  /**
   * Fluxo legado por link (token de 64 hex). Mantido para que e-mails já
   * enviados continuem funcionando durante a transição para código.
   */
  async verify(
    rawToken: string,
    requesterIp?: string,
  ): Promise<VerifyEmailResult> {
    if (!/^[a-f0-9]{64}$/i.test(rawToken)) {
      throw new BadRequestException(INVALID_VERIFICATION_TOKEN_MESSAGE);
    }

    const tokenHash = hashVerificationToken(rawToken);

    const result = await this.dataSource.transaction(async (manager) => {
      const tokenRepo = manager.getRepository(EmailVerificationToken);
      const userRepo = manager.getRepository(User);

      // Bloqueia a linha para que dois cliques simultâneos não consumam o
      // mesmo link duas vezes.
      const token = await tokenRepo.findOne({
        where: { tokenHash },
        lock: { mode: 'pessimistic_write' },
      });
      if (
        !token ||
        !hashesEqual(token.tokenHash, tokenHash) ||
        token.usedAt !== null ||
        new Date(token.expiresAt).getTime() <= Date.now()
      ) {
        throw new BadRequestException(INVALID_VERIFICATION_TOKEN_MESSAGE);
      }

      const user = await userRepo.findOne({ where: { id: token.userId } });
      if (!user) {
        throw new BadRequestException(INVALID_VERIFICATION_TOKEN_MESSAGE);
      }

      const now = new Date();
      token.usedAt = now;

      let changedEmail = false;
      if (user.pendingEmail) {
        const existing = await userRepo.findOne({
          where: [
            { email: user.pendingEmail },
            { pendingEmail: user.pendingEmail },
          ],
        });
        if (existing && existing.id !== user.id) {
          throw new BadRequestException('Este e-mail já está em uso.');
        }
        user.email = user.pendingEmail;
        user.pendingEmail = null;
        changedEmail = true;
      }

      user.emailVerifiedAt = now;

      await tokenRepo.save(token);
      await userRepo.save(user);
      await tokenRepo.update(
        { userId: user.id, usedAt: IsNull() },
        { usedAt: now },
      );

      return { user, changedEmail };
    });

    await this.auditLog.record({
      userId: result.user.id,
      action: result.changedEmail
        ? 'email.change.confirmed'
        : 'email.verification.confirmed',
      metadata: { email: result.user.email },
      requesterIp,
    });

    return {
      message: 'E-mail verificado com sucesso.',
      email: result.user.email,
    };
  }

  /**
   * Verifica o e-mail a partir de `{ email, code }`. O código expira em 10
   * minutos, é de uso único e aceita no máximo 5 tentativas incorretas.
   */
  async verifyCode(
    email: string,
    code: string,
    requesterIp?: string,
  ): Promise<VerifyEmailResult> {
    if (!/^\d{6}$/.test(code)) {
      throw new BadRequestException(INVALID_VERIFICATION_CODE_MESSAGE);
    }

    const normalized = this.validation.normalize(email);
    const codeHash = hashVerificationCode(code, this.hashSecret);

    const outcome = await this.dataSource.transaction(
      async (manager): Promise<VerifyCodeOutcome> => {
        const tokenRepo = manager.getRepository(EmailVerificationToken);
        const userRepo = manager.getRepository(User);

        const user = await userRepo.findOne({
          where: [{ email: normalized }, { pendingEmail: normalized }],
        });
        if (!user) {
          return { status: 'invalid' };
        }

        // Enquanto há troca pendente, o código só vale para o novo endereço.
        if (user.pendingEmail && user.pendingEmail !== normalized) {
          return { status: 'invalid' };
        }

        // Serializa tentativas concorrentes do mesmo desafio; sem o lock,
        // duas requisições poderiam ler `attempts` antes do incremento e
        // permitir mais de 5 tentativas.
        const challenge = await tokenRepo.findOne({
          where: { userId: user.id, usedAt: IsNull() },
          order: { createdAt: 'DESC' },
          lock: { mode: 'pessimistic_write' },
        });
        if (!challenge || !challenge.codeHash || !challenge.codeExpiresAt) {
          return { status: 'invalid' };
        }

        if (new Date(challenge.codeExpiresAt).getTime() <= Date.now()) {
          return { status: 'invalid' };
        }

        if (challenge.attempts >= MAX_CODE_ATTEMPTS) {
          return { status: 'too_many' };
        }

        if (!hashesEqual(challenge.codeHash, codeHash)) {
          challenge.attempts += 1;
          await tokenRepo.save(challenge);
          return {
            status:
              challenge.attempts >= MAX_CODE_ATTEMPTS ? 'too_many' : 'invalid',
          };
        }

        const now = new Date();
        challenge.usedAt = now;

        let changedEmail = false;
        if (user.pendingEmail && user.pendingEmail === normalized) {
          const existing = await userRepo.findOne({
            where: [
              { email: user.pendingEmail },
              { pendingEmail: user.pendingEmail },
            ],
          });
          if (existing && existing.id !== user.id) {
            return { status: 'email_in_use' };
          }
          user.email = user.pendingEmail;
          user.pendingEmail = null;
          changedEmail = true;
        }

        user.emailVerifiedAt = now;

        await tokenRepo.save(challenge);
        await userRepo.save(user);
        await tokenRepo.update(
          { userId: user.id, usedAt: IsNull() },
          { usedAt: now },
        );

        return { status: 'ok', user, changedEmail };
      },
    );

    if (outcome.status === 'too_many') {
      throw this.codeAttemptsExceeded();
    }
    if (outcome.status === 'email_in_use') {
      throw new BadRequestException('Este e-mail já está em uso.');
    }
    if (outcome.status === 'invalid') {
      throw new BadRequestException(INVALID_VERIFICATION_CODE_MESSAGE);
    }

    await this.auditLog.record({
      userId: outcome.user.id,
      action: outcome.changedEmail
        ? 'email.change.confirmed'
        : 'email.verification.confirmed',
      metadata: { email: outcome.user.email },
      requesterIp,
    });

    return {
      message: 'E-mail verificado com sucesso.',
      email: outcome.user.email,
    };
  }

  async assertVerified(userId: string): Promise<void> {
    const user = await this.userRepository.findOne({ where: { id: userId } });
    if (!user) {
      throw new NotFoundException('Usuário não encontrado');
    }
    if (user.emailVerifiedAt === null) {
      throw new ForbiddenException(EMAIL_NOT_VERIFIED);
    }
  }

  /**
   * Invalida desafios anteriores e cria um novo par (link + código). Os
   * valores puros são devolvidos apenas em memória e nunca persistidos.
   */
  private async issueChallenge(
    userId: string,
  ): Promise<{ token: string; code: string }> {
    const now = new Date();
    await this.tokenRepository.update(
      { userId, usedAt: IsNull() },
      { usedAt: now },
    );

    const token = randomBytes(32).toString('hex');
    const code = generateVerificationCode();
    const expiresAt = new Date(now.getTime() + this.ttlHours * 3_600_000);
    const codeExpiresAt = new Date(
      now.getTime() + this.codeTtlMinutes * 60_000,
    );

    const entity = this.tokenRepository.create({
      userId,
      tokenHash: hashVerificationToken(token),
      codeHash: hashVerificationCode(code, this.hashSecret),
      expiresAt,
      codeExpiresAt,
      attempts: 0,
      usedAt: null,
    });
    await this.tokenRepository.save(entity);
    return { token, code };
  }

  private async sendVerificationMail(
    user: User,
    challenge: { token: string; code: string },
    locale: EmailLocale,
    targetEmail: string,
  ): Promise<void> {
    const link = `${this.appUrl}/${locale}/verify-email?token=${challenge.token}`;

    try {
      await this.emailService.sendVerificationCode(
        targetEmail,
        challenge.code,
        {
          name: user.name,
          locale,
          expiresInMinutes: this.codeTtlMinutes,
          link,
        },
      );
    } catch (error) {
      throw this.mapEmailError(error);
    }
  }

  private mapEmailError(error: unknown): HttpException {
    const message =
      'Não foi possível enviar o e-mail de verificação agora. Tente novamente em instantes.';

    if (error instanceof EmailDeliveryError) {
      const status = error.retryable
        ? HttpStatus.SERVICE_UNAVAILABLE
        : HttpStatus.BAD_GATEWAY;
      return new HttpException(
        {
          statusCode: status,
          message,
          code: 'EMAIL_DELIVERY_FAILED',
        },
        status,
      );
    }

    this.logger.error(
      `Falha inesperada ao enviar e-mail de verificação: ${(error as Error).message}`,
    );
    return new HttpException(
      {
        statusCode: HttpStatus.SERVICE_UNAVAILABLE,
        message,
        code: 'EMAIL_DELIVERY_FAILED',
      },
      HttpStatus.SERVICE_UNAVAILABLE,
    );
  }

  private codeAttemptsExceeded(): HttpException {
    return new HttpException(
      {
        statusCode: HttpStatus.TOO_MANY_REQUESTS,
        message: CODE_ATTEMPTS_EXCEEDED_MESSAGE,
        code: 'EMAIL_CODE_ATTEMPTS_EXCEEDED',
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }

  /** Usado pela migration/testes para expurgar tokens antigos, se necessário. */
  async purgeExpiredTokens(): Promise<void> {
    await this.tokenRepository.delete({
      expiresAt: LessThanOrEqual(new Date()),
    });
  }

  retryAfterException(retryAfterSeconds: number): HttpException {
    return new HttpException(
      {
        statusCode: HttpStatus.TOO_MANY_REQUESTS,
        message:
          'Muitas solicitações de verificação. Aguarde antes de tentar novamente.',
        retryAfterSeconds,
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}
