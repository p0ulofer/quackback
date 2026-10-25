import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  ConflictException,
  OnModuleInit,
  Logger,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, In } from 'typeorm';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue, Job, JobsOptions } from 'bullmq';
import { ConfigService } from '@nestjs/config';
import { Scan } from './scan.entity';
import { CreateScanDto } from './dto/create-scan.dto';
import { ScanStatus, ScanModule } from '../common/enums';
import { UrlSafetyService } from '../common/security/url-safety.service';
import {
  TargetUrlService,
  type NormalizedTargetUrl,
} from '../common/security/target-url.service';
import { ScanCancellationService } from '../common/cancellation/scan-cancellation.service';
import { DomainAuthorizationService } from '../domains/domain-authorization.service';

/** Motivo de falha quando a execução de um scan RUNNING é perdida. */
const INTERRUPTED_MESSAGE = 'Interrompido por reinício do servidor';
/** Tipos de job do BullMQ considerados "fila viva" para um scan. */
const QUEUE_JOB_STATES = ['waiting', 'delayed', 'prioritized', 'active'] as const;

@Injectable()
export class ScansService implements OnModuleInit {
  private readonly logger = new Logger(ScansService.name);
  private reconcileTimer?: NodeJS.Timeout;

  constructor(
    @InjectRepository(Scan)
    private readonly scanRepository: Repository<Scan>,
    @InjectQueue('scan')
    private readonly scanQueue: Queue,
    private readonly urlSafetyService: UrlSafetyService,
    private readonly targetUrlService: TargetUrlService,
    private readonly cancellation: ScanCancellationService,
    private readonly config: ConfigService,
    private readonly domainAuthorization: DomainAuthorizationService,
  ) {}

  /** Intervalo da reconciliação periódica de scans órfãos (padrão: 5 min). */
  private get reconcileIntervalMs(): number {
    const parsed = parseInt(
      this.config.get<string>('SCAN_RECONCILE_INTERVAL_MS') ?? '',
      10,
    );
    return Number.isFinite(parsed) && parsed >= 1000 ? parsed : 300_000;
  }

  /**
   * Tolerância antes de considerar um scan órfão: protege scans que acabaram
   * de iniciar (job ainda não registrado/localmente) de serem corrigidos.
   */
  private get orphanGraceMs(): number {
    const parsed = parseInt(
      this.config.get<string>('SCAN_ORPHAN_GRACE_MS') ?? '',
      10,
    );
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 120_000;
  }

