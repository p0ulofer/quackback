import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  HttpCode,
  HttpStatus,
  UseGuards,
  Request,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
} from '@nestjs/swagger';
import { ScansService } from './scans.service';
import { CreateScanDto } from './dto/create-scan.dto';
import { Scan } from './scan.entity';
import { ThrottleGuard } from '../common/guards/throttle.guard';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { EmailVerifiedGuard } from '../email-verification/email-verified.guard';
import { getClientIp } from '../common/http/client-ip';

@ApiTags('scans')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('scans')
export class ScansController {
  constructor(private readonly scansService: ScansService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(ThrottleGuard, EmailVerifiedGuard)
  @ApiOperation({ summary: 'Create a new scan' })
  @ApiResponse({ status: 201, description: 'Scan created successfully' })
  @ApiResponse({
    status: 403,
    description:
      'Host sem domínio verificado do usuário (ou fora de DEMO_TARGETS)',
  })
  async create(
    @Request() req: any,
    @Body() createScanDto: CreateScanDto,
  ): Promise<Scan> {
    return this.scansService.create(
      req.user.id,
      createScanDto,
      getClientIp(req),
    );
  }

  @Get()
  @ApiOperation({ summary: 'List all scans for current user' })
  async findAll(@Request() req: any): Promise<Scan[]> {
    return this.scansService.findAllByUser(req.user.id);
  }

  @Get('dashboard')
  @ApiOperation({ summary: 'Get dashboard statistics for current user' })
  async getDashboard(@Request() req: any) {
    return this.scansService.getDashboardStats(req.user.id);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get scan by ID' })
  async findOne(@Param('id') id: string, @Request() req: any): Promise<Scan> {
    return this.scansService.findOneByUser(id, req.user.id);
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Cancel a scan (owner only)',
    description:
      'Cancela um scan pendente (remove o job da fila) ou em execução ' +
      '(aborta e mata os processos dos scanners). Idempotente: repetir o ' +
      'cancelamento responde 200 com mensagem; cancelar scan já finalizado ' +
      'responde 409.',
  })
  @ApiResponse({
    status: 200,
    description:
      'Scan cancelado, já cancelado, ou cancelamento em andamento (idempotente)',
  })
  @ApiResponse({ status: 403, description: 'Scan pertence a outro usuário' })
  @ApiResponse({ status: 404, description: 'Scan não encontrado' })
  @ApiResponse({
    status: 409,
    description: 'Scan já finalizado (completed/failed) — não cancelável',
  })
  async cancel(
    @Param('id') id: string,
    @Request() req: any,
  ): Promise<{ message: string; scan: Scan }> {
    return this.scansService.cancel(id, req.user.id);
  }
}
