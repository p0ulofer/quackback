import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AuditLog } from './audit-log.entity';

export interface AuditLogEntry {
  userId?: string | null;
  action: string;
  metadata?: Record<string, unknown> | null;
  requesterIp?: string | null;
}

@Injectable()
export class AuditLogService {
  private readonly logger = new Logger(AuditLogService.name);

  constructor(
    @InjectRepository(AuditLog)
    private readonly auditLogRepository: Repository<AuditLog>,
  ) {}

  /**
   * Auditoria é best-effort: uma falha ao gravar o log não pode derrubar o
   * fluxo principal (registro, verificação, troca de e-mail).
   */
  async record(entry: AuditLogEntry): Promise<void> {
    try {
      await this.auditLogRepository.insert({
        userId: entry.userId ?? null,
        action: entry.action,
        metadata: (entry.metadata ?? null) as any,
        requesterIp: entry.requesterIp ?? null,
      });
    } catch (error) {
      this.logger.warn(
        `Falha ao gravar AuditLog (${entry.action}): ${(error as Error).message}`,
      );
    }
  }
}
