import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';
import { User } from '../users/user.entity';
import {
  DomainVerificationMethod,
  DomainVerificationStatus,
} from './domain-verification.enums';

@Entity('domain_verifications')
@Unique('UQ_domain_verifications_user_hostname', ['userId', 'hostname'])
@Index('IDX_domain_verifications_hostname_status', ['hostname', 'status'])
export class DomainVerification {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user: User;

  /** Hostname normalizado (minúsculo, punycode, sem porta/path/ponto final). */
  @Column({ type: 'varchar', length: 253 })
  hostname: string;

  /** Valor completo do challenge: quacksec-verification=<hex 128 bits>. */
  @Column({ type: 'varchar', length: 64 })
  token: string;

  @Column({
    type: 'enum',
    enum: DomainVerificationMethod,
    nullable: true,
  })
  method: DomainVerificationMethod | null;

  @Column({
    type: 'enum',
    enum: DomainVerificationStatus,
    default: DomainVerificationStatus.PENDING,
  })
  status: DomainVerificationStatus;

  @Column({ type: 'timestamp', nullable: true })
  verifiedAt: Date | null;

  @Column({ type: 'timestamp', nullable: true })
  lastCheckedAt: Date | null;

  @Column({ type: 'timestamp', nullable: true })
  expiresAt: Date | null;

  /** Texto curto e sem segredo (nunca contém o token completo). */
  @Column({ type: 'text', nullable: true })
  lastError: string | null;

  /**
   * Falhas consecutivas na reverificação. Usado para tolerar erros
   * transitórios de rede: um único erro não expira o domínio.
   */
  @Column({ type: 'int', default: 0 })
  failureCount: number;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
