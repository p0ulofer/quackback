import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Request,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { getClientIp } from '../common/http/client-ip';
import { DomainVerifyThrottleGuard } from './domain-verify-throttle.guard';
import { EmailVerifiedGuard } from '../email-verification/email-verified.guard';
import { DomainResponse, DomainsService } from './domains.service';
import { CreateDomainDto } from './dto/create-domain.dto';
import { VerifyDomainDto } from './dto/verify-domain.dto';

@ApiTags('domains')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('domains')
export class DomainsController {
  constructor(private readonly domainsService: DomainsService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(EmailVerifiedGuard)
  @ApiOperation({
    summary: 'Cadastra um domínio e retorna as instruções de verificação',
    description:
      'Cria (ou reutiliza) um desafio pendente. O usuário deve publicar o token em um registro TXT _quacksec-challenge.<host> (aceito também no apex) ou no arquivo /.well-known/quacksec-verification.txt. IP literal, localhost e sufixos públicos são rejeitados; sufixos privados (vercel.app/onrender.com) aceitam apenas arquivo.',
  })
  @ApiResponse({ status: 201, description: 'Desafio criado/reutilizado' })
  @ApiResponse({ status: 400, description: 'Hostname inválido' })
  @ApiResponse({ status: 403, description: 'Limite de domínios atingido' })
  async create(
    @Request() req: any,
    @Body() dto: CreateDomainDto,
  ): Promise<DomainResponse> {
    return this.domainsService.create(req.user.id, dto, {
      requesterIp: getClientIp(req),
    });
  }

  @Get()
  @ApiOperation({ summary: 'Lista os domínios do usuário e suas instruções' })
  @ApiResponse({ status: 200, description: 'Lista de domínios' })
  async findAll(@Request() req: any): Promise<DomainResponse[]> {
    return this.domainsService.findAllByUser(req.user.id);
  }

  @Post(':id/verify')
  @HttpCode(HttpStatus.OK)
  @UseGuards(DomainVerifyThrottleGuard, EmailVerifiedGuard)
  @ApiOperation({
    summary: 'Executa a verificação de propriedade (dns ou file)',
    description:
      'Rate limit: 5 tentativas/minuto por usuário + cooldown de 10s entre tentativas. dns consulta TXT no host e no apex; file busca http(s)://<host>/.well-known/quacksec-verification.txt (5s, 4 KB, SSRF e redirect só no mesmo host).',
  })
  @ApiResponse({ status: 200, description: 'Resultado da verificação' })
  @ApiResponse({ status: 400, description: 'Método inválido para o host' })
  @ApiResponse({ status: 404, description: 'Domínio não encontrado' })
  @ApiResponse({ status: 429, description: 'Rate limit/cooldown' })
  async verify(
    @Param('id') id: string,
    @Request() req: any,
    @Body() dto: VerifyDomainDto,
  ): Promise<DomainResponse> {
    return this.domainsService.verify(id, req.user.id, dto, {
      requesterIp: getClientIp(req),
    });
  }

  @Delete(':id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Remove um domínio do usuário' })
  @ApiResponse({ status: 200, description: 'Domínio removido' })
  @ApiResponse({ status: 404, description: 'Domínio não encontrado' })
  async remove(
    @Param('id') id: string,
    @Request() req: any,
  ): Promise<{ message: string }> {
    return this.domainsService.remove(id, req.user.id, {
      requesterIp: getClientIp(req),
    });
  }
}
