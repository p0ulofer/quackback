import { Global, Module } from '@nestjs/common';
import { GeminiService } from './gemini.service';
import { ReportGeneratorService } from './report-generator.service';

@Global()
@Module({
  providers: [GeminiService, ReportGeneratorService],
  exports: [GeminiService, ReportGeneratorService],
})
export class AiModule {}
