import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  OneToMany,
} from 'typeorm';
import { Exclude } from 'class-transformer';
import { Scan } from '../scans/scan.entity';

@Entity('users')
export class User {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 255 })
  name: string;

  @Column({ type: 'varchar', length: 255, unique: true })
  email: string;

  /** Null = e-mail ainda não comprovado. Contas anteriores à migration ficam verificadas. */
  @Column({ type: 'timestamptz', nullable: true })
  emailVerifiedAt: Date | null;

  /** Novo e-mail aguardando confirmação por código/link; só vira `email` após a confirmação. */
  @Column({ type: 'varchar', length: 255, nullable: true })
  pendingEmail: string | null;

  @Column({ type: 'varchar', length: 255 })
  @Exclude()
  passwordHash: string;

  @OneToMany(() => Scan, (scan) => scan.user)
  scans: Scan[];

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
