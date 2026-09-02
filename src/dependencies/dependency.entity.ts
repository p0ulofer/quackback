import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import { Confidence } from '../common/enums';
import { Scan } from '../scans/scan.entity';

@Entity('dependencies')
export class Dependency {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 255 })
  name: string;

  @Column({ type: 'varchar', length: 100, nullable: true })
  detectedVersion: string;

  @Column({
    type: 'enum',
    enum: Confidence,
  })
  confidence: Confidence;

  @Column({ type: 'varchar', length: 100, nullable: true })
  latestVersion: string;

  @Column({ type: 'text', nullable: true })
  detectionMethod: string;

  @Column({ type: 'uuid' })
  scanId: string;

  @ManyToOne(() => Scan, (scan) => scan.dependencies, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'scanId' })
  scan: Scan;

  @CreateDateColumn()
  createdAt: Date;
}
