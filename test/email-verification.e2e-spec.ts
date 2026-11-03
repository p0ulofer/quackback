import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import request from 'supertest';
import { App } from 'supertest/types';

import { EmailVerificationController } from '../src/email-verification/email-verification.controller';
import {
  CODE_ATTEMPTS_EXCEEDED_MESSAGE,
  EMAIL_NOT_VERIFIED,
  EmailVerificationService,
  hashVerificationCode,
  hashVerificationToken,
  INVALID_VERIFICATION_CODE_MESSAGE,
} from '../src/email-verification/email-verification.service';
import { EmailVerificationToken } from '../src/email-verification/email-verification-token.entity';
import { EmailValidationService } from '../src/email-verification/email-validation.service';
import { EmailVerifiedGuard } from '../src/email-verification/email-verified.guard';
import {
  ResendVerificationThrottleGuard,
  VerifyEmailThrottleGuard,
} from '../src/email-verification/email-verification-throttle.guard';
import { OptionalJwtAuthGuard } from '../src/email-verification/optional-jwt-auth.guard';
import { EmailService } from '../src/email/email.service';
import { AuditLogService } from '../src/audit-log/audit-log.service';
import { User } from '../src/users/user.entity';

const TOKEN = 'a'.repeat(64);
const SECRET = 'e2e-hash-secret';
const GENERIC = 'Se o e-mail existir e não estiver verificado';
const USER = {
  id: 'user-1',
  name: 'Ana',
  email: 'ana@example.com',
  emailVerifiedAt: null,
  pendingEmail: null,
} as User;

function makeChallenge(overrides: Partial<EmailVerificationToken> = {}) {
  return {
    id: 'token-1',
    userId: 'user-1',
    tokenHash: hashVerificationToken(TOKEN),
    codeHash: hashVerificationCode('123456', SECRET),
    expiresAt: new Date(Date.now() + 3_600_000),
    codeExpiresAt: new Date(Date.now() + 600_000),
    attempts: 0,
    usedAt: null,
    createdAt: new Date(),
    ...overrides,
  } as EmailVerificationToken;
}

