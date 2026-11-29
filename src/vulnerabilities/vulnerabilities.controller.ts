import {
  Controller,
  Get,
  Param,
  Query,
  Patch,
  Body,
  UseGuards,
  Request,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiQuery,
  ApiBearerAuth,
} from '@nestjs/swagger';
import { VulnerabilitiesService } from './vulnerabilities.service';
import { Vulnerability } from './vulnerability.entity';
import { Severity, VulnerabilityStatus, ScanModule } from '../common/enums';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';

@ApiTags('vulnerabilities')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('vulnerabilities')
export class VulnerabilitiesController {
  constructor(private readonly vulnsService: VulnerabilitiesService) {}

  @Get()
  @ApiOperation({
    summary: 'List all vulnerabilities for current user with optional filters',
  })
  @ApiQuery({ name: 'severity', required: false, enum: Severity })
  @ApiQuery({ name: 'status', required: false, enum: VulnerabilityStatus })
  @ApiQuery({ name: 'search', required: false, type: String })
  @ApiQuery({ name: 'applicationId', required: false, type: String })
  @ApiQuery({ name: 'module', required: false, enum: ScanModule })
  @ApiQuery({ name: 'urgent', required: false, type: Boolean })
  async findAll(
    @Request() req: any,
    @Query('severity') severity?: Severity,
    @Query('status') status?: VulnerabilityStatus,
    @Query('search') search?: string,
    @Query('applicationId') applicationId?: string,
    @Query('module') module?: ScanModule,
    @Query('urgent') urgent?: string,
  ): Promise<Vulnerability[]> {
    return this.vulnsService.findAllByUser(req.user.id, {
      severity,
      status,
      search,
      applicationId,
      module,
      urgent: urgent === 'true',
    });
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get vulnerability by ID' })
  async findOne(
    @Param('id') id: string,
    @Request() req: any,
  ): Promise<Vulnerability> {
    return this.vulnsService.findOneByUser(id, req.user.id);
  }

  @Patch(':id/status')
  @ApiOperation({ summary: 'Update vulnerability status' })
  async updateStatus(
    @Param('id') id: string,
    @Body('status') status: VulnerabilityStatus,
    @Request() req: any,
  ): Promise<Vulnerability> {
    return this.vulnsService.updateStatusByUser(id, status, req.user.id);
  }
}
