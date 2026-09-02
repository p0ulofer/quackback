import { IsString, IsUrl, IsOptional, MaxLength } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateApplicationDto {
  @ApiProperty({ example: 'Meu Site' })
  @IsString()
  @MaxLength(255)
  name: string;

  @ApiProperty({ example: 'https://meusite.com' })
  @IsUrl()
  url: string;

  @ApiPropertyOptional({ example: 'Descrição da aplicação' })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;
}
