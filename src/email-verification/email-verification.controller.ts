import {
  BadRequestException,
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
  Request,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { getClientIp } from '../common/http/client-ip';
import { VerifyEmailDto } from './dto/verify-email.dto';
import { ResendVerificationDto } from './dto/resend-verification.dto';
import {
  EmailVerificationService,
  type ResendVerificationResult,
  type VerifyEmailResult,
} from './email-verification.service';
import {
  ResendVerificationThrottleGuard,
  VerifyEmailThrottleGuard,
} from './email-verification-throttle.guard';
import { OptionalJwtAuthGuard } from './optional-jwt-auth.guard';

@ApiTags('auth')
@Controller('auth')
export class EmailVerificationController {
  constructor(private readonly emailVerification: EmailVerificationService) {}

  @Post('verify-email')
  @HttpCode(HttpStatus.OK)
  @UseGuards(VerifyEmailThrottleGuard)
  @ApiOperation({
    summary: 'Confirma o e-mail com código de 6 dígitos (ou token legado)',
  })
  @ApiResponse({ status: 200, description: 'E-mail verificado' })
  @ApiResponse({
    status: 400,
    description: 'Código/token inválido, expirado ou já usado',
  })
  @ApiResponse({ status: 429, description: 'Muitas tentativas' })
  @ApiResponse({ status: 503, description: 'Falha ao enviar e-mail' })
  async verify(
    @Body() dto: VerifyEmailDto,
    @Request() req: any,
  ): Promise<VerifyEmailResult> {
    const ip = getClientIp(req);

    if (dto.token) {
      return this.emailVerification.verify(dto.token, ip);
    }

    if (dto.email && dto.code) {
      return this.emailVerification.verifyCode(dto.email, dto.code, ip);
    }

    throw new BadRequestException(
      'Informe o e-mail e o código de verificação recebido por e-mail.',
    );
  }

  @Post('resend-verification')
  @HttpCode(HttpStatus.OK)
  @UseGuards(OptionalJwtAuthGuard, ResendVerificationThrottleGuard)
  @ApiOperation({
    summary: 'Reenvia o link de verificação (autenticado ou por e-mail)',
    description:
      'Resposta sempre genérica para não revelar se o e-mail está cadastrado. Cooldown de 60s e limite por hora por usuário/IP.',
  })
  @ApiResponse({ status: 200, description: 'Solicitação processada' })
  @ApiResponse({ status: 429, description: 'Limite de reenvios excedido' })
  async resend(
    @Body() dto: ResendVerificationDto,
    @Request() req: any,
    @Headers('accept-language') acceptLanguage?: string,
  ): Promise<ResendVerificationResult> {
    return this.emailVerification.resend({
      userId: req.user?.id,
      email: dto.email,
      locale: this.emailVerification.localeFromHeader(acceptLanguage),
      requesterIp: getClientIp(req),
    });
  }
}
