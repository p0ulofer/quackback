import {
  Controller,
  Get,
  Param,
  UseGuards,
  Request,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { DependenciesService } from './dependencies.service';
import { Dependency } from './dependency.entity';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';

@ApiTags('dependencies')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('dependencies')
export class DependenciesController {
  constructor(private readonly depsService: DependenciesService) {}

  @Get('scan/:scanId')
  @ApiOperation({ summary: 'List dependencies for a scan' })
  async findByScanId(
    @Param('scanId') scanId: string,
    @Request() req: any,
  ): Promise<Dependency[]> {
    return this.depsService.findByScanIdForUser(scanId, req.user.id);
  }
}
