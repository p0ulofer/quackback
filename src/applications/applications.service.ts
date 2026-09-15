import {
  Injectable,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Application } from './application.entity';
import { Scan } from '../scans/scan.entity';
import { CreateApplicationDto } from './dto/create-application.dto';
import { UpdateApplicationDto } from './dto/update-application.dto';

@Injectable()
export class ApplicationsService {
  constructor(
    @InjectRepository(Application)
    private readonly applicationRepository: Repository<Application>,
    @InjectRepository(Scan)
    private readonly scanRepository: Repository<Scan>,
  ) {}

  async create(
    userId: string,
    createApplicationDto: CreateApplicationDto,
  ): Promise<Application> {
    const application = this.applicationRepository.create({
      ...createApplicationDto,
      userId,
    });
    return this.applicationRepository.save(application);
  }

  async findAllByUser(userId: string): Promise<Application[]> {
    return this.applicationRepository.find({
      where: { userId },
      order: { createdAt: 'DESC' },
    });
  }

  async findOne(id: string, userId: string): Promise<Application> {
    const application = await this.applicationRepository.findOne({
      where: { id },
    });

    if (!application) {
      throw new NotFoundException('Aplicação não encontrada');
    }

    if (application.userId !== userId) {
      throw new ForbiddenException('Acesso negado');
    }

    return application;
  }

  async update(
    id: string,
    userId: string,
    updateApplicationDto: UpdateApplicationDto,
  ): Promise<Application> {
    const application = await this.findOne(id, userId);
    Object.assign(application, updateApplicationDto);
    return this.applicationRepository.save(application);
  }

  async remove(id: string, userId: string): Promise<void> {
    const application = await this.findOne(id, userId);
    await this.applicationRepository.remove(application);
  }

  async getScannedUrls(userId: string): Promise<{ applicationId: string | null; url: string; name: string | null; scanCount: number }[]> {
    const result = await this.scanRepository
      .createQueryBuilder('s')
      .select('s.applicationId', 'applicationId')
      .addSelect('s.targetUrl', 'url')
      .addSelect('a.name', 'name')
      .addSelect('COUNT(s.id)', 'scanCount')
      .leftJoin('s.application', 'a')
      .where('s.userId = :userId', { userId })
      .groupBy('s.applicationId')
      .addGroupBy('s.targetUrl')
      .addGroupBy('a.name')
      .orderBy('scanCount', 'DESC')
      .getRawMany();

    return result.map((r) => ({
      applicationId: r.applicationId,
      url: r.url,
      name: r.name,
      scanCount: parseInt(r.scanCount, 10),
    }));
  }
}
