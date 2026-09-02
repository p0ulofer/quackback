import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { Scan } from './scan.entity';
import { CreateScanDto } from './dto/create-scan.dto';
import { ScanStatus, ScanModule } from '../common/enums';
import { UrlSafetyService } from '../common/security/url-safety.service';

@Injectable()
export class ScansService {
  constructor(
    @InjectRepository(Scan)
    private readonly scanRepository: Repository<Scan>,
    @InjectQueue('scan')
    private readonly scanQueue: Queue,
    private readonly urlSafetyService: UrlSafetyService,
  ) {}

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

    await this.scanQueue.add('run-scan', {
      scanId: savedScan.id,
      targetUrl: savedScan.targetUrl,
      modules: savedScan.modules,
    });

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
