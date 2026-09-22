import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { ScansService } from '../scans/scans.service';
import { VulnerabilitiesService } from '../vulnerabilities/vulnerabilities.service';
import { DependenciesService } from '../dependencies/dependencies.service';
import { ScanStatus, Severity, ScanModule } from '../common/enums';
import {
  VulnerabilityFinding,
  DependencyFinding,
} from '../common/types/findings';
import { ApiScannerWorker } from './workers/api-scanner.worker';
import { DependencyAnalyzerWorker } from './workers/dependency-analyzer.worker';
import { ConfigAnalyzerWorker } from './workers/config-analyzer.worker';
import { NucleiWorker } from './workers/nuclei.worker';

interface ScanJobData {
  scanId: string;
  targetUrl: string;
  modules: ScanModule[];
}

@Processor('scan')
export class ScanProcessor extends WorkerHost {
  private readonly logger = new Logger(ScanProcessor.name);

  constructor(
    private readonly scansService: ScansService,
    private readonly vulnsService: VulnerabilitiesService,
    private readonly depsService: DependenciesService,
    private readonly apiScanner: ApiScannerWorker,
    private readonly depAnalyzer: DependencyAnalyzerWorker,
    private readonly configAnalyzer: ConfigAnalyzerWorker,
    private readonly nucleiWorker: NucleiWorker,
  ) {
    super();
  }

  async process(job: Job<ScanJobData>): Promise<void> {
    const { scanId, targetUrl, modules } = job.data;
    this.logger.log(`Starting scan ${scanId} for ${targetUrl}`);

    try {
      await this.scansService.updateStatus(scanId, ScanStatus.RUNNING);

      const allVulnerabilities: VulnerabilityFinding[] = [];
      const allDependencies: DependencyFinding[] = [];
      let routesTested = 0;

      for (const module of modules) {
        void job.updateProgress({ module, status: 'running' });

        switch (module) {
          case ScanModule.API_SCANNER: {
            const results = await this.apiScanner.scan(targetUrl);
            allVulnerabilities.push(...results.vulnerabilities);
            routesTested += results.routesTested;
            break;
          }
          case ScanModule.DEPENDENCY_ANALYZER: {
            const results = await this.depAnalyzer.analyze(targetUrl);
            allVulnerabilities.push(...results.vulnerabilities);
            allDependencies.push(...results.dependencies);
            break;
          }
          case ScanModule.CONFIG_ANALYZER: {
            const results = await this.configAnalyzer.analyze(targetUrl);
            allVulnerabilities.push(...results.vulnerabilities);
            break;
          }
          case ScanModule.NUCLEI: {
            const results = await this.nucleiWorker.scan(targetUrl);
            allVulnerabilities.push(...results.vulnerabilities);
            routesTested += results.routesTested;
            break;
          }
        }

        void job.updateProgress({ module, status: 'completed' });
      }

      if (allVulnerabilities.length > 0) {
        await this.vulnsService.createBulk(
          allVulnerabilities.map((v) => ({ ...v, scanId })),
        );
      }

      if (allDependencies.length > 0) {
        await this.depsService.createBulk(
          allDependencies.map((d) => ({ ...d, scanId })),
        );
      }

      const stats = this.calculateStats(allVulnerabilities, routesTested);
      await this.scansService.updateStats(scanId, stats);
      await this.scansService.updateStatus(scanId, ScanStatus.COMPLETED);

      this.logger.log(
        `Scan ${scanId} completed. Found ${allVulnerabilities.length} vulnerabilities.`,
      );
    } catch (error) {
      this.logger.error(`Scan ${scanId} failed: ${(error as Error).message}`);
      await this.scansService.updateStatus(
        scanId,
        ScanStatus.FAILED,
        (error as Error).message,
      );
    }
  }

  private calculateStats(vulns: VulnerabilityFinding[], routesTested: number) {
    return {
      totalVulnerabilities: vulns.length,
      criticalCount: vulns.filter((v) => v.severity === Severity.CRITICAL)
        .length,
      highCount: vulns.filter((v) => v.severity === Severity.HIGH).length,
      mediumCount: vulns.filter((v) => v.severity === Severity.MEDIUM).length,
      lowCount: vulns.filter((v) => v.severity === Severity.LOW).length,
      infoCount: vulns.filter((v) => v.severity === Severity.INFO).length,
      routesTested,
      securityScore: this.calculateScore(vulns),
    };
  }

  private calculateScore(vulns: VulnerabilityFinding[]): number {
    if (vulns.length === 0) return 10.0;

    const weights: Record<string, number> = {
      critical: 4,
      high: 3,
      medium: 2,
      low: 1,
      info: 0,
    };

    const totalWeight = vulns.reduce(
      (sum, v) => sum + (weights[v.severity] || 0),
      0,
    );

    const maxPossible = vulns.length * 4;
    const score = Math.max(0, 10 - (totalWeight / maxPossible) * 10);
    return Math.round(score * 10) / 10;
  }
}