describe('Email verification (e2e)', () => {
  let app: INestApplication<App>;
  let userRepository: { findOne: jest.Mock };
  let tokenRepository: { findOne: jest.Mock; count: jest.Mock };
  let transactionTokenRepository: {
    findOne: jest.Mock;
    save: jest.Mock;
    update: jest.Mock;
  };
  let transactionUserRepository: { findOne: jest.Mock; save: jest.Mock };
  let emailService: { sendVerificationCode: jest.Mock };

  beforeEach(async () => {
    userRepository = {
      findOne: jest.fn().mockResolvedValue(null),
    };
    tokenRepository = {
      findOne: jest.fn().mockResolvedValue(null),
      count: jest.fn().mockResolvedValue(0),
      create: jest.fn((input) => input),
      save: jest.fn(async (input) => input),
      update: jest.fn().mockResolvedValue({ affected: 0 }),
    } as any;
    transactionTokenRepository = {
      findOne: jest.fn().mockResolvedValue(null),
      save: jest.fn(async (input) => input),
      update: jest.fn().mockResolvedValue({ affected: 0 }),
    };
    transactionUserRepository = {
      findOne: jest.fn().mockResolvedValue(null),
      save: jest.fn(async (input) => input),
    };
    emailService = {
      sendVerificationCode: jest.fn().mockResolvedValue(undefined),
    };

    const moduleFixture: TestingModule = await Test.createTestingModule({
      controllers: [EmailVerificationController],
      providers: [
        EmailVerificationService,
        EmailVerifiedGuard,
        VerifyEmailThrottleGuard,
        ResendVerificationThrottleGuard,
        {
          provide: getRepositoryToken(EmailVerificationToken),
          useValue: tokenRepository,
        },
        { provide: getRepositoryToken(User), useValue: userRepository },
        {
          provide: DataSource,
          useValue: {
            transaction: async (callback: (manager: any) => Promise<any>) =>
              callback({
                getRepository: (entity: unknown) =>
                  entity === EmailVerificationToken
                    ? transactionTokenRepository
                    : transactionUserRepository,
              }),
          },
        },
        { provide: EmailService, useValue: emailService },
        {
          provide: AuditLogService,
          useValue: { record: jest.fn().mockResolvedValue(undefined) },
        },
        {
          provide: ConfigService,
          useValue: {
            get: (key: string) =>
              ({
                EMAIL_VERIFICATION_TTL_HOURS: '24',
                EMAIL_VERIFICATION_CODE_TTL_MINUTES: '10',
                EMAIL_VERIFICATION_HASH_SECRET: SECRET,
                APP_URL: 'http://localhost:3000',
              })[key],
          },
        },
        {
          provide: EmailValidationService,
          useValue: {
            normalize: (email: string) => email.trim().toLowerCase(),
            assertDeliverable: async (email: string) =>
              email.trim().toLowerCase(),
          },
        },
      ],
    })
      .overrideGuard(OptionalJwtAuthGuard)
      .useValue({ canActivate: () => true })
      .compile();

    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true }),
    );
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  describe('POST /auth/verify-email (código)', () => {
    it('confirma o e-mail com o código correto e devolve 200', async () => {
      const user = { ...USER };
      transactionTokenRepository.findOne.mockResolvedValue(makeChallenge());
      transactionUserRepository.findOne.mockResolvedValue(user);

      const response = await request(app.getHttpServer())
        .post('/auth/verify-email')
        .send({ email: 'Ana@Example.com', code: '123456' })
        .expect(200);

      expect(response.body).toEqual({
        message: 'E-mail verificado com sucesso.',
        email: 'ana@example.com',
      });
      expect(user.emailVerifiedAt).toBeInstanceOf(Date);
    });

    it('rejeita código errado com 400 e mensagem genérica', async () => {
      transactionTokenRepository.findOne.mockResolvedValue(makeChallenge());
      transactionUserRepository.findOne.mockResolvedValue({ ...USER });

      const response = await request(app.getHttpServer())
        .post('/auth/verify-email')
        .send({ email: 'ana@example.com', code: '000000' })
        .expect(400);

      expect(response.body.message).toBe(INVALID_VERIFICATION_CODE_MESSAGE);
    });

    it('rejeita código expirado com 400 e a mesma mensagem', async () => {
      transactionTokenRepository.findOne.mockResolvedValue(
        makeChallenge({ codeExpiresAt: new Date(Date.now() - 1_000) }),
      );
      transactionUserRepository.findOne.mockResolvedValue({ ...USER });

      const response = await request(app.getHttpServer())
        .post('/auth/verify-email')
        .send({ email: 'ana@example.com', code: '123456' })
        .expect(400);

      expect(response.body.message).toBe(INVALID_VERIFICATION_CODE_MESSAGE);
    });

    it('bloqueia com 429 após 5 tentativas incorretas', async () => {
      const challenge = makeChallenge();
      transactionTokenRepository.findOne.mockResolvedValue(challenge);
      transactionUserRepository.findOne.mockResolvedValue({ ...USER });

      for (let i = 0; i < 4; i += 1) {
        await request(app.getHttpServer())
          .post('/auth/verify-email')
          .send({ email: 'ana@example.com', code: '000000' })
          .expect(400);
      }

      const response = await request(app.getHttpServer())
        .post('/auth/verify-email')
        .send({ email: 'ana@example.com', code: '000000' })
        .expect(429);

      expect(response.body.message).toBe(CODE_ATTEMPTS_EXCEEDED_MESSAGE);
      expect(response.body.code).toBe('EMAIL_CODE_ATTEMPTS_EXCEEDED');
    });

    it('exige e-mail e código quando não há token', async () => {
      const response = await request(app.getHttpServer())
        .post('/auth/verify-email')
        .send({ email: 'ana@example.com' })
        .expect(400);

      expect(response.body.message).toContain('código');
    });
  });

  describe('POST /auth/verify-email (link legado)', () => {
    it('rejeita token com formato inválido', async () => {
      const response = await request(app.getHttpServer())
        .post('/auth/verify-email')
        .send({ token: 'curto' })
        .expect(400);

      expect(response.body.message).toBe(
        'Link de verificação inválido ou expirado.',
      );
    });

    it('devolve a mesma mensagem para token inexistente', async () => {
      const response = await request(app.getHttpServer())
        .post('/auth/verify-email')
        .send({ token: TOKEN })
        .expect(400);

      expect(response.body.message).toBe(
        'Link de verificação inválido ou expirado.',
      );
    });

    it('confirma o e-mail com token válido e devolve 200', async () => {
      transactionTokenRepository.findOne.mockResolvedValue(makeChallenge());
      const user = { ...USER };
      transactionUserRepository.findOne.mockResolvedValue(user);

      const response = await request(app.getHttpServer())
        .post('/auth/verify-email')
        .send({ token: TOKEN })
        .expect(200);

      expect(response.body).toEqual({
        message: 'E-mail verificado com sucesso.',
        email: 'ana@example.com',
      });
      expect(user.emailVerifiedAt).toBeInstanceOf(Date);
    });

    it('aplica rate limit por IP após 10 tentativas por minuto', async () => {
      for (let i = 0; i < 10; i += 1) {
        await request(app.getHttpServer())
          .post('/auth/verify-email')
          .set('x-forwarded-for', '203.0.113.10')
          .send({ token: TOKEN })
          .expect(400);
      }

      const response = await request(app.getHttpServer())
        .post('/auth/verify-email')
        .set('x-forwarded-for', '203.0.113.10')
        .send({ token: TOKEN })
        .expect(429);

      expect(response.body.retryAfterSeconds).toBeGreaterThan(0);
    });
  });

  describe('POST /auth/resend-verification', () => {
    it('responde de forma genérica para e-mail não cadastrado', async () => {
      userRepository.findOne.mockResolvedValue(null);

      const response = await request(app.getHttpServer())
        .post('/auth/resend-verification')
        .send({ email: 'ninguem@example.com' })
        .expect(200);

      expect(response.body.message).toContain(GENERIC);
      expect(JSON.stringify(response.body)).not.toContain(
        'ninguem@example.com',
      );
      expect(emailService.sendVerificationCode).not.toHaveBeenCalled();
    });

    it('responde genericamente sem e-mail (anônimo)', async () => {
      const response = await request(app.getHttpServer())
        .post('/auth/resend-verification')
        .send({})
        .expect(200);

      expect(response.body.message).toContain(GENERIC);
    });

    it('rejeita e-mail com formato inválido', async () => {
      await request(app.getHttpServer())
        .post('/auth/resend-verification')
        .send({ email: 'nao-e-email' })
        .expect(400);
    });

    it('ignora campos desconhecidos (whitelist)', async () => {
      const response = await request(app.getHttpServer())
        .post('/auth/resend-verification')
        .send({ email: 'ninguem@example.com', admin: true })
        .expect(200);

      expect(response.body.message).toContain(GENERIC);
    });

    it('aplica rate limit de reenvio após 5 requisições por minuto', async () => {
      for (let i = 0; i < 5; i += 1) {
        await request(app.getHttpServer())
          .post('/auth/resend-verification')
          .set('x-forwarded-for', '203.0.113.20')
          .send({ email: 'ninguem@example.com' })
          .expect(200);
      }

      await request(app.getHttpServer())
        .post('/auth/resend-verification')
        .set('x-forwarded-for', '203.0.113.20')
        .send({ email: 'ninguem@example.com' })
        .expect(429);
    });
  });

  it('expõe o código estável EMAIL_NOT_VERIFIED para o frontend', () => {
    expect(EMAIL_NOT_VERIFIED).toBe('EMAIL_NOT_VERIFIED');
  });
});
