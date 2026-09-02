import {
  Injectable,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Vulnerability } from './vulnerability.entity';
import { Severity, VulnerabilityStatus } from '../common/enums';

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
    },
  ): Promise<Vulnerability[]> {
    const qb = this.vulnRepository.createQueryBuilder('v');
    qb.innerJoin('v.scan', 's');
    qb.where('s.userId = :userId', { userId });

    if (filters?.severity) {
      qb.andWhere('v.severity = :severity', { severity: filters.severity });
    }

    if (filters?.status) {
      qb.andWhere('v.status = :status', { status: filters.status });
    }

    if (filters?.search) {
      qb.andWhere('v.title ILIKE :search', { search: `%${filters.search}%` });
    }

    qb.orderBy('v.severity', 'ASC');
    qb.addOrderBy('v.createdAt', 'DESC');

    return qb.getMany();
  }

  async findOneByUser(id: string, userId: string): Promise<Vulnerability> {
    const vuln = await this.vulnRepository.findOne({
      where: { id },
      relations: { scan: true },
    });

    if (!vuln) {
      throw new NotFoundException(`Vulnerabilidade com ID ${id} não encontrada`);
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
