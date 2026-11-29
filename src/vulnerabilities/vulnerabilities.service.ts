import {
  Injectable,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Vulnerability } from './vulnerability.entity';
import { Severity, VulnerabilityStatus, ScanModule } from '../common/enums';

@Injectable()
export class VulnerabilitiesService {
  constructor(
    @InjectRepository(Vulnerability)
    private readonly vulnRepository: Repository<Vulnerability>,
  ) {}

  async findByScanId(scanId: string): Promise<Vulnerability[]> {
    return this.vulnRepository.find({
      where: { scanId },
      order: { severity: 'ASC' },
    });
  }

  async findAllByUser(
    userId: string,
    filters?: {
      severity?: Severity;
      status?: VulnerabilityStatus;
      search?: string;
      applicationId?: string;
      module?: ScanModule;
      urgent?: boolean;
    },
  ): Promise<Vulnerability[]> {
    const qb = this.vulnRepository.createQueryBuilder('v');
    qb.innerJoin('v.scan', 's');
    qb.where('s.userId = :userId', { userId });

    if (filters?.applicationId) {
      qb.andWhere('s.applicationId = :applicationId', {
        applicationId: filters.applicationId,
      });
    }

    if (filters?.severity) {
      qb.andWhere('v.severity = :severity', { severity: filters.severity });
    }

    if (filters?.status) {
      qb.andWhere('v.status = :status', { status: filters.status });
    }

    if (filters?.module) {
      qb.andWhere('v.module = :module', { module: filters.module });
    }

    if (filters?.search) {
      qb.andWhere('v.title ILIKE :search', { search: `%${filters.search}%` });
    }

    if (filters?.urgent) {
      qb.andWhere('v.status IN (:...urgentStatuses)', {
        urgentStatuses: [
          VulnerabilityStatus.OPEN,
          VulnerabilityStatus.CONFIRMED,
        ],
      });
      const severityOrder =
        "CASE v.severity WHEN 'critical' THEN 1 WHEN 'high' THEN 2 WHEN 'medium' THEN 3 WHEN 'low' THEN 4 WHEN 'info' THEN 5 END";
      qb.orderBy(severityOrder, 'ASC');
      qb.addOrderBy('v.createdAt', 'ASC');
    } else {
      qb.orderBy('v.severity', 'ASC');
      qb.addOrderBy('v.createdAt', 'DESC');
    }

    return qb.getMany();
  }

  async findOneByUser(id: string, userId: string): Promise<Vulnerability> {
    const vuln = await this.vulnRepository.findOne({
      where: { id },
      relations: { scan: true },
    });

    if (!vuln) {
      throw new NotFoundException(
        `Vulnerabilidade com ID ${id} não encontrada`,
      );
    }

    if (vuln.scan.userId !== userId) {
      throw new ForbiddenException('Acesso negado');
    }

    return vuln;
  }

  async updateStatusByUser(
    id: string,
    status: VulnerabilityStatus,
    userId: string,
  ): Promise<Vulnerability> {
    const vuln = await this.findOneByUser(id, userId);
    vuln.status = status;
    return this.vulnRepository.save(vuln);
  }

  async create(data: Partial<Vulnerability>): Promise<Vulnerability> {
    const vuln = this.vulnRepository.create(data);
    return this.vulnRepository.save(vuln);
  }

  async createBulk(data: Partial<Vulnerability>[]): Promise<Vulnerability[]> {
    const vulns = this.vulnRepository.create(data);
    return this.vulnRepository.save(vulns);
  }
}
