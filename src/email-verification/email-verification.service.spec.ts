import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import {
  CODE_ATTEMPTS_EXCEEDED_MESSAGE,
  EmailVerificationService,
  generateVerificationCode,
  hashVerificationCode,
  hashVerificationToken,
  INVALID_VERIFICATION_CODE_MESSAGE,
} from './email-verification.service';
import { EmailVerificationToken } from './email-verification-token.entity';
import { User } from '../users/user.entity';
import { AuditLogService } from '../audit-log/audit-log.service';
import { EmailDeliveryError, EmailService } from '../email/email.service';
import { EmailValidationService } from './email-validation.service';

const SECRET = 'test-hash-secret';
const CONFIG: Record<string, string> = {
  EMAIL_VERIFICATION_TTL_HOURS: '24',
  EMAIL_VERIFICATION_CODE_TTL_MINUTES: '10',
  EMAIL_VERIFICATION_HASH_SECRET: SECRET,
  APP_URL: 'https://app.quacksec.test/',
};

function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: 'user-1',
    name: 'Ana',
    email: 'ana@example.com',
    emailVerifiedAt: null,
    pendingEmail: null,
    passwordHash: 'hash',
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    scans: [],
    ...overrides,
  };
}

function makeChallenge(overrides: Partial<EmailVerificationToken> = {}) {
  return {
    id: 'token-1',
    userId: 'user-1',
    tokenHash: hashVerificationToken('a'.repeat(64)),
    codeHash: hashVerificationCode('123456', SECRET),
    expiresAt: new Date(Date.now() + 3_600_000),
    codeExpiresAt: new Date(Date.now() + 600_000),
    attempts: 0,
    usedAt: null,
    createdAt: new Date(),
    ...overrides,
  } as EmailVerificationToken;
}

