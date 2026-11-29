import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsString,
  IsOptional,
  IsArray,
  IsUUID,
  IsEnum,
  IsDateString,
  MaxLength,
} from 'class-validator';
import { RemediationPlanStatus } from '../../common/enums';

export class CreateRemediationPlanDto {
  @ApiProperty({ example: 'Corrigir headers de segurança' })
  @IsString()
  @MaxLength(500)
  title: string;

  @ApiPropertyOptional({
    example: 'Plano para corrigir vulnerabilidades de headers HTTP',
  })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiProperty({ type: [String], example: ['uuid1', 'uuid2'] })
  @IsArray()
  @IsUUID('4', { each: true })
  vulnerabilityIds: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID('4')
  assignedToId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  dueDate?: string;
}

export class UpdateRemediationPlanDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  title?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ enum: RemediationPlanStatus })
  @IsOptional()
  @IsEnum(RemediationPlanStatus)
  status?: RemediationPlanStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID('4')
  assignedToId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  dueDate?: string;
}

export class UpdatePlanVulnStatusDto {
  @ApiProperty({ enum: ['resolved', 'false_positive', 'risk_accepted'] })
  @IsEnum(['resolved', 'false_positive', 'risk_accepted'] as const)
  status: 'resolved' | 'false_positive' | 'risk_accepted';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  resolutionNote?: string;
}
