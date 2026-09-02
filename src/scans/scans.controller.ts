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
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { ScansService } from './scans.service';
import { CreateScanDto } from './dto/create-scan.dto';
import { Scan } from './scan.entity';
import { ThrottleGuard } from '../common/guards/throttle.guard';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';

@ApiTags('scans')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('scans')
export class ScansController {
  constructor(private readonly scansService: ScansService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(ThrottleGuard)
  @ApiOperation({ summary: 'Create a new scan' })
  @ApiResponse({ status: 201, description: 'Scan created successfully' })
  async create(@Request() req: any, @Body() createScanDto: CreateScanDto): Promise<Scan> {
    return this.scansService.create(req.user.id, createScanDto);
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
}
