import {
  ForbiddenException,
  Injectable,
  UnauthorizedException,
  NotFoundException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';

import { UsersService } from '../users/users.service';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { JwtPayload } from './jwt.strategy';
import { DeleteAccountDto } from './dto/delete-account.dto';
import {
  EMAIL_NOT_VERIFIED,
  EmailVerificationService,
} from '../email-verification/email-verification.service';

@Injectable()
export class AuthService {
  constructor(
    private readonly usersService: UsersService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly emailVerification: EmailVerificationService,
  ) {}

  async register(registerDto: RegisterDto, acceptLanguage?: string) {
    const email = this.usersService.normalizeEmail(registerDto.email);
    // Valida descartáveis/MX antes de criar a conta. Erros claros de validação.
    await this.emailVerification.assertRegistrationEmail(email);

    const user = await this.usersService.create({ ...registerDto, email });
    const tokens = await this.generateTokens(user.id, user.email);

    try {
      await this.emailVerification.sendInitialVerification(
        user,
        this.emailVerification.localeFromHeader(acceptLanguage),
      );
    } catch (error) {
      // Evita conta órfã quando o provedor de e-mail está indisponível. O
      // erro (502/503) é propagado para o cliente em vez de falhar em
      // silêncio; o usuário pode tentar o cadastro novamente.
      try {
        await this.usersService.delete(user.id);
      } catch {
        // Melhor esforço: preserva o erro original de e-mail.
      }
      throw error;
    }

    return {
      user: this.usersService.toPublic(user),
      ...tokens,
    };
  }

  async login(loginDto: LoginDto) {
    const user = await this.usersService.validatePassword(
      loginDto.email,
      loginDto.password,
    );

    if (!user) {
      throw new UnauthorizedException('Email ou senha inválidos');
    }

    // Contas só podem autenticar após confirmar o código enviado por e-mail.
    if (user.emailVerifiedAt === null) {
      throw new ForbiddenException(EMAIL_NOT_VERIFIED);
    }

    const tokens = await this.generateTokens(user.id, user.email);
    return {
      user: this.usersService.toPublic(user),
      ...tokens,
    };
  }

  async refreshTokens(refreshToken: string) {
    try {
      const payload = this.jwtService.verify(refreshToken, {
        secret:
          this.configService.get<string>('JWT_REFRESH_SECRET') ||
          'quacksec-refresh-secret',
      });

      const user = await this.usersService.findById(payload.sub);
      const tokens = await this.generateTokens(user.id, user.email);
      return tokens;
    } catch {
      throw new UnauthorizedException('Refresh token inválido');
    }
  }

  async logout() {
    return { message: 'Logout realizado com sucesso' };
  }

  async getProfile(userId: string) {
    const user = await this.usersService.findById(userId);
    return this.usersService.toPublic(user);
  }

  private async generateTokens(userId: string, email: string) {
    const payload: JwtPayload = { sub: userId, email };

    const accessExpiration = this.configService.get<string>(
      'JWT_ACCESS_EXPIRATION',
      '15m',
    );
    const refreshExpiration = this.configService.get<string>(
      'JWT_REFRESH_EXPIRATION',
      '7d',
    );

    const [accessToken, refreshToken] = await Promise.all([
      this.jwtService.signAsync(payload, {
        secret:
          this.configService.get<string>('JWT_SECRET') || 'quacksec-jwt-secret',
        expiresIn: accessExpiration as any,
      }),
      this.jwtService.signAsync(payload, {
        secret:
          this.configService.get<string>('JWT_REFRESH_SECRET') ||
          'quacksec-refresh-secret',
        expiresIn: refreshExpiration as any,
      }),
    ]);

    return { accessToken, refreshToken };
  }
}
