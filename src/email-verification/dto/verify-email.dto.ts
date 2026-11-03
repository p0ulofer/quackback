import { IsEmail, IsOptional, IsString, MaxLength } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

/**
 * Aceita o fluxo novo por código (`email` + `code`) e mantém o fluxo legado
 * por link (`token`), para que e-mails já enviados continuem válidos.
 */
export class VerifyEmailDto {
  @ApiPropertyOptional({
    description: 'Código de 6 dígitos recebido por e-mail',
    example: '123456',
  })
  @IsOptional()
  @IsString()
  @MaxLength(6)
  code?: string;

  @ApiPropertyOptional({
    description: 'E-mail que recebeu o código',
    example: 'joao@email.com',
  })
  @IsOptional()
  @IsEmail()
  email?: string;

  @ApiPropertyOptional({
    description: 'Token do link de verificação (fluxo legado)',
    example: 'a'.repeat(64),
  })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  token?: string;
}
