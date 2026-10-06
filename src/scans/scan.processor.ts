import { Processor, WorkerHost, OnWorkerEvent } from '@nestjs/bullmq';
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
import {
  ScanCancellationService,
  ScanCancelledError,
} from '../common/cancellation/scan-cancellation.service';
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
    private readonly cancellation: ScanCancellationService,
  ) {
    super();
  }

  async process(job: Job<ScanJobData>): Promise<void> {
    const { scanId, targetUrl, modules } = job.data;

    // Job pego para um scan que já está em estado final (cancelado,
    // concluído, falho): termina imediatamente, sem reprocessar.
    const initialStatus = await this.scansService.getStatus(scanId);
    if (!initialStatus) {
      this.logger.warn(`Job ${job.id}: scan ${scanId} não existe — ignorando`);
      return;
    }
    if (
      initialStatus !== ScanStatus.PENDING &&
      initialStatus !== ScanStatus.RUNNING
    ) {
      if (initialStatus === ScanStatus.CANCELLING) {
        await this.scansService.finalizeCancelled(scanId);
      }
      this.logger.warn(
        `Job ${job.id}: scan ${scanId} está em "${initialStatus}" — nada a executar`,
      );
      return;
    }

    this.logger.log(`Starting scan ${scanId} for ${targetUrl}`);

    // AbortController do scan: cancel() aborta e mata os filhos.
    this.cancellation.register(scanId);

    try {
      const started = await this.scansService.transition(
        scanId,
        [ScanStatus.PENDING],
        ScanStatus.RUNNING,
        { startedAt: new Date() },
      );
      if (!started) {
        const current = await this.scansService.getStatus(scanId);
        if (current === ScanStatus.RUNNING) {
          // Retomada após queda do worker (job stalled): o scan já estava
          // RUNNING de uma execução anterior — seguimos daqui; a corrida com
          // o cancelamento é decidida no claim final.
          this.logger.log(
            `Scan ${scanId}: reexecução após stalled — retomando execução`,
          );
        } else {
          await this.resolveRace(scanId, 'transição PENDING->RUNNING');
          return;
        }
      }

      const allVulnerabilities: VulnerabilityFinding[] = [];
      const allDependencies: DependencyFinding[] = [];
      let routesTested = 0;

      for (const module of modules) {
        // Checagem entre etapas: cancelamento interrompe o fluxo aqui.
        this.cancellation.throwIfCancelled(scanId);

        void job.updateProgress({ module, status: 'running' });

        switch (module) {
          case ScanModule.API_SCANNER: {
            const results = await this.apiScanner.scan(targetUrl, scanId);
            allVulnerabilities.push(...results.vulnerabilities);
            routesTested += results.routesTested;
            break;
          }
          case ScanModule.DEPENDENCY_ANALYZER: {
            const results = await this.depAnalyzer.analyze(targetUrl, scanId);
            allVulnerabilities.push(...results.vulnerabilities);
            allDependencies.push(...results.dependencies);
            break;
          }
          case ScanModule.CONFIG_ANALYZER: {
            const results = await this.configAnalyzer.analyze(targetUrl, scanId);
            allVulnerabilities.push(...results.vulnerabilities);
            break;
          }
          case ScanModule.NUCLEI: {
            const results = await this.nucleiWorker.scan(targetUrl, scanId);
            allVulnerabilities.push(...results.vulnerabilities);
            routesTested += results.routesTested;
            break;
          }
        }

        this.cancellation.throwIfCancelled(scanId);
        void job.updateProgress({ module, status: 'completed' });
      }

      // Claim atômico: RUNNING -> COMPLETED com as estatísticas num único
      // UPDATE ... WHERE status = 'running'. Se o cancelamento já moveu o
      // scan para CANCELLING, affected = 0 e nada é gravado (parciais
      // descartados — política escolhida: descartar tudo).
      const stats = this.calculateStats(allVulnerabilities, routesTested);
      const completed = await this.scansService.transition(
        scanId,
        [ScanStatus.RUNNING],
        ScanStatus.COMPLETED,
        { ...stats, completedAt: new Date() },
      );

      if (!completed) {
        this.logger.warn(
          `Scan ${scanId}: conclusão perdida na corrida com o cancelamento — ` +
            `${allVulnerabilities.length} vulnerabilidade(s) e ` +
            `${allDependencies.length} dependência(s) parciais descartadas`,
        );
        await this.scansService.finalizeCancelled(scanId);
        return;
      }

      // Vencemos o claim: o scan já é COMPLETED, então gravar é consistente
      // (um cancel a partir daqui recebe 409).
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

      this.logger.log(
        `Scan ${scanId} completed. Found ${allVulnerabilities.length} vulnerabilities.`,
      );
    } catch (error) {
      if (error instanceof ScanCancelledError) {
        this.logger.log(
          `Scan ${scanId} cancelado durante a execução — resultados parciais descartados`,
        );
        await this.scansService.finalizeCancelled(scanId);
        return;
      }

      this.logger.error(`Scan ${scanId} failed: ${(error as Error).message}`);
      const failed = await this.scansService.transition(
        scanId,
        [ScanStatus.RUNNING, ScanStatus.PENDING, ScanStatus.COMPLETED],
        ScanStatus.FAILED,
        {
          completedAt: new Date(),
          errorMessage: (error as Error).message,
        },
      );
      if (!failed) {
        await this.resolveRace(scanId, 'marcação FAILED');
      }
    } finally {
      // Sempre: mata sobras de processos, limpa timers e arquivos temporários.
      this.cancellation.unregister(scanId);
    }
  }

  /**
   * Quando uma transição atômica não casa, o estado final já foi decidido
   * por outro caminho (cancelamento x conclusão). Finaliza o cancelamento
   * pendente para nunca deixar o scan preso em CANCELLING.
   */
  private async resolveRace(scanId: string, context: string): Promise<void> {
    const status = await this.scansService.getStatus(scanId);

    if (status === ScanStatus.CANCELLING) {
      await this.scansService.finalizeCancelled(scanId);
      this.logger.log(
        `Scan ${scanId}: ${context} perdida — cancelamento venceu a corrida -> CANCELLED`,
      );
      return;
    }

    this.logger.warn(
      `Scan ${scanId}: ${context} não aplicada (estado atual: ${status})`,
    );
  }

  /** Job que estourou o limite de stalled (ex.: container derrubado por
   * OOM) falha sem novo reprocessamento — e o scan não fica preso em
   * RUNNING para sempre. */
  @OnWorkerEvent('failed')
  async onJobFailed(
    job: Job<ScanJobData>,
    error: Error,
  ): Promise<void> {
    const scanId = job?.data?.scanId;
    if (!scanId) return;

    this.logger.error(
      `Job ${job.id} do scan ${scanId} falhou na fila: ${error?.message ?? 'erro desconhecido'}`,
    );

    const failed = await this.scansService.transition(
      scanId,
      [ScanStatus.PENDING, ScanStatus.RUNNING],
      ScanStatus.FAILED,
      {
        completedAt: new Date(),
        errorMessage: error?.message ?? 'job failed',
      },
    );

    if (!failed) {
      await this.resolveRace(scanId, 'falha do job');
    }
  }

  @OnWorkerEvent('stalled')
  onJobStalled(jobId: string): void {
    this.logger.warn(
      `Job ${jobId} stalled (worker parou de responder/confirmar o lock): ` +
        'com tentativas restantes o BullMQ o reexecuta; ao estourar ' +
        'maxStalledCount o job vira failed (evento abaixo) e o scan é ' +
        'marcado FAILED',
    );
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
