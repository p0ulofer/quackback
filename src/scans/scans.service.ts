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
import { Repository } from 'typeorm';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue, Job } from 'bullmq';
import { Scan } from './scan.entity';
import { CreateScanDto } from './dto/create-scan.dto';
import { ScanStatus, ScanModule } from '../common/enums';
import { UrlSafetyService } from '../common/security/url-safety.service';
import { ScanCancellationService } from '../common/cancellation/scan-cancellation.service';

@Injectable()
export class ScansService implements OnModuleInit {
  private readonly logger = new Logger(ScansService.name);

  constructor(
    @InjectRepository(Scan)
    private readonly scanRepository: Repository<Scan>,
    @InjectQueue('scan')
    private readonly scanQueue: Queue,
    private readonly urlSafetyService: UrlSafetyService,
    private readonly cancellation: ScanCancellationService,
  ) {}

  async onModuleInit(): Promise<void> {
    // Reconciliação de boot: um cancelamento interrompido por restart do
    // container não pode deixar o scan preso em CANCELLING.
    try {
      const result = await this.scanRepository
        .createQueryBuilder()
        .update(Scan)
        .set({
          status: ScanStatus.CANCELLED,
          completedAt: new Date(),
          updatedAt: new Date(),
        })
        .where('status = :status', { status: ScanStatus.CANCELLING })
        .execute();

      if (result.affected) {
        this.logger.warn(
          `Reconciliação de boot: ${result.affected} scan(s) em CANCELLING -> CANCELLED`,
        );
      }
    } catch (error) {
      this.logger.error(
        `Falha na reconciliação de CANCELLING: ${(error as Error).message}`,
      );
    }
  }

  async create(userId: string, createScanDto: CreateScanDto): Promise<Scan> {
    try {
      await this.urlSafetyService.validate(createScanDto.targetUrl);
    } catch (error) {
      throw new BadRequestException((error as Error).message);
    }

    const scan = new Scan();
    scan.targetUrl = createScanDto.targetUrl;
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
    await this.scanQueue.add(
      'run-scan',
      {
        scanId: savedScan.id,
        targetUrl: savedScan.targetUrl,
        modules: savedScan.modules,
      },
      {
        attempts: 1,
        removeOnComplete: { age: 3600, count: 500 },
        removeOnFail: { age: 86400, count: 500 },
      },
    );

    return savedScan;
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

        case ScanStatus.CANCELLING:
          // Idempotente: reestimula o kill caso o pedido anterior tenha se
          // perdido (ex.: worker morreu no meio do cancelamento).
          this.cancellation.cancel(id);
          await this.removeJobsForScan(id);
          return { message: 'Cancelamento já em andamento.', scan };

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
