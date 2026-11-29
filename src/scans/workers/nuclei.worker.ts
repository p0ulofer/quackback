import { Injectable, Logger } from '@nestjs/common';
import { Severity, Confidence, ScanModule } from '../../common/enums';
import { VulnerabilityFinding } from '../../common/types/findings';
import { ToolRunnerService } from '../../common/tools/tool-runner.service';
import { ScanCancellationService } from '../../common/cancellation/scan-cancellation.service';
import { ReportGeneratorService } from '../../ai/report-generator.service';
import { RawEvidenceItem } from '../../ai/gemini.service';
import { TOOL_DEFAULTS } from '../../common/tools/tools.config';

interface NucleiJsonResult {
  'template-id'?: string;
  'matched-at'?: string;
  info?: {
    name?: string;
    severity?: string;
    description?: string;
    classification?: {
      'cve-id'?: string[];
      'cwe-id'?: string[];
    };
  };
  'extracted-results'?: string[];
  'matcher-name'?: string;
}

@Injectable()
export class NucleiWorker {
  private readonly logger = new Logger(NucleiWorker.name);

  constructor(
    private readonly toolRunner: ToolRunnerService,
    private readonly reportGenerator: ReportGeneratorService,
    private readonly cancellation: ScanCancellationService,
  ) {}

  async scan(
    targetUrl: string,
    scanId?: string,
  ): Promise<{
    vulnerabilities: VulnerabilityFinding[];
    routesTested: number;
  }> {
    const vulnerabilities = await this.runNuclei(targetUrl, scanId);
    return { vulnerabilities, routesTested: 0 };
  }

  private async runNuclei(
    baseUrl: string,
    scanId?: string,
  ): Promise<VulnerabilityFinding[]> {
    if (!this.toolRunner.isToolEnabled('TOOL_NUCLEI_ENABLED', false)) {
      this.logger.log(
        'Nuclei desabilitado via configuração (TOOL_NUCLEI_ENABLED=false)',
      );
      return [
        {
          title: 'Nuclei desabilitado nesta execução',
          description:
            'O módulo Nuclei foi intencionalmente desativado via configuração (TOOL_NUCLEI_ENABLED=false). Para ativar, defina TOOL_NUCLEI_ENABLED=true.',
          severity: Severity.INFO,
          confidence: Confidence.HIGH,
          module: ScanModule.NUCLEI,
          affectedEndpoint: baseUrl,
          evidence: 'TOOL_NUCLEI_ENABLED=false',
          recommendation:
            'Para executar varredura de CVEs e exposições com Nuclei, defina TOOL_NUCLEI_ENABLED=true na configuração.',
          cweId: 'CWE-1104',
          source: 'nuclei-skipped',
        },
      ];
    }

    const bin = this.toolRunner.getBin('NUCLEI_BIN', TOOL_DEFAULTS.nucleiBin);
    if (!(await this.toolRunner.isAvailable(bin))) {
      this.logger.warn(`Nuclei binary not found: ${bin}`);
      return [];
    }

    const isLab = this.toolRunner.scanMode === 'lab';
    const tags = isLab
      ? 'exposure,misconfiguration,headers,cve,default-login,tech'
      : 'exposure,misconfiguration,headers,cve';

    const concurrency = this.toolRunner.getConcurrency(
      'NUCLEI_CONCURRENCY',
      10,
    );

    const result = await this.toolRunner.run(
      {
        binary: bin,
        args: [
          '-u',
          baseUrl,
          '-jsonl',
          '-silent',
          '-no-color',
          '-severity',
          'low,medium,high,critical',
          '-tags',
          tags,
          '-rate-limit',
          '50',
          '-bulk-size',
          '20',
          '-c',
          String(concurrency),
          '-timeout',
          '10',
          '-retries',
          '1',
          '-no-interactsh',
        ],
        timeoutMs: this.toolRunner.getTimeoutMs(
          'TOOL_TIMEOUT_NUCLEI',
          TOOL_DEFAULTS.timeoutsMs.nuclei,
        ),
      },
      scanId,
    );

    this.cancellation.throwIfCancelled(scanId);

    this.logger.log(
      `Nuclei finalizado: exitCode=${result.exitCode}, timedOut=${result.timedOut}, stdout=${result.stdout.length}B`,
    );

    if (result.stderr) {
      this.logger.warn(
        `Nuclei stderr (últimos 500 chars): ${result.stderr.slice(-500)}`,
      );
    }

    if (!result.available || !result.stdout) {
      this.logger.warn(
        `Nuclei: sem saída — available=${result.available}, exitCode=${result.exitCode}`,
      );
      return [];
    }

    const items: RawEvidenceItem[] = [];

    for (const line of result.stdout.split('\n')) {
      if (!line.trim()) continue;

      let parsed: NucleiJsonResult;
      try {
        parsed = JSON.parse(line) as NucleiJsonResult;
      } catch {
        continue;
      }

      const info = parsed.info;
      if (!info) continue;

      const severity = (info.severity ?? '').toLowerCase();
      if (severity === 'info' || !info.name) continue;

      items.push({
        title: info.name,
        description: info.description || undefined,
        severity,
        confidence: 'high',
        endpoint: parsed['matched-at'] || baseUrl,
        evidence: this.nucleiEvidence(parsed),
        cveIds: info.classification?.['cve-id']?.length
          ? info.classification['cve-id']
          : undefined,
        cweId: info.classification?.['cwe-id']?.[0],
        toolData: { templateId: parsed['template-id'] },
      });
    }

    if (items.length === 0) {
      this.logger.log(
        `Nuclei: 0 achados relevantes após filtros (tags: ${tags})`,
      );
      return [];
    }

    this.logger.log(`Nuclei: ${items.length} achados brutos (tags: ${tags})`);
    return this.reportGenerator.generate(
      'nuclei',
      ScanModule.NUCLEI,
      baseUrl,
      items,
    );
  }

  private nucleiEvidence(result: NucleiJsonResult): string | undefined {
    const extracted = result['extracted-results']
      ?.slice(0, 3)
      .map((value) => (value.length > 300 ? `${value.slice(0, 300)}…` : value))
      .join(', ');

    if (extracted) return `Extracted: ${extracted}`;
    if (result['matcher-name']) return `Matcher: ${result['matcher-name']}`;
    return undefined;
  }
}
