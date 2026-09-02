import { Global, Module } from '@nestjs/common';
import { UrlSafetyService } from './security/url-safety.service';
import { EvidenceSanitizerService } from './security/evidence-sanitizer.service';
import { Soft404Service } from './security/soft-404.service';
import { ThrottleGuard } from './guards/throttle.guard';
import { ToolRunnerService } from './tools/tool-runner.service';

@Global()
@Module({
  providers: [
    UrlSafetyService,
    EvidenceSanitizerService,
    Soft404Service,
    ThrottleGuard,
    ToolRunnerService,
  ],
  exports: [
    UrlSafetyService,
    EvidenceSanitizerService,
    Soft404Service,
    ThrottleGuard,
    ToolRunnerService,
  ],
})
export class CommonModule {}