  async onModuleInit(): Promise<void> {
    // Reconciliação de boot: um cancelamento/execução interrompido por restart
    // do container não pode deixar o scan preso em CANCELLING/RUNNING.
    await this.reconcileOrphanScans('boot');
    this.reconcileTimer = setInterval(() => {
      void this.reconcileOrphanScans('interval');
    }, this.reconcileIntervalMs);
    this.reconcileTimer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.reconcileTimer) clearInterval(this.reconcileTimer);
  }

  async create(
    userId: string,
    createScanDto: CreateScanDto,
    requesterIp?: string,
  ): Promise<Scan> {
    let target: NormalizedTargetUrl;
    try {
      // Normaliza UMA vez. A mesma URL canônica é autorizada, persistida e
      // enviada aos scanners; a string original nunca é reparseada depois.
      target = this.targetUrlService.normalize(createScanDto.targetUrl);
      await this.urlSafetyService.validateTarget(target);
    } catch (error) {
      throw new BadRequestException((error as Error).message);
    }

    // Propriedade comprovada (ou DEMO_TARGETS). A proteção SSRF acima continua
    // obrigatória e independente desta autorização. ForbiddenException (403)
    // propaga sem ser convertida em 400.
    await this.domainAuthorization.assertCanScan(
      userId,
      target,
      requesterIp,
    );

    const scan = new Scan();
    scan.targetUrl = target.href;
    scan.userId = userId;
    scan.applicationId = createScanDto.applicationId ?? null as any;
    scan.modules = createScanDto.modules || [
      ScanModule.API_SCANNER,
      ScanModule.DEPENDENCY_ANALYZER,
      ScanModule.CONFIG_ANALYZER,
    ];
    scan.status = ScanStatus.PENDING;

    const savedScan = await this.scanRepository.save(scan);

    // attempts: 1 — um scan que derruba o container não pode ser reprocessado
    // indefinidamente; stalled é tratado no processor (ver ScanProcessor).
    await this.scanQueue.add('run-scan', this.scanJobData(savedScan), this.scanJobOptions());

    return savedScan;
  }

  /** Payload do job BullMQ de um scan (usado em create e reenfileiramento). */
  private scanJobData(scan: Scan): {
    scanId: string;
    userId: string | null;
    targetUrl: string;
    modules: ScanModule[];
  } {
    return {
      scanId: scan.id,
      userId: scan.userId ?? null,
      targetUrl: scan.targetUrl,
      modules: scan.modules,
    };
  }

  private scanJobOptions(): JobsOptions {
    return {
      attempts: 1,
      removeOnComplete: { age: 3600, count: 500 },
      removeOnFail: { age: 86400, count: 500 },
    };
  }

  async findAllByUser(userId: string): Promise<Scan[]> {
    return this.scanRepository.find({
      where: { userId },
      order: { createdAt: 'DESC' },
    });
  }

  async findOneByUser(id: string, userId: string): Promise<Scan> {
    const scan = await this.scanRepository.findOne({
      where: { id },
      relations: { vulnerabilities: true, dependencies: true },
    });

    if (!scan) {
      throw new NotFoundException(`Scan com ID ${id} não encontrado`);
    }

    if (scan.userId !== userId) {
      throw new ForbiddenException('Acesso negado');
    }

    return scan;
  }

  /**
   * Transição de estado atômica: só altera se o status atual estiver em
   * `fromStatuses`. É o que resolve a corrida worker x cancelamento — ou o
   * worker conclui (RUNNING -> COMPLETED) ou o cancel vence
   * (RUNNING -> CANCELLING), nunca os dois.
   */
  async transition(
    id: string,
    fromStatuses: ScanStatus[],
    toStatus: ScanStatus,
    patch: Partial<Scan> = {},
  ): Promise<boolean> {
    const result = await this.scanRepository
      .createQueryBuilder()
      .update(Scan)
      .set({ status: toStatus, updatedAt: new Date(), ...patch })
      .where('id = :id', { id })
      .andWhere('status IN (:...fromStatuses)', { fromStatuses })
      .execute();

    return (result.affected ?? 0) > 0;
  }

  async getStatus(id: string): Promise<ScanStatus | null> {
    const scan = await this.scanRepository.findOne({ where: { id } });
    return scan?.status ?? null;
  }

  /** Dono do scan, usado pelo processor para revalidar a autorização. */
  async getScanUserId(id: string): Promise<string | null> {
    const scan = await this.scanRepository.findOne({
      where: { id },
      select: { id: true, userId: true },
    });
    return scan?.userId ?? null;
  }

  /**
   * Estado final do cancelamento: CANCELLING/RUNNING/PENDING -> CANCELLED.
   * Atômico: se o worker já finalizou, o UPDATE não casa e devolve false.
   */
  async finalizeCancelled(id: string): Promise<boolean> {
    const finalized = await this.transition(
      id,
      [ScanStatus.CANCELLING, ScanStatus.RUNNING, ScanStatus.PENDING],
      ScanStatus.CANCELLED,
      { completedAt: new Date() },
    );

    if (finalized) {
      this.logger.log(`Scan ${id} finalizado como CANCELLED`);
    }
    return finalized;
  }

  /**
   * Cancelamento total de um scan (somente dono; não existe RBAC/admin).
   *
   * - PENDING: remove o job da fila e marca CANCELLED.
   * - RUNNING: marca CANCELLING e aborta/mata os processos filhos via
   *   ScanCancellationService; o worker finaliza como CANCELLED entre etapas.
   * - RUNNING/CANCELLING órfão (sem worker local e sem job na fila): finaliza
   *   direto como CANCELLED — ninguém mais o levaria a um estado final.
   * - Já CANCELLED/CANCELLING: idempotente (200 com mensagem).
   * - COMPLETED/FAILED: 409 com mensagem clara.
   */
  async cancel(
    id: string,
    userId: string,
  ): Promise<{ message: string; scan: Scan }> {
    let scan = await this.scanRepository.findOne({ where: { id } });

    if (!scan) {
      throw new NotFoundException(`Scan com ID ${id} não encontrado`);
    }

    if (scan.userId !== userId) {
      throw new ForbiddenException('Acesso negado');
    }

    for (let attempt = 0; attempt < 3; attempt++) {
      switch (scan.status) {
        case ScanStatus.CANCELLED:
          return { message: 'Scan já estava cancelado.', scan };

        case ScanStatus.COMPLETED:
        case ScanStatus.FAILED:
          throw new ConflictException(
            `Scan já finalizado com status "${scan.status}" — não é possível cancelar.`,
          );

        case ScanStatus.CANCELLING: {
          // Se há execução ativa (worker local ou job na fila), mantém o
          // fluxo: reestimula o kill caso o pedido anterior tenha se perdido
          // (ex.: worker morreu no meio do cancelamento).
          if (await this.hasLiveExecution(id)) {
            this.cancellation.cancel(id);
            await this.removeJobsForScan(id);
            return { message: 'Cancelamento já em andamento.', scan };
          }
          // Scan órfão: o worker que deveria finalizar não existe mais
          // (container reiniciou / job sumiu do Redis). Finaliza aqui.
          await this.removeJobsForScan(id);
          if (await this.finalizeCancelled(id)) {
            return {
              message: 'Scan cancelado (nenhuma execução ativa).',
              scan: await this.requireScan(id),
            };
          }
          // Corrida: alguém finalizou exatamente agora — reavalia.
          break;
        }

        case ScanStatus.PENDING: {
          const cancelled = await this.transition(
            id,
            [ScanStatus.PENDING],
            ScanStatus.CANCELLED,
            { completedAt: new Date() },
          );

          if (cancelled) {
            await this.removeJobsForScan(id);
            this.cancellation.cancel(id);
            return {
              message: 'Scan pendente cancelado antes da execução.',
              scan: await this.requireScan(id),
            };
          }
          // Corrida com o worker: ele pegou o job enquanto decidíamos.
          break;
        }

        case ScanStatus.RUNNING: {
          // RUNNING sem worker local e sem job na fila = órfão (container
          // reiniciou e o job sumiu do Redis). Ninguém levaria o scan a um
          // estado final — finaliza o cancelamento aqui mesmo.
          if (!(await this.hasLiveExecution(id))) {
            await this.removeJobsForScan(id);
            if (await this.finalizeCancelled(id)) {
              return {
                message: 'Scan cancelado (nenhuma execução ativa).',
                scan: await this.requireScan(id),
              };
            }
            // Corrida: o worker terminou exatamente agora — reavalia.
            break;
          }

          const cancelling = await this.transition(
            id,
            [ScanStatus.RUNNING],
            ScanStatus.CANCELLING,
          );

          if (cancelling) {
            await this.removeJobsForScan(id);
            // Aborta o AbortController do scan e mata os filhos
            // (SIGTERM -> SIGKILL) rastreados pelo tool-runner.
            this.cancellation.cancel(id);
            return {
              message:
                'Cancelamento solicitado — processos em encerramento.',
              scan: await this.requireScan(id),
            };
          }
          // Corrida: o worker terminou exatamente agora — reavalia.
          break;
        }

        default:
          throw new ConflictException(
            `Scan em estado "${scan.status}" não pode ser cancelado.`,
          );
      }

      const fresh = await this.requireScan(id);
      if (fresh.status === scan.status) {
        throw new ConflictException(
          `Não foi possível cancelar o scan (estado atual: "${scan.status}").`,
        );
      }
      scan = fresh;
    }

    const finalScan = await this.requireScan(id);
    if (finalScan.status === ScanStatus.CANCELLED) {
      return { message: 'Scan cancelado.', scan: finalScan };
    }
    if (finalScan.status === ScanStatus.CANCELLING) {
      return { message: 'Cancelamento já em andamento.', scan: finalScan };
    }
    if (
      finalScan.status === ScanStatus.COMPLETED ||
      finalScan.status === ScanStatus.FAILED
    ) {
      throw new ConflictException(
        `Scan já finalizado com status "${finalScan.status}" — não é possível cancelar.`,
      );
    }
    throw new ConflictException(
      `Não foi possível cancelar o scan (estado atual: "${finalScan.status}").`,
    );
  }

  /** Remove os jobs do scan na fila; jobs ativos não podem ser removidos
   * (BullMQ), então o abort é sinalizado via flag e o status CANCELLED
   * impede reprocessamento caso o job volte como stalled. */
  private async removeJobsForScan(scanId: string): Promise<void> {
    try {
      const queued = await this.scanQueue.getJobs([
        'waiting',
        'delayed',
        'prioritized',
      ]);

      for (const job of queued) {
        if (job.data?.scanId !== scanId) continue;
        try {
          await job.remove();
          this.logger.log(`Job ${job.id} do scan ${scanId} removido da fila`);
        } catch {
          // Job saiu da fila nesse instante — irrelevante
        }
      }

      const active = await this.scanQueue.getJobs(['active']);
      for (const job of active as Job[]) {
        if (job.data?.scanId === scanId) {
          this.logger.warn(
            `Job ${job.id} do scan ${scanId} está ativo — cancelamento via flag; ` +
              'o status CANCELLED barra reprocessamento stalled',
          );
        }
      }
    } catch (error) {
      this.logger.warn(
        `Falha ao limpar jobs do scan ${scanId}: ${(error as Error).message}`,
      );
    }
  }

  /**
   * Há execução viva do scan? Worker local registrado OU job na fila.
   * Se a fila não puder ser consultada, assume que há (conservador: mantém
   * o fluxo normal de cancelamento em vez de finalizar às cegas).
   */
  private async hasLiveExecution(scanId: string): Promise<boolean> {
    if (this.cancellation.isExecuting(scanId)) return true;
    try {
      const jobs = await this.scanQueue.getJobs([...QUEUE_JOB_STATES]);
      return jobs.some((job) => job.data?.scanId === scanId);
    } catch (error) {
      this.logger.warn(
        `Não foi possível verificar jobs do scan ${scanId}: ${(error as Error).message}`,
      );
      return true;
    }
  }

  /** ScanIds com job na fila (waiting/delayed/prioritized/active). */
  private async getJobScanIds(): Promise<Set<string>> {
    const jobs = await this.scanQueue.getJobs([...QUEUE_JOB_STATES]);
    const ids = new Set<string>();
    for (const job of jobs) {
      if (job.data?.scanId) ids.add(job.data.scanId as string);
    }
    return ids;
  }

  /**
   * Reconciliação de scans órfãos (boot + periódica): scans em RUNNING,
   * CANCELLING ou PENDING sem job correspondente na fila e sem execução
   * local são corrigidos:
   *
   * - CANCELLING -> CANCELLED (o worker que finalizaria não existe mais)
   * - RUNNING -> FAILED "Interrompido por reinício do servidor"
   * - PENDING sem job -> reenfileirado (o scan não falhou; a fila perdeu o
   *   job). Se o reenfileiramento falhar -> FAILED com motivo claro.
   *
   * Scans com job na fila, em execução nesta instância ou mais novos que a
   * tolerância (SCAN_ORPHAN_GRACE_MS) não são tocados.
   */
  async reconcileOrphanScans(trigger: 'boot' | 'interval'): Promise<void> {
    try {
      const scans = await this.scanRepository.find({
        where: {
          status: In([
            ScanStatus.RUNNING,
            ScanStatus.CANCELLING,
            ScanStatus.PENDING,
          ]),
        },
      });
      if (scans.length === 0) return;

      const jobScanIds = await this.getJobScanIds();
      const now = Date.now();
      const graceMs = this.orphanGraceMs;

      let failed = 0;
      let cancelled = 0;
      let requeued = 0;

      for (const scan of scans) {
        if (jobScanIds.has(scan.id)) continue; // fila cuida do job
        if (this.cancellation.isExecuting(scan.id)) continue; // worker local

        const touchedAt = scan.updatedAt ?? scan.createdAt;
        const age = now - new Date(touchedAt).getTime();
        if (age < graceMs) continue; // acabou de iniciar — ainda não é órfão

        if (scan.status === ScanStatus.CANCELLING) {
          if (await this.finalizeCancelled(scan.id)) {
            cancelled += 1;
          }
        } else if (scan.status === ScanStatus.RUNNING) {
          const interrupted = await this.transition(
            scan.id,
            [ScanStatus.RUNNING],
            ScanStatus.FAILED,
            {
              completedAt: new Date(),
              errorMessage: INTERRUPTED_MESSAGE,
            },
          );
          if (interrupted) failed += 1;
        } else {
          // PENDING sem job: reenfileira em vez de falhar o scan.
          try {
            await this.scanQueue.add(
              'run-scan',
              this.scanJobData(scan),
              this.scanJobOptions(),
            );
            requeued += 1;
          } catch (error) {
            const marked = await this.transition(
              scan.id,
              [ScanStatus.PENDING],
              ScanStatus.FAILED,
              {
                completedAt: new Date(),
                errorMessage: `Não foi possível reenfileirar o scan: ${(error as Error).message}`,
              },
            );
            if (marked) failed += 1;
          }
        }
      }

      if (cancelled || failed || requeued) {
        this.logger.warn(
          `Reconciliação (${trigger}): ${cancelled} CANCELLING->CANCELLED, ` +
            `${failed} ->FAILED, ${requeued} reenfileirado(s)`,
        );
      }
    } catch (error) {
      this.logger.error(
        `Falha na reconciliação de scans órfãos (${trigger}): ${(error as Error).message}`,
      );
    }
  }

  private async requireScan(id: string): Promise<Scan> {
    const scan = await this.scanRepository.findOne({ where: { id } });
    if (!scan) {
      throw new NotFoundException(`Scan com ID ${id} não encontrado`);
    }
    return scan;
  }

  async updateStatus(
    id: string,
    status: ScanStatus,
    errorMessage?: string,
  ): Promise<Scan> {
    const scan = await this.scanRepository.findOne({ where: { id } });
    if (!scan) {
      throw new NotFoundException(`Scan com ID ${id} não encontrado`);
    }

    scan.status = status;

    if (status === ScanStatus.RUNNING) {
      scan.startedAt = new Date();
    }

    if (status === ScanStatus.COMPLETED || status === ScanStatus.FAILED) {
      scan.completedAt = new Date();
    }

    if (errorMessage) {
      scan.errorMessage = errorMessage;
    }

    return this.scanRepository.save(scan);
  }

  async updateStats(
    id: string,
    stats: {
      totalVulnerabilities: number;
      criticalCount: number;
      highCount: number;
      mediumCount: number;
      lowCount: number;
      infoCount: number;
      routesTested: number;
      securityScore: number;
    },
  ): Promise<Scan> {
    const scan = await this.scanRepository.findOne({ where: { id } });
    if (!scan) {
      throw new NotFoundException(`Scan com ID ${id} não encontrado`);
    }

    Object.assign(scan, stats);
    return this.scanRepository.save(scan);
  }

  async getDashboardStats(userId: string) {
    const scans = await this.scanRepository.find({
      where: { userId },
    });

    const totalScans = scans.length;
    const totalVulnerabilities = scans.reduce(
      (sum, s) => sum + s.totalVulnerabilities,
      0,
    );

    const criticalCount = scans.reduce((sum, s) => sum + s.criticalCount, 0);
    const highCount = scans.reduce((sum, s) => sum + s.highCount, 0);
    const mediumCount = scans.reduce((sum, s) => sum + s.mediumCount, 0);
    const lowCount = scans.reduce((sum, s) => sum + s.lowCount, 0);

    const avgScore =
      scans.filter((s) => s.securityScore !== null).length > 0
        ? scans
            .filter((s) => s.securityScore !== null)
            .reduce((sum, s) => sum + Number(s.securityScore), 0) /
          scans.filter((s) => s.securityScore !== null).length
        : 0;

    return {
      totalScans,
      totalVulnerabilities,
      criticalCount,
      highCount,
      mediumCount,
      lowCount,
      securityScore: Math.round(avgScore * 10) / 10,
    };
  }
}
