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
import { DomainAuthorizationService } from '../domains/domain-authorization.service';
import { TargetUrlService } from '../common/security/target-url.service';
import { UrlSafetyService } from '../common/security/url-safety.service';

@Injectable()
export class ApplicationsService {
  constructor(
    @InjectRepository(Application)
    private readonly applicationRepository: Repository<Application>,
    @InjectRepository(Scan)
    private readonly scanRepository: Repository<Scan>,
    private readonly domainAuthorization: DomainAuthorizationService,
    private readonly targetUrlService: TargetUrlService,
    private readonly urlSafetyService: UrlSafetyService,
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
    requesterIp?: string,
  ): Promise<Application> {
    const application = await this.findOne(id, userId);

    // Alterar a URL de uma aplicação pode direcionar scans futuros: exige
    // propriedade comprovada do novo host (ou DEMO_TARGETS), igual ao POST /scans.
    if (
      updateApplicationDto.url &&
      updateApplicationDto.url !== application.url
    ) {
      const target = this.targetUrlService.normalize(updateApplicationDto.url);
      await this.urlSafetyService.validateTarget(target);
      await this.domainAuthorization.assertCanScan(userId, target, requesterIp);
      updateApplicationDto.url = target.href;
    }

    Object.assign(application, updateApplicationDto);
    return this.applicationRepository.save(application);
  }

  async remove(id: string, userId: string): Promise<void> {
    const application = await this.findOne(id, userId);
    await this.applicationRepository.remove(application);
  }

  async getScannedUrls(userId: string): Promise<
    {
      applicationId: string | null;
      url: string;
      name: string | null;
      scanCount: number;
    }[]
  > {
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
