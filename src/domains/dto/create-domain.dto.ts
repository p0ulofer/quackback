import { IsString, MaxLength, MinLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class CreateDomainDto {
  @ApiProperty({
    example: 'example.com',
    description:
      'Domínio a verificar. Aceita URL/host: a porta, credenciais, path e ponto final são removidos. IP literal, localhost e sufixos públicos são rejeitados.',
  })
  @IsString()
  @MinLength(1)
  @MaxLength(2048)
  hostname: string;
}
