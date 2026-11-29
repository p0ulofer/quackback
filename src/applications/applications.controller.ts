import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  Delete,
  UseGuards,
  Request,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { ApplicationsService } from './applications.service';
import { CreateApplicationDto } from './dto/create-application.dto';
import { UpdateApplicationDto } from './dto/update-application.dto';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { getClientIp } from '../common/http/client-ip';

@ApiTags('applications')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('applications')
export class ApplicationsController {
  constructor(private readonly applicationsService: ApplicationsService) {}

  @Post()
  @ApiOperation({ summary: 'Create a new application' })
  async create(
    @Request() req: any,
    @Body() createApplicationDto: CreateApplicationDto,
  ) {
    return this.applicationsService.create(req.user.id, createApplicationDto);
  }

  @Get()
  @ApiOperation({ summary: 'List all applications for current user' })
  async findAll(@Request() req: any) {
    return this.applicationsService.findAllByUser(req.user.id);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get application by ID' })
  async findOne(@Param('id') id: string, @Request() req: any) {
    return this.applicationsService.findOne(id, req.user.id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update application' })
  async update(
    @Param('id') id: string,
    @Request() req: any,
    @Body() updateApplicationDto: UpdateApplicationDto,
  ) {
    return this.applicationsService.update(
      id,
      req.user.id,
      updateApplicationDto,
      getClientIp(req),
    );
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete application' })
  async remove(@Param('id') id: string, @Request() req: any) {
    await this.applicationsService.remove(id, req.user.id);
    return { message: 'Aplicação excluída com sucesso' };
  }

  @Get('scanned-urls')
  @ApiOperation({ summary: 'List distinct scanned URLs for current user' })
  async getScannedUrls(@Request() req: any) {
    return this.applicationsService.getScannedUrls(req.user.id);
  }
}
