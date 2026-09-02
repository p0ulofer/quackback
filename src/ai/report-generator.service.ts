import { Injectable, Logger } from '@nestjs/common';
import { Severity, Confidence, ScanModule } from '../common/enums';
import { VulnerabilityFinding } from '../common/types/findings';
import { EvidenceSanitizerService } from '../common/security/evidence-sanitizer.service';
import {
  AiStructuredFinding,
  GeminiService,
  RawEvidenceItem,
  ToolSource,
} from './gemini.service';

const SEVERITY_MAP: Record<string, Severity> = {
  critical: Severity.CRITICAL,
  high: Severity.HIGH,
  medium: Severity.MEDIUM,
  low: Severity.LOW,
  info: Severity.INFO,
};

const CONFIDENCE_MAP: Record<string, Confidence> = {
  high: Confidence.HIGH,
  medium: Confidence.MEDIUM,
  low: Confidence.LOW,
};

function mapSeverity(value: string | undefined, fallback: Severity): Severity {
  return SEVERITY_MAP[value?.toLowerCase() ?? ''] ?? fallback;
}

function mapConfidence(
  value: string | undefined,
  fallback: Confidence,
): Confidence {
  return CONFIDENCE_MAP[value?.toLowerCase() ?? ''] ?? fallback;
}

@Injectable()
export class ReportGeneratorService {
  private readonly logger = new Logger(ReportGeneratorService.name);

  constructor(
    private readonly gemini: GeminiService,
    private readonly sanitizer: EvidenceSanitizerService,
  ) {}

  async generate(
    tool: ToolSource,
    module: ScanModule,
    targetUrl: string,
    items: RawEvidenceItem[],
    context?: { hasAuthenticatedSurface?: boolean },
  ): Promise<VulnerabilityFinding[]> {
    if (items.length === 0) return [];

    const sanitized = items.map((item) => ({
      ...item,
      evidence: this.sanitizer.sanitize(item.evidence ?? ''),
    }));

    let ai: AiStructuredFinding[] | null = null;
    if (this.gemini.isEnabled) {
      ai = await this.gemini.classify(tool, targetUrl, sanitized, context);
    }

    if (ai && ai.length > 0) {
      return this.mapAiFindings(ai, sanitized, module, targetUrl, tool);
    }

    if (ai === null && this.gemini.isEnabled) {
      this.logger.log(
        `Gemini indisponível para ${tool} — usando classificação heurística local`,
      );
    }

    return this.fallbackFindings(tool, sanitized, module, targetUrl);
  }

  private mapAiFindings(
    ai: AiStructuredFinding[],
    items: RawEvidenceItem[],
    module: ScanModule,
    targetUrl: string,
    tool: ToolSource,
  ): VulnerabilityFinding[] {
    return ai.slice(0, items.length).map((finding, index) => {
      const source = items[index] ?? {};
      const category = finding.category?.trim()
        ? `\n\nCategoria OWASP: ${finding.category.trim()}`
        : '';

      return {
        title: finding.title || source.title || 'Achado de segurança',
        source: tool,
        description:
          `${finding.description || source.description || ''}${category}`.trim(),
        severity: mapSeverity(
          finding.severity,
          mapSeverity(source.severity, Severity.INFO),
        ),
        confidence: mapConfidence(
          finding.confidence,
          mapConfidence(source.confidence, Confidence.LOW),
        ),
        module,
        affectedEndpoint:
          finding.endpoint || source.endpoint || targetUrl || undefined,
        evidence: finding.evidence || source.evidence || undefined,
        recommendation:
          finding.recommendation ||
          'Revise o achado e aplique a correção recomendada.',
        cweId: finding.cweId || source.cweId || undefined,
        cveIds: finding.cveIds?.length
          ? finding.cveIds
          : source.cveIds?.length
            ? source.cveIds
            : undefined,
      };
    });
  }

