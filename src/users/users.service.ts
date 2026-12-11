import {
  Injectable,
  NotFoundException,
  ConflictException,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as bcrypt from 'bcrypt';
import { User } from './user.entity';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import { DeleteAccountDto } from '../auth/dto/delete-account.dto';
import { EmailVerificationService } from '../email-verification/email-verification.service';

export interface UpdateUserContext {
  requesterIp?: string;
  acceptLanguage?: string;
}

@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    private readonly emailVerification: EmailVerificationService,
  ) {}

  normalizeEmail(email: string): string {
    return email.trim().toLowerCase();
  }

  async create(createUserDto: CreateUserDto): Promise<User> {
    const email = this.normalizeEmail(createUserDto.email);
    const existing = await this.userRepository.findOne({
      where: { email },
    });

    if (existing) {
      throw new ConflictException('Email já está em uso');
    }

    const passwordHash = await bcrypt.hash(createUserDto.password, 12);

    const user = this.userRepository.create({
      name: createUserDto.name,
      email,
      emailVerifiedAt: null,
      pendingEmail: null,
      passwordHash,
    });

    return this.userRepository.save(user);
  }

  async findById(id: string): Promise<User> {
    const user = await this.userRepository.findOne({ where: { id } });
    if (!user) {
      throw new NotFoundException('Usuário não encontrado');
    }
    return user;
  }

  async findByEmail(email: string): Promise<User | null> {
    return this.userRepository.findOne({
      where: { email: this.normalizeEmail(email) },
    });
  }

  async update(
    id: string,
    updateUserDto: UpdateUserDto,
    context?: UpdateUserContext,
  ): Promise<User> {
    const user = await this.findById(id);

    const isPasswordValid = await bcrypt.compare(
      updateUserDto.password,
      user.passwordHash,
    );

    if (!isPasswordValid) {
      throw new UnauthorizedException('Senha incorreta.');
    }

    let requestedEmail: string | null = null;
    if (updateUserDto.email) {
      requestedEmail = this.normalizeEmail(updateUserDto.email);
      if (requestedEmail !== user.email) {
        // Depois da verificação o endereço é a identidade da conta: não pode
        // ser trocado pelo próprio usuário. Antes da verificação a troca é a
        // saída para quem digitou o e-mail errado e não recebeu o código.
        if (
          user.emailVerifiedAt !== null &&
          user.emailVerifiedAt !== undefined
        ) {
          throw new ForbiddenException(
            'Não é possível alterar o e-mail após a verificação da conta.',
          );
        }

        const existing = await this.userRepository.findOne({
          where: [{ email: requestedEmail }, { pendingEmail: requestedEmail }],
        });
        if (existing && existing.id !== user.id) {
          throw new ConflictException('Email já está em uso');
        }

        // A validação de descartáveis/MX acontece ANTES de prometer a troca.
        await this.emailVerification.assertRegistrationEmail(requestedEmail);
      } else {
        requestedEmail = null;
      }
    }

    if (updateUserDto.name !== undefined) {
      user.name = updateUserDto.name;
    }
    if (requestedEmail) {
      // Só vira `email` depois que o usuário confirmar o código enviado ao
      // novo endereço. Enquanto isso, o e-mail antigo continua valendo.
      user.pendingEmail = requestedEmail;
    }

    const saved = await this.userRepository.save(user);

    if (requestedEmail) {
      await this.emailVerification.requestEmailChange(
        saved,
        requestedEmail,
        this.emailVerification.localeFromHeader(context?.acceptLanguage),
        context?.requesterIp,
      );
    }

    return saved;
  }

  async changePassword(
    id: string,
    changePasswordDto: ChangePasswordDto,
  ): Promise<void> {
    const user = await this.findById(id);

    const isPasswordValid = await bcrypt.compare(
      changePasswordDto.currentPassword,
      user.passwordHash,
    );

    if (!isPasswordValid) {
      throw new UnauthorizedException('Senha atual incorreta');
    }

    user.passwordHash = await bcrypt.hash(changePasswordDto.newPassword, 12);
    await this.userRepository.save(user);
  }

  async remove(id: string): Promise<void> {
    const user = await this.findById(id);
    await this.userRepository.remove(user);
  }

  async validatePassword(
    email: string,
    password: string,
  ): Promise<User | null> {
    const user = await this.findByEmail(email);
    if (!user) {
      return null;
    }

    const isPasswordValid = await bcrypt.compare(password, user.passwordHash);
    if (!isPasswordValid) {
      return null;
    }

    return user;
  }
  async removeWithPasswordCheck(
    userId: string,
    dto: DeleteAccountDto,
  ): Promise<void> {
    const user = await this.findById(userId);

    if (!user) {
      throw new NotFoundException('Usuário não encontrado.');
    }

    const validatedUser = await this.validatePassword(user.email, dto.password);

    if (!validatedUser) {
      throw new UnauthorizedException('Senha incorreta.');
    }

    await this.remove(userId);
  }

  async delete(userId: string): Promise<void> {
    await this.userRepository.delete(userId);
  }

  /** Payload público do usuário (sem hash de senha). */
  toPublic(user: User) {
    return {
      id: user.id,
      name: user.name,
      email: user.email,
      emailVerified: user.emailVerifiedAt !== null,
      emailVerifiedAt: user.emailVerifiedAt,
      pendingEmail: user.pendingEmail,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    };
  }
}
