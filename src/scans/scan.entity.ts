import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  OneToMany,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import { ScanStatus, ScanModule } from '../common/enums';
import { Vulnerability } from '../vulnerabilities/vulnerability.entity';
import { Dependency } from '../dependencies/dependency.entity';
import { User } from '../users/user.entity';
import { Application } from '../applications/application.entity';

@Entity('scans')
export class Scan {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 2048 })
  targetUrl: string;

  @Column({ type: 'uuid', nullable: true })
  userId: string;

  @ManyToOne(() => User, (user) => user.scans, {
    onDelete: 'CASCADE',
    nullable: true,
  })
  @JoinColumn({ name: 'userId' })
  user: User;

  @Column({ type: 'uuid', nullable: true })
  applicationId: string;

  @ManyToOne(() => Application, (app) => app.scans, {
    onDelete: 'SET NULL',
    nullable: true,
  })
  @JoinColumn({ name: 'applicationId' })
  application: Application;

  @Column({ type: 'varchar', length: 255, nullable: true })
  domainVerified: boolean;

  @Column({
    type: 'enum',
    enum: ScanStatus,
    default: ScanStatus.PENDING,
  })
  status: ScanStatus;

  @Column({
    type: 'simple-array',
    nullable: true,
  })
  modules: ScanModule[];

  @Column({ type: 'int', default: 0 })
  totalVulnerabilities: number;

  @Column({ type: 'int', default: 0 })
  criticalCount: number;

  @Column({ type: 'int', default: 0 })
  highCount: number;

  @Column({ type: 'int', default: 0 })
  mediumCount: number;

  @Column({ type: 'int', default: 0 })
  lowCount: number;

  @Column({ type: 'int', default: 0 })
  infoCount: number;

  @Column({ type: 'int', default: 0 })
  routesTested: number;

  @Column({ type: 'decimal', precision: 3, scale: 1, nullable: true })
  securityScore: number;

  @Column({ type: 'text', nullable: true })
  errorMessage: string;

  @Column({ type: 'timestamp', nullable: true })
  startedAt: Date;

  @Column({ type: 'timestamp', nullable: true })
  completedAt: Date;

  @OneToMany(() => Vulnerability, (vuln) => vuln.scan, { cascade: true })
  vulnerabilities: Vulnerability[];

  @OneToMany(() => Dependency, (dep) => dep.scan, { cascade: true })
  dependencies: Dependency[];

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
