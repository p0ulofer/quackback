import { Global, Module } from '@nestjs/common';
import { UrlSafetyService } from './security/url-safety.service';
import { TargetUrlService } from './security/target-url.service';
import { EvidenceSanitizerService } from './security/evidence-sanitizer.service';
import { Soft404Service } from './security/soft-404.service';
import { ThrottleGuard } from './guards/throttle.guard';
import { ToolRunnerService } from './tools/tool-runner.service';
import { ScanCancellationService } from './cancellation/scan-cancellation.service';

@Global()
@Module({
  providers: [
    UrlSafetyService,
    TargetUrlService,
    EvidenceSanitizerService,
    Soft404Service,
    ThrottleGuard,
    ScanCancellationService,
    ToolRunnerService,
  ],
  exports: [
    UrlSafetyService,
    TargetUrlService,
    EvidenceSanitizerService,
    Soft404Service,
    ThrottleGuard,
    ScanCancellationService,
    ToolRunnerService,
  ],
})
export class CommonModule {}
