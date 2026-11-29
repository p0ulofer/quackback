import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  Body,
  UseGuards,
  Request,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { RemediationPlansService } from './remediation-plans.service';
import {
  CreateRemediationPlanDto,
  UpdateRemediationPlanDto,
  UpdatePlanVulnStatusDto,
} from './dto';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';

@ApiTags('remediation-plans')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('remediation-plans')
export class RemediationPlansController {
  constructor(private readonly plansService: RemediationPlansService) {}

  @Post()
  @ApiOperation({
    summary: 'Create a remediation plan with selected vulnerabilities',
  })
  async create(@Request() req: any, @Body() dto: CreateRemediationPlanDto) {
    return this.plansService.create(req.user.id, dto);
  }

  @Get()
  @ApiOperation({ summary: 'List all remediation plans for current user' })
  async findAll(@Request() req: any) {
    return this.plansService.findAll(req.user.id);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get remediation plan by ID with vulnerabilities' })
  async findOne(@Param('id') id: string, @Request() req: any) {
    return this.plansService.findOne(req.user.id, id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update remediation plan (title, status, etc.)' })
  async update(
    @Param('id') id: string,
    @Request() req: any,
    @Body() dto: UpdateRemediationPlanDto,
  ) {
    return this.plansService.update(req.user.id, id, dto);
  }

  @Patch(':id/vulnerabilities/:vulnId')
  @ApiOperation({ summary: 'Mark a vulnerability as resolved within a plan' })
  async updateVulnStatus(
    @Param('id') id: string,
    @Param('vulnId') vulnId: string,
    @Request() req: any,
    @Body() dto: UpdatePlanVulnStatusDto,
  ) {
    return this.plansService.updateVulnerabilityStatus(
      req.user.id,
      id,
      vulnId,
      dto,
    );
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete a remediation plan' })
  async remove(@Param('id') id: string, @Request() req: any) {
    await this.plansService.remove(req.user.id, id);
    return { message: 'Plano excluído com sucesso' };
  }
}
