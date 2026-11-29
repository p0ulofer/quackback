import {
  BadRequestException,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { AuthService } from './auth.service';
import { UsersService } from '../users/users.service';
import { EmailVerificationService } from '../email-verification/email-verification.service';
import { User } from '../users/user.entity';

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

describe('AuthService', () => {
  let service: AuthService;
  let usersService: {
    normalizeEmail: jest.Mock;
    create: jest.Mock;
    toPublic: jest.Mock;
    validatePassword: jest.Mock;
    findById: jest.Mock;
    delete: jest.Mock;
  };
  let jwtService: { signAsync: jest.Mock };
  let emailVerification: {
    assertRegistrationEmail: jest.Mock;
    sendInitialVerification: jest.Mock;
    localeFromHeader: jest.Mock;
  };

  beforeEach(() => {
    usersService = {
      normalizeEmail: jest.fn((email: string) => email.trim().toLowerCase()),
      create: jest.fn(),
      toPublic: jest.fn((user: User) => ({
        id: user.id,
        name: user.name,
        email: user.email,
        emailVerified: user.emailVerifiedAt !== null,
        emailVerifiedAt: user.emailVerifiedAt,
        pendingEmail: user.pendingEmail,
      })),
      validatePassword: jest.fn(),
      findById: jest.fn(),
      delete: jest.fn().mockResolvedValue(undefined),
    };
    jwtService = {
      signAsync: jest.fn(async () => 'signed-token'),
    };
    emailVerification = {
      assertRegistrationEmail: jest.fn(async (email: string) => email),
      sendInitialVerification: jest.fn().mockResolvedValue(undefined),
      localeFromHeader: jest.fn(() => 'pt-BR'),
    };
    const config = {
      get: jest.fn((_key: string, fallback?: string) => fallback),
    };

    service = new AuthService(
      usersService as unknown as UsersService,
      jwtService as unknown as JwtService,
      config as unknown as ConfigService,
      emailVerification as unknown as EmailVerificationService,
    );
  });

  const dto = {
    name: 'Ana',
    email: '  Ana@Example.COM ',
    password: 'SenhaForte123!',
  };

  describe('register', () => {
    it('normaliza o e-mail, valida a entrega e enfileira a verificação', async () => {
      const user = makeUser();
      usersService.create.mockResolvedValue(user);

      const result = await service.register(dto, 'en-US');

      expect(emailVerification.assertRegistrationEmail).toHaveBeenCalledWith(
        'ana@example.com',
      );
      expect(usersService.create).toHaveBeenCalledWith({
        ...dto,
        email: 'ana@example.com',
      });
      expect(emailVerification.sendInitialVerification).toHaveBeenCalledWith(
        user,
        'pt-BR',
      );
      expect(result).toMatchObject({
        user: { email: 'ana@example.com', emailVerified: false },
        accessToken: 'signed-token',
        refreshToken: 'signed-token',
      });
    });

    it('não cria a conta quando o e-mail é descartável/sem MX', async () => {
      emailVerification.assertRegistrationEmail.mockRejectedValue(
        new BadRequestException('E-mails descartáveis não são permitidos.'),
      );

      await expect(service.register(dto as any)).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(usersService.create).not.toHaveBeenCalled();
      expect(emailVerification.sendInitialVerification).not.toHaveBeenCalled();
    });

    it('remove a conta recém-criada e propaga o erro quando o envio falha', async () => {
      const user = makeUser();
      usersService.create.mockResolvedValue(user);
      emailVerification.sendInitialVerification.mockRejectedValue(
        new Error('provedor indisponível'),
      );

      await expect(service.register(dto as any)).rejects.toThrow(
        'provedor indisponível',
      );
      expect(usersService.delete).toHaveBeenCalledWith('user-1');
    });
  });

  describe('login', () => {
    it('bloqueia login de conta não verificada com EMAIL_NOT_VERIFIED', async () => {
      usersService.validatePassword.mockResolvedValue(makeUser());

      await expect(
        service.login({
          email: 'ana@example.com',
          password: 'SenhaForte123!',
        }),
      ).rejects.toMatchObject({
        status: 403,
        message: 'EMAIL_NOT_VERIFIED',
      });
      await expect(
        service.login({
          email: 'ana@example.com',
          password: 'SenhaForte123!',
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('permite login de conta verificada', async () => {
      usersService.validatePassword.mockResolvedValue(
        makeUser({ emailVerifiedAt: new Date() }),
      );

      const result = await service.login({
        email: 'ana@example.com',
        password: 'SenhaForte123!',
      });

      expect(result.user).toMatchObject({ emailVerified: true });
    });

    it('rejeita credenciais inválidas', async () => {
      usersService.validatePassword.mockResolvedValue(null);

      await expect(
        service.login({ email: 'ana@example.com', password: 'errada' }),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    });
  });

  describe('getProfile', () => {
    it('devolve o usuário público com o estado de verificação', async () => {
      usersService.findById.mockResolvedValue(
        makeUser({ pendingEmail: 'nova@example.com' }),
      );

      const profile = await service.getProfile('user-1');

      expect(profile).toMatchObject({
        id: 'user-1',
        emailVerified: false,
        pendingEmail: 'nova@example.com',
      });
    });
  });
});
