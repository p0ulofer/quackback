import { Controller, Get } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';

@ApiExcludeController()
@Controller(['health', 'api/health'])
export class HealthController {
  @Get()
  getStatus() {
    return { status: 'ok' };
  }
}