describe('EmailVerificationService', () => {
  let service: EmailVerificationService;
  let tokenRepository: Record<string, jest.Mock>;
  let userRepository: Record<string, jest.Mock>;
  let transactionalTokenRepository: Record<string, jest.Mock>;
  let transactionalUserRepository: Record<string, jest.Mock>;
  let emailService: { sendVerificationCode: jest.Mock };
  let auditLog: { record: jest.Mock };
  let validation: { normalize: jest.Mock; assertDeliverable: jest.Mock };
  let config: { get: jest.Mock };

  beforeEach(() => {
    tokenRepository = {
      update: jest.fn().mockResolvedValue({ affected: 0 }),
      create: jest.fn((input) => input),
      save: jest.fn(async (input) => input),
      findOne: jest.fn().mockResolvedValue(null),
      count: jest.fn().mockResolvedValue(0),
      delete: jest.fn().mockResolvedValue({ affected: 0 }),
    };
    userRepository = {
      findOne: jest.fn().mockResolvedValue(null),
      save: jest.fn(async (input) => input),
    };
    transactionalTokenRepository = {
      findOne: jest.fn().mockResolvedValue(null),
      save: jest.fn(async (input) => input),
      update: jest.fn().mockResolvedValue({ affected: 0 }),
    };
    transactionalUserRepository = {
      findOne: jest.fn().mockResolvedValue(null),
      save: jest.fn(async (input) => input),
    };
    const dataSource = {
      transaction: jest.fn(async (callback: (manager: any) => Promise<any>) =>
        callback({
          getRepository: (entity: unknown) =>
            entity === EmailVerificationToken
              ? transactionalTokenRepository
              : transactionalUserRepository,
        }),
      ),
    };
    emailService = {
      sendVerificationCode: jest.fn().mockResolvedValue(undefined),
    };
    auditLog = { record: jest.fn().mockResolvedValue(undefined) };
    validation = {
      normalize: jest.fn((email: string) => email.trim().toLowerCase()),
      assertDeliverable: jest.fn(async (email: string) =>
        email.trim().toLowerCase(),
      ),
    };
    config = {
      get: jest.fn((key: string) => CONFIG[key]),
    };

    service = new EmailVerificationService(
      tokenRepository as any,
      userRepository as any,
      dataSource as unknown as DataSource,
      emailService as unknown as EmailService,
      auditLog as unknown as AuditLogService,
      config as unknown as ConfigService,
      validation as unknown as EmailValidationService,
    );
  });

  describe('configuração e geração', () => {
    it('usa 10 minutos por padrão e respeita valor customizado', () => {
      expect(service.codeTtlMinutes).toBe(10);

      config.get.mockImplementation((key: string) =>
        key === 'EMAIL_VERIFICATION_CODE_TTL_MINUTES' ? '5' : CONFIG[key],
      );

      expect(service.codeTtlMinutes).toBe(5);
    });

    it('gera sempre 6 dígitos com crypto.randomInt', () => {
      const codes = Array.from({ length: 50 }, () =>
        generateVerificationCode(),
      );

      for (const code of codes) {
        expect(code).toMatch(/^\d{6}$/);
      }
      expect(new Set(codes).size).toBeGreaterThan(1);
    });

    it('hash do código é HMAC-SHA256 determinístico e depende do segredo', () => {
      const hash = hashVerificationCode('123456', SECRET);

      expect(hash).toMatch(/^[a-f0-9]{64}$/);
      expect(hashVerificationCode('123456', SECRET)).toBe(hash);
      expect(hashVerificationCode('123456', 'outro')).not.toBe(hash);
      expect(hashVerificationCode('654321', SECRET)).not.toBe(hash);
    });

    it('detecta o idioma pelo Accept-Language', () => {
      expect(service.localeFromHeader('en-US,en;q=0.9')).toBe('en');
      expect(service.localeFromHeader('pt-BR,pt;q=0.9')).toBe('pt-BR');
      expect(service.localeFromHeader(undefined)).toBe('pt-BR');
    });
  });

  describe('sendInitialVerification', () => {
    it('persiste apenas hashes, invalida desafios anteriores e envia o código', async () => {
      const user = makeUser();

      await service.sendInitialVerification(user, 'pt-BR', '10.0.0.1');

      expect(tokenRepository.update).toHaveBeenCalledWith(
        { userId: user.id, usedAt: expect.anything() },
        { usedAt: expect.any(Date) },
      );
      expect(tokenRepository.create).toHaveBeenCalledTimes(1);

      const created = tokenRepository.create.mock.calls[0][0];
      const sent = emailService.sendVerificationCode.mock.calls[0];
      const [to, code, options] = sent;

      expect(to).toBe(user.email);
      expect(code).toMatch(/^\d{6}$/);
      expect(created.tokenHash).toMatch(/^[a-f0-9]{64}$/);
      expect(created.codeHash).toBe(hashVerificationCode(code, SECRET));
      expect(created).not.toHaveProperty('code');
      expect(created).not.toHaveProperty('token');
      expect(created.attempts).toBe(0);
      expect(created.codeExpiresAt.getTime()).toBeGreaterThan(Date.now());
      expect(created.expiresAt.getTime()).toBeGreaterThan(
        created.codeExpiresAt.getTime(),
      );

      expect(options).toMatchObject({
        name: 'Ana',
        locale: 'pt-BR',
        expiresInMinutes: 10,
      });
      expect(options.link).toMatch(
        /^https:\/\/app\.quacksec\.test\/pt-BR\/verify-email\?token=[a-f0-9]{64}$/,
      );
      expect(JSON.stringify(created)).not.toContain(code);
    });

    it('propaga falha do provedor como 503 sem expor o código', async () => {
      emailService.sendVerificationCode.mockRejectedValue(
        new EmailDeliveryError('Brevo indisponível', {
          status: 503,
          retryable: true,
        }),
      );

      await expect(
        service.sendInitialVerification(makeUser(), 'pt-BR'),
      ).rejects.toMatchObject({
        status: 503,
        response: expect.objectContaining({ code: 'EMAIL_DELIVERY_FAILED' }),
      });
    });
  });

  describe('requestEmailChange', () => {
    it('envia o código para o novo e-mail e audita a solicitação', async () => {
      const user = makeUser({ pendingEmail: 'nova@example.com' });

      await service.requestEmailChange(user, 'nova@example.com', 'en');

      expect(emailService.sendVerificationCode.mock.calls[0][0]).toBe(
        'nova@example.com',
      );
      expect(emailService.sendVerificationCode.mock.calls[0][2].locale).toBe(
        'en',
      );
      expect(auditLog.record).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'email.change.requested' }),
      );
    });
  });

  describe('resend', () => {
    it('devolve mensagem genérica sem emitir código para e-mail inexistente', async () => {
      validation.normalize.mockReturnValue('ninguem@example.com');
      userRepository.findOne.mockResolvedValue(null);

      const result = await service.resend({
        email: 'Ninguem@Example.com ',
        locale: 'pt-BR',
      });

      expect(result.message).toContain('Se o e-mail existir');
      expect(tokenRepository.create).not.toHaveBeenCalled();
      expect(emailService.sendVerificationCode).not.toHaveBeenCalled();
    });

    it('devolve mensagem genérica para conta já verificada', async () => {
      userRepository.findOne.mockResolvedValue(
        makeUser({ emailVerifiedAt: new Date(), pendingEmail: null }),
      );

      const result = await service.resend({
        userId: 'user-1',
        locale: 'pt-BR',
      });

      expect(result.message).toContain('Se o e-mail existir');
      expect(tokenRepository.create).not.toHaveBeenCalled();
    });

    it('respeita o cooldown de 60s sem emitir novo código', async () => {
      userRepository.findOne.mockResolvedValue(makeUser());
      tokenRepository.findOne.mockResolvedValue({
        createdAt: new Date(Date.now() - 15_000),
      });

      const result = await service.resend({
        userId: 'user-1',
        locale: 'pt-BR',
      });

      expect(result.retryAfterSeconds).toBeGreaterThan(0);
      expect(result.retryAfterSeconds).toBeLessThanOrEqual(60);
      expect(tokenRepository.create).not.toHaveBeenCalled();
    });

    it('respeita o limite de 5 envios por hora', async () => {
      userRepository.findOne.mockResolvedValue(makeUser());
      tokenRepository.findOne.mockResolvedValue({
        createdAt: new Date(Date.now() - 120_000),
      });
      tokenRepository.count.mockResolvedValue(5);

      const result = await service.resend({
        userId: 'user-1',
        locale: 'pt-BR',
      });

      expect(result.retryAfterSeconds).toBe(3600);
      expect(tokenRepository.create).not.toHaveBeenCalled();
    });

    it('emite novo código após o cooldown e usa o pendingEmail', async () => {
      const user = makeUser({ pendingEmail: 'nova@example.com' });
      userRepository.findOne.mockResolvedValue(user);
      tokenRepository.findOne.mockResolvedValue({
        createdAt: new Date(Date.now() - 120_000),
      });
      tokenRepository.count.mockResolvedValue(1);

      await service.resend({
        userId: 'user-1',
        locale: 'en',
        requesterIp: '1.2.3.4',
      });

      expect(tokenRepository.create).toHaveBeenCalledTimes(1);
      expect(emailService.sendVerificationCode.mock.calls[0][0]).toBe(
        'nova@example.com',
      );
      expect(auditLog.record).toHaveBeenCalledWith(
        expect.objectContaining({ requesterIp: '1.2.3.4' }),
      );
    });
  });

  describe('verify (link legado)', () => {
    const rawToken = 'a'.repeat(64);

    it('rejeita formato inválido antes de consultar o banco', async () => {
      await expect(service.verify('xyz')).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(transactionalTokenRepository.findOne).not.toHaveBeenCalled();
    });

    it('confirma o e-mail com token válido', async () => {
      const user = makeUser();
      const token = makeChallenge();
      transactionalTokenRepository.findOne.mockResolvedValue(token);
      transactionalUserRepository.findOne.mockResolvedValue(user);

      const result = await service.verify(rawToken, '9.9.9.9');

      expect(result.email).toBe('ana@example.com');
      expect(token.usedAt).toBeInstanceOf(Date);
      expect(user.emailVerifiedAt).toBeInstanceOf(Date);
      expect(auditLog.record).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'email.verification.confirmed' }),
      );
    });
  });

  describe('verifyCode', () => {
    it('rejeita código fora do formato de 6 dígitos', async () => {
      await expect(
        service.verifyCode('ana@example.com', '123'),
      ).rejects.toMatchObject({ message: INVALID_VERIFICATION_CODE_MESSAGE });
      expect(transactionalTokenRepository.findOne).not.toHaveBeenCalled();
    });

    it('confirma com o código correto, consome o desafio e marca emailVerifiedAt', async () => {
      const user = makeUser();
      const challenge = makeChallenge();
      transactionalUserRepository.findOne.mockResolvedValue(user);
      transactionalTokenRepository.findOne.mockResolvedValue(challenge);

      const result = await service.verifyCode(
        '  Ana@Example.COM ',
        '123456',
        '9.9.9.9',
      );

      expect(result).toEqual({
        message: 'E-mail verificado com sucesso.',
        email: 'ana@example.com',
      });
      expect(user.emailVerifiedAt).toBeInstanceOf(Date);
      expect(challenge.usedAt).toBeInstanceOf(Date);
      expect(transactionalTokenRepository.save).toHaveBeenCalledWith(challenge);
      expect(auditLog.record).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'email.verification.confirmed',
          requesterIp: '9.9.9.9',
        }),
      );
    });

    it('rejeita código errado e incrementa attempts', async () => {
      const challenge = makeChallenge();
      transactionalUserRepository.findOne.mockResolvedValue(makeUser());
      transactionalTokenRepository.findOne.mockResolvedValue(challenge);

      await expect(
        service.verifyCode('ana@example.com', '000000'),
      ).rejects.toMatchObject({ message: INVALID_VERIFICATION_CODE_MESSAGE });

      expect(challenge.attempts).toBe(1);
      expect(transactionalTokenRepository.save).toHaveBeenCalledWith(challenge);
    });

    it('rejeita código expirado com a mensagem genérica', async () => {
      transactionalUserRepository.findOne.mockResolvedValue(makeUser());
      transactionalTokenRepository.findOne.mockResolvedValue(
        makeChallenge({
          codeExpiresAt: new Date(Date.now() - 1_000),
        }),
      );

      await expect(
        service.verifyCode('ana@example.com', '123456'),
      ).rejects.toMatchObject({ message: INVALID_VERIFICATION_CODE_MESSAGE });
    });

    it('bloqueia após 5 tentativas incorretas e exige novo código', async () => {
      const challenge = makeChallenge();
      transactionalUserRepository.findOne.mockResolvedValue(makeUser());
      transactionalTokenRepository.findOne.mockResolvedValue(challenge);

      for (let i = 0; i < 4; i += 1) {
        await expect(
          service.verifyCode('ana@example.com', '000000'),
        ).rejects.toMatchObject({ message: INVALID_VERIFICATION_CODE_MESSAGE });
      }

      await expect(
        service.verifyCode('ana@example.com', '000000'),
      ).rejects.toMatchObject({
        status: 429,
        message: CODE_ATTEMPTS_EXCEEDED_MESSAGE,
      });

      // Mesmo o código correto é recusado depois do limite.
      await expect(
        service.verifyCode('ana@example.com', '123456'),
      ).rejects.toMatchObject({
        status: 429,
        message: CODE_ATTEMPTS_EXCEEDED_MESSAGE,
      });
    });

    it('não revela se o e-mail existe', async () => {
      transactionalUserRepository.findOne.mockResolvedValue(null);

      await expect(
        service.verifyCode('ninguem@example.com', '123456'),
      ).rejects.toMatchObject({ message: INVALID_VERIFICATION_CODE_MESSAGE });
    });

    it('promove o pendingEmail quando o código foi enviado para ele', async () => {
      const user = makeUser({ pendingEmail: 'nova@example.com' });
      const challenge = makeChallenge();
      transactionalUserRepository.findOne
        .mockResolvedValueOnce(user)
        .mockResolvedValueOnce(null);
      transactionalTokenRepository.findOne.mockResolvedValue(challenge);

      const result = await service.verifyCode('nova@example.com', '123456');

      expect(user.email).toBe('nova@example.com');
      expect(user.pendingEmail).toBeNull();
      expect(user.emailVerifiedAt).toBeInstanceOf(Date);
      expect(result.email).toBe('nova@example.com');
      expect(auditLog.record).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'email.change.confirmed' }),
      );
    });
  });

  describe('assertVerified', () => {
    it('não lança para usuário verificado', async () => {
      userRepository.findOne.mockResolvedValue(
        makeUser({ emailVerifiedAt: new Date() }),
      );

      await expect(service.assertVerified('user-1')).resolves.toBeUndefined();
    });

    it('lança EMAIL_NOT_VERIFIED para usuário não verificado', async () => {
      userRepository.findOne.mockResolvedValue(makeUser());

      await expect(service.assertVerified('user-1')).rejects.toMatchObject({
        message: 'EMAIL_NOT_VERIFIED',
        status: 403,
      });
      await expect(service.assertVerified('user-1')).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });

    it('lança NotFound para usuário inexistente', async () => {
      userRepository.findOne.mockResolvedValue(null);

      await expect(service.assertVerified('missing')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });
});
