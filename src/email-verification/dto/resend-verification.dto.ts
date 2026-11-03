import { IsEmail, IsOptional } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

export class ResendVerificationDto {
  @ApiPropertyOptional({
    description:
      'E-mail para reenvio quando o usuário ainda não está autenticado. A resposta é sempre genérica.',
    example: 'joao@email.com',
  })
  @IsOptional()
  @IsEmail()
  email?: string;
}
