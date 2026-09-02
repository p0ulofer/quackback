import { ScanStatus } from '../../common/enums';

export class ScanResponseDto {
  id: string;
  targetUrl: string;
  status: ScanStatus;
  modules: string[];
  totalVulnerabilities: number;
  criticalCount: number;
  highCount: number;
  mediumCount: number;
  lowCount: number;
  infoCount: number;
  securityScore: number | null;
  startedAt: Date | null;
  completedAt: Date | null;
  createdAt: Date;
}
