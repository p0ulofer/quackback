import { IsUrl, IsOptional, IsArray, IsEnum, IsUUID } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ScanModule } from '../../common/enums';

export class CreateScanDto {
  @ApiProperty({ example: 'https://example.com' })
  @IsUrl({ require_tld: false })
  targetUrl: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  applicationId?: string;

  @ApiPropertyOptional({
    enum: ScanModule,
    isArray: true,
    default: [
      ScanModule.API_SCANNER,
      ScanModule.DEPENDENCY_ANALYZER,
      ScanModule.CONFIG_ANALYZER,
    ],
  })
  @IsOptional()
  @IsArray()
  @IsEnum(ScanModule, { each: true })
  modules?: ScanModule[];
}
