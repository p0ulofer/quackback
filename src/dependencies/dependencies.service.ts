import {
  Injectable,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Dependency } from './dependency.entity';
import { Scan } from '../scans/scan.entity';

@Injectable()
export class DependenciesService {
  constructor(
    @InjectRepository(Dependency)
    private readonly depRepository: Repository<Dependency>,
    @InjectRepository(Scan)
    private readonly scanRepository: Repository<Scan>,
  ) {}

  async findByScanId(scanId: string): Promise<Dependency[]> {
    return this.depRepository.find({
      where: { scanId },
      order: { name: 'ASC' },
    });
  }

  async findByScanIdForUser(
    scanId: string,
    userId: string,
  ): Promise<Dependency[]> {
    const scan = await this.scanRepository.findOne({ where: { id: scanId } });

    if (!scan) {
      throw new NotFoundException(`Scan com ID ${scanId} não encontrado`);
    }

    if (scan.userId !== userId) {
      throw new ForbiddenException('Acesso negado');
    }

    return this.findByScanId(scanId);
  }

  async create(data: Partial<Dependency>): Promise<Dependency> {
    const dep = this.depRepository.create(data);
    return this.depRepository.save(dep);
  }

  async createBulk(data: Partial<Dependency>[]): Promise<Dependency[]> {
    const deps = this.depRepository.create(
      data.map((d) => ({
        ...d,
        name: (d.name || '').slice(0, 255),
      })),
    );
    return this.depRepository.save(deps);
  }
}
