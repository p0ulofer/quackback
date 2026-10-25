import { IsEnum } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { DomainVerificationMethod } from '../domain-verification.enums';

export class VerifyDomainDto {
  @ApiProperty({
    enum: DomainVerificationMethod,
    example: DomainVerificationMethod.FILE,
    description:
      'dns = TXT em _quacksec-challenge.<host>; file = arquivo em /.well-known/quacksec-verification.txt.',
  })
  @IsEnum(DomainVerificationMethod)
  method: DomainVerificationMethod;
}
