import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

/** Trilha de auditoria de ações sensíveis. Nunca guarda tokens ou segredos. */
@Entity('audit_logs')
@Index('IDX_audit_logs_userId', ['userId'])
@Index('IDX_audit_logs_action', ['action'])
export class AuditLog {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid', nullable: true })
  userId: string | null;

  @Column({ type: 'varchar', length: 100 })
  action: string;

  @Column({ type: 'jsonb', nullable: true })
  metadata: Record<string, unknown> | null;

  @Column({ type: 'varchar', length: 45, nullable: true })
  requesterIp: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