  private fallbackFindings(
    tool: ToolSource,
    items: RawEvidenceItem[],
    module: ScanModule,
    targetUrl: string,
  ): VulnerabilityFinding[] {
    switch (tool) {
      case 'nuclei':
        return items.map((item) => ({
          ...this.nucleiFinding(item, module),
          source: tool,
        }));
      case 'ffuf':
        return items.map((item) => ({
          ...this.ffufFinding(item, module),
          source: tool,
        }));
      case 'nikto':
        return items.map((item) => ({
          ...this.niktoFinding(item, module),
          source: tool,
        }));
      case 'testssl':
        return items.map((item) => ({
          ...this.testsslFinding(item, module, targetUrl),
          source: tool,
        }));
      default:
        return [];
    }
  }

  private nucleiFinding(
    item: RawEvidenceItem,
    module: ScanModule,
  ): VulnerabilityFinding {
    return {
      title: item.title || 'Achado detectado por template (Nuclei)',
      description:
        item.description ||
        'A ferramenta Nuclei encontrou uma correspondência de template na resposta do alvo.',
      severity: mapSeverity(item.severity, Severity.MEDIUM),
      confidence: mapConfidence(item.confidence, Confidence.HIGH),
      module,
      affectedEndpoint: item.endpoint || undefined,
      evidence: item.evidence || item.title || undefined,
      recommendation: this.genericRecommendation(
        mapSeverity(item.severity, Severity.MEDIUM),
      ),
      cweId: item.cweId || undefined,
      cveIds: item.cveIds?.length ? item.cveIds : undefined,
    };
  }

  private ffufFinding(
    item: RawEvidenceItem,
    module: ScanModule,
  ): VulnerabilityFinding {
    return {
      title: item.title || 'Rota descoberta por fuzzing',
      description:
        item.description ||
        'O fuzzing de diretórios (ffuf) encontrou uma rota que responde ao servidor.',
      severity: mapSeverity(item.severity, Severity.INFO),
      confidence: mapConfidence(item.confidence, Confidence.HIGH),
      module,
      affectedEndpoint: item.endpoint || undefined,
      evidence: item.evidence || undefined,
      recommendation:
        'Revise se a rota é necessária em produção; se não, bloqueie ou remova.',
      cweId: item.cweId || 'CWE-1104',
    };
  }

  private niktoFinding(
    item: RawEvidenceItem,
    module: ScanModule,
  ): VulnerabilityFinding {
    const severity = mapSeverity(item.severity, Severity.MEDIUM);

    return {
      title: item.title || 'Item reportado pelo Nikto',
      description:
        item.description || 'O scanner Nikto reportou um item no alvo.',
      severity,
      confidence: mapConfidence(item.confidence, Confidence.MEDIUM),
      module,
      affectedEndpoint: item.endpoint || undefined,
      evidence: item.evidence || item.title || undefined,
      recommendation: this.genericRecommendation(severity),
      cweId: item.cweId || undefined,
      cveIds: item.cveIds?.length ? item.cveIds : undefined,
    };
  }

  private testsslFinding(
    item: RawEvidenceItem,
    module: ScanModule,
    targetUrl: string,
  ): VulnerabilityFinding {
    const severity = mapSeverity(item.severity, Severity.MEDIUM);

    return {
      title: item.title || 'Achado de configuração TLS',
      description:
        item.description || 'A checagem testssl.sh reportou um problema.',
      severity,
      confidence: mapConfidence(item.confidence, Confidence.HIGH),
      module,
      affectedEndpoint: item.endpoint || targetUrl || undefined,
      evidence: item.evidence || undefined,
      recommendation: this.genericRecommendation(severity),
      cweId: item.cweId || undefined,
      cveIds: item.cveIds?.length ? item.cveIds : undefined,
    };
  }

  private genericRecommendation(severity: Severity): string {
    switch (severity) {
      case Severity.CRITICAL:
      case Severity.HIGH:
        return 'Corrija imediatamente: aplique os patches/atualizações disponíveis e restrinja o acesso ao recurso afetado.';
      case Severity.MEDIUM:
        return 'Corrija em prazo curto: aplique as boas práticas de configuração e monitore o recurso afetado.';
      default:
        return 'Avalie a exposição e aplique a correção recomendada para reduzir a superfície de ataque.';
    }
  }
}
