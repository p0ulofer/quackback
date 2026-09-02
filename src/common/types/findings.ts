import { Severity, Confidence, ScanModule } from '../enums';

export interface VulnerabilityFinding {
  title: string;
  description: string;
  severity: Severity;
  confidence: Confidence;
  module: ScanModule;
  source?: string;
  affectedEndpoint?: string;
  evidence?: string;
  recommendation: string;
  cweId?: string;
  cveIds?: string[];
}

export interface DependencyFinding {
  name: string;
  detectedVersion: string;
  confidence: Confidence;
  detectionMethod: string;
  latestVersion?: string;
}
