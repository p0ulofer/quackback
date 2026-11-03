import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { User } from '../users/user.entity';

@Entity('email_verification_tokens')
@Index('IDX_email_verification_tokens_userId', ['userId'])
@Index('UQ_email_verification_tokens_tokenHash', ['tokenHash'], {
  unique: true,
})
export class EmailVerificationToken {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user: User;

  /** sha256(token) em hexadecimal. O token puro nunca é persistido. */
  @Column({ type: 'varchar', length: 64 })
  tokenHash: string;

  /**
   * HMAC-SHA256 do código de 6 dígitos. Nulo em desafios antigos criados
   * antes do fluxo por código. O código puro nunca é persistido.
   */
  @Column({ type: 'varchar', length: 64, nullable: true })
  codeHash: string | null;

  @Column({ type: 'timestamptz' })
  expiresAt: Date;

  /** Validade curta (10 min por padrão) do código de 6 dígitos. */
  @Column({ type: 'timestamptz', nullable: true })
  codeExpiresAt: Date | null;

  /** Tentativas incorretas de código. Ao atingir o máximo, exige novo código. */
  @Column({ type: 'int', default: 0 })
  attempts: number;

  @Column({ type: 'timestamptz', nullable: true })
  usedAt: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
