import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, In } from 'typeorm';
import { RemediationPlan } from './remediation-plan.entity';
import { RemediationPlanVulnerability } from './remediation-plan-vulnerability.entity';
import { Vulnerability } from '../vulnerabilities/vulnerability.entity';
import {
  RemediationPlanStatus,
  RemediationPlanVulnStatus,
  VulnerabilityStatus,
} from '../common/enums';
import {
  CreateRemediationPlanDto,
  UpdateRemediationPlanDto,
  UpdatePlanVulnStatusDto,
} from './dto';

@Injectable()
export class RemediationPlansService {
  constructor(
    @InjectRepository(RemediationPlan)
    private readonly planRepository: Repository<RemediationPlan>,
    @InjectRepository(RemediationPlanVulnerability)
    private readonly planVulnRepository: Repository<RemediationPlanVulnerability>,
    @InjectRepository(Vulnerability)
    private readonly vulnRepository: Repository<Vulnerability>,
  ) {}

  async create(
    userId: string,
    dto: CreateRemediationPlanDto,
  ): Promise<RemediationPlan> {
    if (!dto.vulnerabilityIds.length) {
      throw new BadRequestException('Selecione pelo menos uma vulnerabilidade');
    }

    const vulns = await this.vulnRepository.find({
      where: { id: In(dto.vulnerabilityIds) },
      relations: { scan: true },
    });

    if (vulns.length !== dto.vulnerabilityIds.length) {
      throw new BadRequestException(
        'Uma ou mais vulnerabilidades não foram encontradas',
      );
    }

    for (const vuln of vulns) {
      if (vuln.scan.userId !== userId) {
        throw new ForbiddenException(
          'Acesso negado a uma ou mais vulnerabilidades',
        );
      }
    }

    const plan = this.planRepository.create({
      title: dto.title,
      description: dto.description,
      createdById: userId,
      assignedToId: dto.assignedToId,
      dueDate: dto.dueDate ? new Date(dto.dueDate) : undefined,
    });
    const savedPlan = await this.planRepository.save(plan);

    const planVulns = dto.vulnerabilityIds.map((vulnId) =>
      this.planVulnRepository.create({
        remediationPlanId: savedPlan.id,
        vulnerabilityId: vulnId,
        status: RemediationPlanVulnStatus.PENDING,
      }),
    );
    await this.planVulnRepository.save(planVulns);

    for (const vulnId of dto.vulnerabilityIds) {
      await this.vulnRepository.update(vulnId, {
        status: VulnerabilityStatus.CONFIRMED,
      });
    }

    return this.findOne(userId, savedPlan.id);
  }

  async findAll(userId: string): Promise<RemediationPlan[]> {
    return this.planRepository.find({
      where: { createdById: userId },
      relations: {
        vulnerabilities: { vulnerability: { scan: true } },
      },
      order: { createdAt: 'DESC' },
    });
  }

  async findOne(userId: string, id: string): Promise<RemediationPlan> {
    const plan = await this.planRepository.findOne({
      where: { id },
      relations: {
        vulnerabilities: { vulnerability: { scan: true } },
        createdBy: true,
        assignedTo: true,
      },
    });

    if (!plan) {
      throw new NotFoundException('Plano de correção não encontrado');
    }

    if (plan.createdById !== userId) {
      throw new ForbiddenException('Acesso negado');
    }

    return plan;
  }

  async update(
    userId: string,
    id: string,
    dto: UpdateRemediationPlanDto,
  ): Promise<RemediationPlan> {
    const plan = await this.findOne(userId, id);

    if (dto.title !== undefined) plan.title = dto.title;
    if (dto.description !== undefined) plan.description = dto.description;
    if (dto.assignedToId !== undefined) plan.assignedToId = dto.assignedToId;
    if (dto.dueDate !== undefined)
      plan.dueDate = dto.dueDate ? new Date(dto.dueDate) : null;

    if (dto.status !== undefined) {
      plan.status = dto.status;
      if (dto.status === RemediationPlanStatus.DONE) {
        plan.completedAt = new Date();
      }
    }

    await this.planRepository.save(plan);
    return this.findOne(userId, id);
  }

  async updateVulnerabilityStatus(
    userId: string,
    planId: string,
    vulnId: string,
    dto: UpdatePlanVulnStatusDto,
  ): Promise<RemediationPlan> {
    await this.findOne(userId, planId);

    const planVuln = await this.planVulnRepository.findOne({
      where: { remediationPlanId: planId, vulnerabilityId: vulnId },
    });

    if (!planVuln) {
      throw new NotFoundException('Vulnerabilidade não encontrada neste plano');
    }

    const statusMap: Record<string, VulnerabilityStatus> = {
      resolved: VulnerabilityStatus.FIXED,
      false_positive: VulnerabilityStatus.FALSE_POSITIVE,
      risk_accepted: VulnerabilityStatus.FIXED,
    };

    planVuln.status = dto.status as RemediationPlanVulnStatus;
    planVuln.resolutionNote = dto.resolutionNote ?? '';
    planVuln.resolvedAt = new Date();
    await this.planVulnRepository.save(planVuln);

    await this.vulnRepository.update(vulnId, {
      status: statusMap[dto.status],
    });

    const plan = await this.planRepository.findOne({
      where: { id: planId },
      relations: { vulnerabilities: true },
    });

    if (!plan) {
      throw new NotFoundException('Plano de correção não encontrado');
    }

    const allResolved = plan.vulnerabilities.every(
      (v) => v.status !== RemediationPlanVulnStatus.PENDING,
    );

    if (allResolved && plan.status !== RemediationPlanStatus.DONE) {
      plan.status = RemediationPlanStatus.DONE;
      plan.completedAt = new Date();
      await this.planRepository.save(plan);
    }

    return this.findOne(userId, planId);
  }

  async remove(userId: string, id: string): Promise<void> {
    const plan = await this.findOne(userId, id);
    await this.planRepository.remove(plan);
  }
}
