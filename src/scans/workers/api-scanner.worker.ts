import { Injectable, Logger } from '@nestjs/common';
import axios, { AxiosInstance, AxiosResponse } from 'axios';
import * as yaml from 'js-yaml';
import { Severity, Confidence, ScanModule } from '../../common/enums';
import { VulnerabilityFinding } from '../../common/types/findings';
import { EvidenceSanitizerService } from '../../common/security/evidence-sanitizer.service';
import { Soft404Service } from '../../common/security/soft-404.service';
import { ToolRunnerService } from '../../common/tools/tool-runner.service';
import {
  ScanCancellationService,
  ScanCancelledError,
} from '../../common/cancellation/scan-cancellation.service';
import { ReportGeneratorService } from '../../ai/report-generator.service';
import { RawEvidenceItem } from '../../ai/gemini.service';
import { TOOL_DEFAULTS } from '../../common/tools/tools.config';
import type { PinnedLookup } from '../../common/security/url-safety.service';

interface ScanResult {
  vulnerabilities: VulnerabilityFinding[];
  routesTested: number;
}

interface OpenApiPath {
  path: string;
  methods: string[];
}

interface OpenApiSpec {
  paths?: Record<string, Record<string, unknown>>;
}

interface NucleiJsonResult {
  'template-id'?: string;
  'matched-at'?: string;
  info?: {
    name?: string;
    severity?: string;
    description?: string;
    classification?: {
      'cve-id'?: string[];
      'cwe-id'?: string[];
    };
  };
  'extracted-results'?: string[];
  'matcher-name'?: string;
}

interface FfufResult {
  results?: FfufEntry[];
}

interface FfufEntry {
  input?: Record<string, string>;
  url?: string;
  status?: number;
  content_length?: number;
  redirectlocation?: string;
}

interface NiktoHostResult {
  host?: string;
  ip?: string;
  port?: string;
  vulnerabilities?: {
    id?: string;
    msg?: string;
    url?: string;
    osvdb?: string;
  }[];
}

const DEV_ENDPOINTS = [
  '/debug',
  '/test',
  '/dev',
  '/.git',
  '/.git/config',
  '/actuator',
  '/actuator/env',
  '/actuator/health',
  '/phpinfo.php',
  '/server-status',
  '/server-info',
  '/.env',
  '/config.json',
  '/webpack.config.js',
  '/.DS_Store',
  '/backup',
  '/admin',
  '/console',
  '/_debug',
  '/telescope',
  '/horizon',
];

const SWAGGER_PATHS = [
  '/swagger',
  '/swagger-ui',
  '/swagger-ui.html',
  '/swagger/v1/swagger.json',
  '/api-docs',
  '/openapi.json',
  '/openapi.yaml',
  '/openapi.yml',
  '/api/swagger',
  '/api/openapi.json',
  '/docs',
];

@Injectable()
export class ApiScannerWorker {
  private readonly logger = new Logger(ApiScannerWorker.name);
  private httpClient: AxiosInstance;

  constructor(
    private readonly sanitizer: EvidenceSanitizerService,
    private readonly soft404Service: Soft404Service,
    private readonly toolRunner: ToolRunnerService,
    private readonly reportGenerator: ReportGeneratorService,
    private readonly cancellation: ScanCancellationService,
  ) {
    this.httpClient = axios.create({
      timeout: 5000,
      validateStatus: () => true,
      maxRedirects: 5,
      headers: { 'User-Agent': 'CyberLens-Security-Scanner/1.0' },
    });
  }

  async scan(
    targetUrl: string,
    scanId?: string,
    lookup?: PinnedLookup,
  ): Promise<ScanResult> {
    this.logger.log(`Scanning API: ${targetUrl}`);
    const vulnerabilities: VulnerabilityFinding[] = [];
    let routesTested = 0;

    // DNS pinado: as requisições axios usam somente os IPs já validados.
    // BullMQ usa concorrência 1 por worker, então o default é seguro.
    const previousLookup = this.httpClient.defaults.lookup;
    if (lookup) this.httpClient.defaults.lookup = lookup as any;

    try {
      const baseUrl = this.normalizeUrl(targetUrl);

      const hasAuthSurface = await this.detectAuthenticatedSurface(baseUrl);
      this.cancellation.throwIfCancelled(scanId);

      const openApiPaths = await this.discoverOpenApiPaths(baseUrl);
      this.cancellation.throwIfCancelled(scanId);

      const rateLimitResults = await this.checkRateLimiting(
        baseUrl,
        hasAuthSurface,
      );
      vulnerabilities.push(...rateLimitResults);
      this.cancellation.throwIfCancelled(scanId);

      const methodResults = await this.checkHttpMethods(baseUrl, openApiPaths);
      vulnerabilities.push(...methodResults);
      this.cancellation.throwIfCancelled(scanId);

      const devEndpointResults = await this.checkDevEndpoints(baseUrl);
      vulnerabilities.push(...devEndpointResults);
      this.cancellation.throwIfCancelled(scanId);

      const swaggerResults = await this.checkSwaggerExposure(
        baseUrl,
        openApiPaths,
      );
      vulnerabilities.push(...swaggerResults);
      this.cancellation.throwIfCancelled(scanId);

      const validationResults = await this.checkInputValidation(baseUrl);
      vulnerabilities.push(...validationResults);
      this.cancellation.throwIfCancelled(scanId);

      const versionResults = await this.checkOldApiVersions(baseUrl);
      vulnerabilities.push(...versionResults);
      this.cancellation.throwIfCancelled(scanId);

      const webToolResults = await this.runWebTools(
        baseUrl,
        hasAuthSurface,
        scanId,
      );
      vulnerabilities.push(...webToolResults.findings);
      routesTested = webToolResults.routesTested;
    } catch (error) {
      if (error instanceof ScanCancelledError) throw error;
      this.logger.error(`API scan error: ${(error as Error).message}`);
    } finally {
      if (lookup) this.httpClient.defaults.lookup = previousLookup;
    }

    return { vulnerabilities, routesTested };
  }

  private async discoverOpenApiPaths(baseUrl: string): Promise<OpenApiPath[]> {
    const paths: OpenApiPath[] = [];

    for (const swaggerPath of SWAGGER_PATHS) {
      try {
        const response = await this.httpClient.get(`${baseUrl}${swaggerPath}`);

        if (response.status !== 200) continue;

        const contentType = String(
          response.headers['content-type'] || '',
        ).toLowerCase();

        let spec: OpenApiSpec | null = null;
        if (typeof response.data === 'object') {
          spec = response.data as OpenApiSpec;
        } else if (
          contentType.includes('yaml') ||
          swaggerPath.endsWith('.yaml') ||
          swaggerPath.endsWith('.yml')
        ) {
          spec = yaml.load(response.data as string) as OpenApiSpec | null;
        } else {
          try {
            spec = JSON.parse(response.data as string) as OpenApiSpec;
          } catch {
            continue;
          }
        }

        if (spec?.paths && typeof spec.paths === 'object') {
          for (const [path, item] of Object.entries(spec.paths)) {
            if (!item || typeof item !== 'object') continue;
            const methods = Object.keys(item).filter((m) =>
              [
                'get',
                'post',
                'put',
                'delete',
                'patch',
                'options',
                'head',
              ].includes(m.toLowerCase()),
            );
            if (methods.length > 0) {
              paths.push({ path, methods });
            }
          }
          this.logger.log(
            `OpenAPI spec found at ${swaggerPath}: ${paths.length} paths`,
          );
          break;
        }
      } catch {
        // Skip
      }
    }

    return paths;
  }

  private async checkRateLimiting(
    baseUrl: string,
    hasAuthSurface?: boolean,
  ): Promise<VulnerabilityFinding[]> {
    const vulns: VulnerabilityFinding[] = [];

    try {
      const responses: AxiosResponse[] = [];
      for (let i = 0; i < 20; i++) {
        const response = await this.httpClient.get(baseUrl, {
          headers: { 'X-Request-Index': i.toString() },
          timeout: 3000,
        });
        responses.push(response);

        if (response.status === 429 || response.status === 503) {
          break;
        }
        await new Promise((r) => setTimeout(r, 100));
      }

      const blocked = responses.some(
        (r) => r.status === 429 || r.status === 503,
      );

      const hasRateLimitHeaders = responses.some(
        (r) =>
          r.headers['x-ratelimit-limit'] ||
          r.headers['x-ratelimit-remaining'] ||
          r.headers['retry-after'],
      );

      if (!blocked && !hasRateLimitHeaders) {
        const severity = hasAuthSurface ? Severity.MEDIUM : Severity.LOW;

        vulns.push({
          title: 'Ausência de Rate Limiting detectada',
          description: hasAuthSurface
            ? 'O endpoint não possui rate limiting configurado. 20 requisições sequenciais foram realizadas sem bloqueio ou headers de rate limit. Isso pode permitir ataques de força bruta contra funcionalidades autenticadas.'
            : 'O endpoint não possui rate limiting configurado. 20 requisições sequenciais foram realizadas sem bloqueio ou headers de rate limit. Embora o alvo não tenha sinais de autenticação, rate limiting é uma boa prática para prevenir abuso de recursos.',
          severity,
          confidence: Confidence.MEDIUM,
          module: ScanModule.API_SCANNER,
          affectedEndpoint: baseUrl,
          evidence: this.sanitizer.sanitize(
            `Status codes: ${responses.map((r) => r.status).join(', ')}${hasAuthSurface ? ' (superfície autenticada detectada)' : ''}`,
          ),
          recommendation:
            'Implemente rate limiting usando headers X-RateLimit-* ou middlewares como express-rate-limit.',
          cweId: 'CWE-770',
          source: 'rate-limit',
        });
      }
    } catch (error) {
      this.logger.warn(`Rate limit check failed: ${(error as Error).message}`);
    }

    return vulns;
  }

  private async checkHttpMethods(
    baseUrl: string,
    openApiPaths: OpenApiPath[],
  ): Promise<VulnerabilityFinding[]> {
    const vulns: VulnerabilityFinding[] = [];
    const unnecessaryMethods = ['OPTIONS', 'TRACE', 'PUT', 'DELETE'];

    const targets = new Set<string>([baseUrl]);
    for (const p of openApiPaths) {
      targets.add(`${baseUrl}${p.path}`);
    }

    const methodsToTest = new Map<string, Set<string>>();
    for (const path of targets) {
      methodsToTest.set(path, new Set(unnecessaryMethods));
    }

    for (const p of openApiPaths) {
      const defined = p.methods.map((m) => m.toUpperCase());
      for (const m of defined) {
        const set = methodsToTest.get(`${baseUrl}${p.path}`);
        if (set) set.delete(m);
      }
    }

    for (const [endpoint, methods] of methodsToTest) {
      for (const method of methods) {
        try {
          const response = await this.httpClient.request({
            method: method.toLowerCase(),
            url: endpoint,
          });

          if (response.status < 400) {
            vulns.push({
              title: `Método HTTP ${method} habilitado desnecessariamente`,
              description: `O método ${method} está habilitado em ${endpoint} e retornou status ${response.status}. Métodos como TRACE podem ser explorados para ataques XST.`,
              severity: method === 'TRACE' ? Severity.HIGH : Severity.LOW,
              confidence: Confidence.HIGH,
              module: ScanModule.API_SCANNER,
              affectedEndpoint: endpoint,
              evidence: `Method: ${method}, Status: ${response.status}`,
              recommendation:
                method === 'TRACE'
                  ? 'Desabilite o método TRACE no servidor web.'
                  : `Considere desabilitar o método ${method} se não for necessário.`,
              cweId: method === 'TRACE' ? 'CWE-693' : 'CWE-749',
              source: 'http-methods',
            });
          }
        } catch {
          // Method not supported or error - skip
        }
      }
    }

    return vulns;
  }

  private async checkDevEndpoints(
    baseUrl: string,
  ): Promise<VulnerabilityFinding[]> {
    const vulns: VulnerabilityFinding[] = [];

    for (const path of DEV_ENDPOINTS) {
      try {
        const response = await this.httpClient.get(`${baseUrl}${path}`);

        if (response.status === 200) {
          // Soft-404: SPAs/serviços respondem 200 com a própria página (ou uma
          // página de erro idêntica) para QUALQUER rota inexistente. Se o corpo
          // é idêntico ao da homepage, o endpoint NÃO existe — não reportar.
          if (await this.soft404Service.isSoft404(baseUrl, response)) continue;

          const isDangerous =
            path.includes('.git') ||
            path.includes('.env') ||
            path.includes('actuator') ||
            path.includes('debug');

          vulns.push({
            title: `Endpoint de desenvolvimento exposto: ${path}`,
            description: `O endpoint ${path} está acessível publicamente e retornou status 200.`,
            severity: isDangerous ? Severity.HIGH : Severity.MEDIUM,
            confidence: Confidence.HIGH,
            module: ScanModule.API_SCANNER,
            affectedEndpoint: `${baseUrl}${path}`,
            evidence: this.sanitizer.sanitize({
              status: response.status,
              contentType: response.headers['content-type'] || 'unknown',
            }),
            recommendation: `Remova ou restrinja acesso ao endpoint ${path} em produção.`,
            cweId: 'CWE-215',
            source: 'dev-endpoints',
          });
        }
      } catch {
        // Endpoint not found or error - skip
      }
    }

    return vulns;
  }

  private async checkSwaggerExposure(
    baseUrl: string,
    openApiPaths: OpenApiPath[],
  ): Promise<VulnerabilityFinding[]> {
    const vulns: VulnerabilityFinding[] = [];

    if (openApiPaths.length > 0) {
      const samplePaths = openApiPaths.slice(0, 10).map((p) => p.path);
      vulns.push({
        title: 'Documentação Swagger/OpenAPI pública exposta',
        description:
          'A documentação da API está acessível publicamente sem autenticação. Isso expõe a estrutura completa da API e facilita ataques direcionados.',
        severity: Severity.MEDIUM,
        confidence: Confidence.HIGH,
        module: ScanModule.API_SCANNER,
        affectedEndpoint: baseUrl,
        evidence: this.sanitizer.sanitize(
          `Endpoints descobertos (amostra): ${samplePaths.join(', ')}`,
        ),
        recommendation:
          'Restrinja o acesso à documentação da API em produção ou exija autenticação.',
        cweId: 'CWE-200',
        source: 'swagger',
      });
      return vulns;
    }

    for (const path of SWAGGER_PATHS) {
      try {
        const response = await this.httpClient.get(`${baseUrl}${path}`);

        if (response.status === 200) {
          // Check for soft-404 - SPAs may return 200 with the same content
          if (await this.soft404Service.isSoft404(baseUrl, response)) continue;

          vulns.push({
            title: `Documentação Swagger/OpenAPI pública exposta: ${path}`,
            description: `A documentação da API está acessível em ${path} sem autenticação. Isso expõe a estrutura completa da API.`,
            severity: Severity.MEDIUM,
            confidence: Confidence.HIGH,
            module: ScanModule.API_SCANNER,
            affectedEndpoint: `${baseUrl}${path}`,
            evidence: this.sanitizer.sanitize({
              status: response.status,
              contentType: response.headers['content-type'] || 'unknown',
            }),
            recommendation:
              'Restrinja o acesso à documentação da API em produção ou exija autenticação.',
            cweId: 'CWE-200',
            source: 'swagger',
          });
          break;
        }
      } catch {
        // Skip
      }
    }

    return vulns;
  }

  private async checkInputValidation(
    baseUrl: string,
  ): Promise<VulnerabilityFinding[]> {
    const vulns: VulnerabilityFinding[] = [];
    const base = this.normalizeUrl(baseUrl);

    const testPayloads = [
      { name: 'SQL Injection', payload: "' OR 1=1 --" },
      { name: 'XSS Reflected', payload: '<script>alert(1)</script>' },
      { name: 'Path Traversal', payload: '../../../etc/passwd' },
      { name: 'Command Injection', payload: '; ls -la' },
    ];

    for (const test of testPayloads) {
      try {
        const response = await this.httpClient.get(base, {
          params: { q: test.payload, id: test.payload, search: test.payload },
        });

        const body = typeof response.data === 'string' ? response.data : '';
        const hasStackTrace =
          body.includes('Stack Trace') ||
          body.includes('at line') ||
          body.includes('Exception') ||
          body.includes('SyntaxError') ||
          body.includes('TypeError');
        const reflectsPayload = body.includes(test.payload);

        if (hasStackTrace) {
          vulns.push({
            title: `Stack trace exposta em erro de validação`,
            description: `O servidor retorna stack traces detalhadas quando recebe input inválido (${test.name}).`,
            severity: Severity.HIGH,
            confidence: Confidence.HIGH,
            module: ScanModule.API_SCANNER,
            affectedEndpoint: base,
            evidence: this.sanitizer.sanitize(
              `Payload: ${test.payload}, Response contém stack trace`,
            ),
            recommendation:
              'Configure o servidor para não expor detalhes de erro em produção.',
            cweId: 'CWE-209',
            source: 'input-validation',
          });
        } else if (reflectsPayload && test.name === 'XSS Reflected') {
          vulns.push({
            title: 'Possível XSS Reflected',
            description:
              'O servidor reflete o input do usuário sem sanitização.',
            severity: Severity.HIGH,
            confidence: Confidence.MEDIUM,
            module: ScanModule.API_SCANNER,
            affectedEndpoint: base,
            evidence: this.sanitizer.sanitize(
              `Payload refletido na resposta: ${test.payload}`,
            ),
            recommendation:
              'Implemente sanitização de output e Content-Security-Policy.',
            cweId: 'CWE-79',
            source: 'input-validation',
          });
        }
      } catch {
        // Skip
      }
    }

    return vulns;
  }

  private async checkOldApiVersions(
    baseUrl: string,
  ): Promise<VulnerabilityFinding[]> {
    const vulns: VulnerabilityFinding[] = [];
    const base = this.normalizeUrl(baseUrl);

    const versionPatterns = ['/v1/', '/v2/', '/api/v1', '/api/v2'];

    const available: {
      path: string;
      status: number;
      response: AxiosResponse;
    }[] = [];

    for (const version of versionPatterns) {
      try {
        const response = await this.httpClient.get(`${base}${version}`);
        available.push({ path: version, status: response.status, response });
      } catch {
        // Skip
      }
    }

    const activeV1 = available.filter(
      (a) => a.status === 200 && (a.path === '/v1/' || a.path === '/api/v1'),
    );
    const activeV2 = available.filter(
      (a) => a.status === 200 && (a.path === '/v2/' || a.path === '/api/v2'),
    );

    for (const item of activeV1) {
      // Check for soft-404 - SPAs may return 200 with the same content
      if (await this.soft404Service.isSoft404(baseUrl, item.response)) continue;

      if (activeV2.length > 0) {
        vulns.push({
          title: `Versão antiga de API exposta: ${item.path}`,
          description: `A versão ${item.path} da API está acessível junto com /v2/. Versões antigas podem conter vulnerabilidades já corrigidas e rotas esquecidas.`,
          severity: Severity.LOW,
          confidence: Confidence.HIGH,
          module: ScanModule.API_SCANNER,
          affectedEndpoint: `${base}${item.path}`,
          evidence: `Status: 200 (v1 e v2 ativas simultaneamente)`,
          recommendation:
            'Desabilite versões antigas da API ou redirecione para a versão atual.',
          cweId: 'CWE-1104',
          source: 'old-api',
        });
      } else {
        vulns.push({
          title: `Versão de API exposta: ${item.path}`,
          description: `A rota ${item.path} responde com status 200.`,
          severity: Severity.INFO,
          confidence: Confidence.MEDIUM,
          module: ScanModule.API_SCANNER,
          affectedEndpoint: `${base}${item.path}`,
          evidence: `Status: 200`,
          recommendation:
            'Verifique se essa versão de API ainda é necessária e protegida.',
          cweId: 'CWE-1104',
          source: 'old-api',
        });
      }
    }

    return vulns;
  }

  private async runWebTools(
    baseUrl: string,
    hasAuthSurface?: boolean,
    scanId?: string,
  ): Promise<{ findings: VulnerabilityFinding[]; routesTested: number }> {
    const findings: VulnerabilityFinding[] = [];
    let routesTested = 0;

    findings.push(...(await this.runNuclei(baseUrl, hasAuthSurface, scanId)));
    this.cancellation.throwIfCancelled(scanId);

    const ffufResult = await this.runFfuf(baseUrl, hasAuthSurface, scanId);
    findings.push(...ffufResult.findings);
    routesTested += ffufResult.routesTested;
    this.cancellation.throwIfCancelled(scanId);

    findings.push(...(await this.runNikto(baseUrl, hasAuthSurface, scanId)));

    return { findings, routesTested };
  }

  private async runNuclei(
    baseUrl: string,
    hasAuthSurface?: boolean,
    scanId?: string,
  ): Promise<VulnerabilityFinding[]> {
    if (!this.toolRunner.isToolEnabled('TOOL_NUCLEI_ENABLED', false)) {
      this.logger.log(
        'Nuclei desabilitado via configuração (TOOL_NUCLEI_ENABLED=false) — etapa pulada',
      );
      return [
        {
          title: 'Nuclei desabilitado nesta execução',
          description:
            'O módulo Nuclei foi intencionalmente desativado via configuração (TOOL_NUCLEI_ENABLED=false). Esta etapa não foi executada — não é uma falha, mas uma decisão de configuração. Para ativar, defina TOOL_NUCLEI_ENABLED=true.',
          severity: Severity.INFO,
          confidence: Confidence.HIGH,
          module: ScanModule.API_SCANNER,
          affectedEndpoint: baseUrl,
          evidence: 'TOOL_NUCLEI_ENABLED=false',
          recommendation:
            'Para executar varredura de CVEs e exposições com Nuclei, defina TOOL_NUCLEI_ENABLED=true na configuração.',
          cweId: 'CWE-1104',
          source: 'nuclei-skipped',
        },
      ];
    }

    const bin = this.toolRunner.getBin('NUCLEI_BIN', TOOL_DEFAULTS.nucleiBin);
    if (!(await this.toolRunner.isAvailable(bin))) return [];

    const isLab = this.toolRunner.scanMode === 'lab';
    const tags = isLab
      ? 'exposure,misconfiguration,headers,cve,default-login,tech'
      : 'exposure,misconfiguration,headers,cve';

    const concurrency = this.toolRunner.getConcurrency(
      'NUCLEI_CONCURRENCY',
      10,
    );

    const result = await this.toolRunner.run(
      {
        binary: bin,
        args: [
          '-u',
          baseUrl,
          '-jsonl',
          '-silent',
          '-no-color',
          '-severity',
          'low,medium,high,critical',
          '-tags',
          tags,
          '-rate-limit',
          '50',
          '-bulk-size',
          '20',
          '-c',
          String(concurrency),
          '-timeout',
          '10',
          '-retries',
          '1',
          '-no-interactsh',
        ],
        timeoutMs: this.toolRunner.getTimeoutMs(
          'TOOL_TIMEOUT_NUCLEI',
          TOOL_DEFAULTS.timeoutsMs.nuclei,
        ),
      },
      scanId,
    );

    this.cancellation.throwIfCancelled(scanId);

    this.logger.log(
      `Nuclei finalizado: exitCode=${result.exitCode}, timedOut=${result.timedOut}, stdout=${result.stdout.length}B, stderr=${result.stderr.length}B`,
    );

    if (result.stderr) {
      this.logger.warn(
        `Nuclei stderr (últimos 500 chars): ${result.stderr.slice(-500)}`,
      );
    }

    if (!result.available || !result.stdout) {
      this.logger.warn(
        `Nuclei: sem saída — available=${result.available}, exitCode=${result.exitCode}, timedOut=${result.timedOut}`,
      );
      return [];
    }

    const items: RawEvidenceItem[] = [];

    for (const line of result.stdout.split('\n')) {
      if (!line.trim()) continue;

      let parsed: NucleiJsonResult;
      try {
        parsed = JSON.parse(line) as NucleiJsonResult;
      } catch {
        continue;
      }

      const info = parsed.info;
      if (!info) continue;

      const severity = (info.severity ?? '').toLowerCase();
      if (severity === 'info' || !info.name) continue;

      items.push({
        title: info.name,
        description: info.description || undefined,
        severity,
        confidence: 'high',
        endpoint: parsed['matched-at'] || baseUrl,
        evidence: this.nucleiEvidence(parsed),
        cveIds: info.classification?.['cve-id']?.length
          ? info.classification['cve-id']
          : undefined,
        cweId: info.classification?.['cwe-id']?.[0],
        toolData: { templateId: parsed['template-id'] },
      });
    }

    if (items.length === 0) {
      this.logger.log(
        `Nuclei: 0 achados relevantes após filtros (tags: ${tags})`,
      );
      return [];
    }

    this.logger.log(`Nuclei: ${items.length} achados brutos (tags: ${tags})`);
    return this.reportGenerator.generate(
      'nuclei',
      ScanModule.API_SCANNER,
      baseUrl,
      items,
      { hasAuthenticatedSurface: hasAuthSurface },
    );
  }

  private nucleiEvidence(result: NucleiJsonResult): string | undefined {
    const extracted = result['extracted-results']
      ?.slice(0, 3)
      .map((value) => (value.length > 300 ? `${value.slice(0, 300)}…` : value))
      .join(', ');

    if (extracted) return `Extracted: ${extracted}`;
    if (result['matcher-name']) {
      return `Matcher: ${result['matcher-name']} (${result['template-id'] ?? 'template desconhecido'})`;
    }
    return `${result['template-id'] ?? 'template desconhecido'} matched at ${result['matched-at'] ?? 'alvo'}`;
  }

  private async runFfuf(
    baseUrl: string,
    hasAuthSurface?: boolean,
    scanId?: string,
  ): Promise<{ findings: VulnerabilityFinding[]; routesTested: number }> {
    const bin = this.toolRunner.getBin('FFUF_BIN', TOOL_DEFAULTS.ffufBin);
    const wordlist = await this.toolRunner.getWordlist();

    if (!(await this.toolRunner.fileExists(wordlist))) {
      this.logger.warn(`Wordlist não encontrada (${wordlist}) — ffuf ignorado`);
      return { findings: [], routesTested: 0 };
    }

    if (!(await this.toolRunner.isAvailable(bin)))
      return { findings: [], routesTested: 0 };

    // Count lines in wordlist to track total routes tested
    let routesTested = 0;
    try {
      const { readFileSync } = await import('fs');
      const content = readFileSync(wordlist, 'utf-8');
      routesTested = content.split('\n').filter((l) => l.trim()).length;
    } catch {
      // If we can't count, use 0
    }

    const homepageLength = await this.getHomepageLength(baseUrl);

    // Carga reduzível por env: FFUF_THREADS (padrão 50 — alvo externo tem
    // ~300ms de latência: com poucas threads o rate de 100 req/s nunca é
    // atingido) e FFUF_RATE (padrão 100 req/s).
    const threads = this.toolRunner.getConcurrency('FFUF_THREADS', 50);
    const rate = this.toolRunner.getConcurrency('FFUF_RATE', 100);

    const args = [
      '-u',
      `${baseUrl}/FUZZ`,
      '-w',
      wordlist,
      // ffuf NÃO segue redirects por padrão. Nunca habilite `-r`
      // (follow redirects): o fuzzing deve permanecer no host do alvo.
      // Só 2xx/3xx contam como "rota encontrada". 401/403/405/500 NÃO:
      // CDNs/proxies (Vercel, Cloudflare, WAFs) respondem 403 para QUALQUER
      // rota desconhecida — reportar isso geraria falsos positivos em massa.
      '-mc',
      '200,201,204,301,302,307,308',
      '-t',
      String(threads),
      '-rate',
      String(rate),
      '-p',
      '0.15',
      '-timeout',
      '8',
      '-s',
      // JSONL no stdout (não usa -o/arquivo): se o timeout matar o processo,
      // os resultados já emitidos ficam no stdout — arquivo só é escrito ao
      // terminar, então um kill deixaria ZERO resultados.
      '-json',
    ];

    if (homepageLength > 0) {
      args.push('-fs', String(homepageLength));
    }

    const result = await this.toolRunner.run(
      {
        binary: bin,
        args,
        timeoutMs: this.toolRunner.getTimeoutMs(
          'TOOL_TIMEOUT_FFUF',
          TOOL_DEFAULTS.timeoutsMs.ffuf,
        ),
      },
      scanId,
    );

    this.cancellation.throwIfCancelled(scanId);

    this.logger.log(
      `ffuf finalizado: exitCode=${result.exitCode}, timedOut=${result.timedOut}`,
    );

    if (!result.available || !result.stdout.trim()) {
      if (!result.available) return { findings: [], routesTested };
      this.logger.log(`ffuf: nenhuma rota encontrada (wordlist: ${wordlist})`);
      return { findings: [], routesTested };
    }

    const entries: FfufResult['results'] = [];
    for (const line of result.stdout.split('\n')) {
      if (!line.trim()) continue;
      try {
        const parsed = JSON.parse(line) as unknown as FfufEntry;
        if (parsed.input?.FUZZ) entries.push(parsed);
      } catch {
        // linha não-JSON (ex: mensagem de progresso) — ignorar
      }
    }

    if (entries.length === 0) {
      this.logger.log(`ffuf: nenhuma rota encontrada (wordlist: ${wordlist})`);
      return { findings: [], routesTested };
    }

    let targetHost: string;
    try {
      targetHost = new URL(baseUrl).hostname;
    } catch {
      targetHost = '';
    }

    const items: RawEvidenceItem[] = [];

    for (const entry of entries) {
      const fuzz = entry.input?.FUZZ;
      if (!fuzz) continue;

      // ffuf decodifica payloads base64 da wordlist automaticamente — o
      // caminho real é o decodificado (ex: YWRtaW4v -> admin/).
      const path = this.normalizeFuzzPath(fuzz);
      const status = entry.status ?? 0;
      const redirect = entry.redirectlocation;

      // 3xx sem destino real (redirect para a própria home / trailing-slash
      // normalization do CDN) não indica rota existente — ignorar.
      if (
        status >= 300 &&
        status < 400 &&
        (!redirect ||
          redirect === `${baseUrl}/` ||
          redirect === `${baseUrl}${path}/` ||
          redirect === baseUrl)
      ) {
        continue;
      }

      const dangerous =
        /(^|\/)(\.git|\.env|actuator|debug|phpinfo|server-status|server-info|backup|admin|console|telescope|horizon|swagger|api-docs|openapi|_debug)/i.test(
          path,
        );

      items.push({
        title: dangerous
          ? `Endpoint de desenvolvimento/administrativo exposto: ${path}`
          : `Rota encontrada por fuzzing: ${path}`,
        description: `O caminho ${path} respondeu com status ${status}${redirect ? ` e redireciona para ${redirect}` : ''}. Rotas não documentadas podem expor funcionalidades de desenvolvimento, painéis administrativos ou arquivos sensíveis.`,
        severity: dangerous ? 'high' : status === 200 ? 'low' : 'info',
        confidence: 'high',
        endpoint: entry.url || `${baseUrl}${path}`,
        evidence: `Status: ${status}, Content-Length: ${entry.content_length ?? 'n/a'}${redirect ? `, Redirect: ${redirect}` : ''}`,
        cweId: dangerous ? 'CWE-215' : 'CWE-1104',
      });
    }

    // Redirect canônico de host: quando MUITOS caminhos distintos redirecionam
    // para o MESMO path mas em um host diferente (ex: GitHub Pages redireciona
    // qualquer caminho para o domínio canônico), isso é comportamento de alias,
    // não rotas reais — suprimir e reportar um único achado informativo.
    if (targetHost && items.length > 0) {
      let canonicalRedirects = 0;
      for (const item of items) {
        const redirectUrl = item.evidence?.match(/Redirect: (.+)$/)?.[1];
        if (!redirectUrl) continue;
        try {
          const redirectHost = new URL(redirectUrl).hostname;
          const redirectPath = new URL(redirectUrl).pathname;
          if (
            (redirectHost !== targetHost &&
              redirectPath ===
                item.endpoint?.replace(new URL(baseUrl).origin, '')) ||
            redirectPath === `/${(item.endpoint || '').split('/').pop()}`
          ) {
            canonicalRedirects++;
          }
        } catch {
          // URL inválida — ignorar
        }
      }

      const canonicalRatio = canonicalRedirects / items.length;
      if (canonicalRatio > 0.8 && canonicalRedirects >= 5) {
        this.logger.log(
          `ffuf: ${canonicalRedirects}/${items.length} rotas redirecionam para host canônico diferente — resultados de fuzzing não confiáveis`,
        );
        return {
          findings: [
            {
              title: 'Host redireciona qualquer caminho para domínio canônico',
              description: `O host redireciona a maioria dos caminhos testados (${canonicalRedirects}/${items.length}) para um host de destino diferente, preservando o path. Isso indica comportamento de alias/redirect canônico do provedor de hospedagem (ex: GitHub Pages). Resultados de fuzzing não são confiáveis para este alvo.`,
              severity: Severity.INFO,
              confidence: Confidence.HIGH,
              module: ScanModule.API_SCANNER,
              affectedEndpoint: baseUrl,
              evidence: `${canonicalRedirects}/${items.length} rotas redirecionaram para host diferente com path preservado`,
              recommendation:
                'O fuzzing de diretórios não é confiável neste alvo devido ao comportamento de redirect canônico do provedor.',
              cweId: 'CWE-1104',
              source: 'ffuf',
            },
          ],
          routesTested,
        };
      }
    }

    // Redirect em bloco: quando MUITOS caminhos distintos redirecionam para o
    // MESMO destino (ex: /admin/* -> /login.jsp, proteção de pasta de
    // apps demo), é uma regra do servidor, não rotas reais — descartar.
    const redirectTargets = new Map<string, number>();
    for (const item of items) {
      const target = item.evidence?.match(/Redirect: (.+)$/)?.[1];
      if (target) {
        redirectTargets.set(target, (redirectTargets.get(target) ?? 0) + 1);
      }
    }
    const BLANKET_REDIRECT_MIN = 5;
    const filtered = items.filter((item) => {
      const target = item.evidence?.match(/Redirect: (.+)$/)?.[1];
      return (
        !target || (redirectTargets.get(target) ?? 0) < BLANKET_REDIRECT_MIN
      );
    });
    const dropped = items.length - filtered.length;
    if (dropped > 0) {
      this.logger.log(
        `ffuf: ${dropped} rotas descartadas (redirect em bloco para o mesmo destino)`,
      );
    }

    this.logger.log(
      `ffuf: ${filtered.length} rotas (wordlist: ${wordlist}, modo ${this.toolRunner.scanMode})`,
    );
    const findings = await this.reportGenerator.generate(
      'ffuf',
      ScanModule.API_SCANNER,
      baseUrl,
      filtered.slice(0, 30),
      { hasAuthenticatedSurface: hasAuthSurface },
    );
    return { findings, routesTested };
  }

  private async runNikto(
    baseUrl: string,
    hasAuthSurface?: boolean,
    scanId?: string,
  ): Promise<VulnerabilityFinding[]> {
    const bin = this.toolRunner.getBin('NIKTO_BIN', TOOL_DEFAULTS.niktoBin);
    if (!(await this.toolRunner.isAvailable(bin))) return [];

    const isLab = this.toolRunner.scanMode === 'lab';
    const jsonFile = this.toolRunner.tmpPath('nikto', scanId);
    this.toolRunner.trackTempFile(scanId, `${jsonFile}.json`);

    const args = [
      '-h',
      baseUrl,
      '-Format',
      'json',
      '-o',
      jsonFile,
      '-maxtime',
      isLab ? '300' : '120',
    ];

    if (!isLab) {
      args.push('-Tuning', '123');
    }

    const result = await this.toolRunner.run(
      {
        binary: bin,
        args,
        timeoutMs: this.toolRunner.getTimeoutMs(
          'TOOL_TIMEOUT_NIKTO',
          TOOL_DEFAULTS.timeoutsMs.nikto,
        ),
      },
      scanId,
    );

    this.cancellation.throwIfCancelled(scanId);

    this.logger.log(
      `Nikto finalizado: exitCode=${result.exitCode}, timedOut=${result.timedOut}`,
    );

    // Nikto acrescenta ".json" ao nome de arquivo passado em -o com -Format json
    // (nikto.pl grava em ${jsonFile}.json, não em jsonFile) e retorna um ARRAY
    // de hosts, cada um com a chave "vulnerabilities".
    const hosts = (await this.toolRunner.readJsonFile(`${jsonFile}.json`)) as
      NiktoHostResult[] | null;
    await this.toolRunner.removeFile(jsonFile);
    await this.toolRunner.removeFile(`${jsonFile}.json`);

    const niktoVulns = (hosts ?? []).flatMap(
      (host) => host.vulnerabilities ?? [],
    );

    if (niktoVulns.length === 0) {
      if (!result.available) return [];
      this.logger.log('Nikto: nenhum item reportado');
      return [];
    }

    // Ruído de plataforma/CDN: headers e certificados da infraestrutura de
    // hospedagem (Vercel, Cloudflare, AWS, Netlify, Fastly) não são achados do app.
    const PLATFORM_NOISE =
      /x-vercel|vercel|cloudflare|amazonaws|netlify|fastly|wildcard certificate/i;

    const items: RawEvidenceItem[] = niktoVulns
      .filter((vuln) => !PLATFORM_NOISE.test(vuln.msg || ''))
      .map((vuln) => {
        const msg = vuln.msg || 'Item reportado pelo Nikto';
        const severity = this.niktoSeverity(msg);
        const isUncertain = this.isNiktoUncertain(msg);

        return {
          title: `Nikto: ${msg.slice(0, 120)}`,
          description: msg,
          severity,
          confidence: isUncertain ? 'low' : 'medium',
          endpoint: vuln.url || baseUrl,
          evidence: `ID: ${vuln.id || 'n/a'} — ${msg.slice(0, 500)}${isUncertain ? ' (heurística fraca do Nikto — verificação manual sugerida)' : ''}`,
          cweId: severity === 'high' && !isUncertain ? 'CWE-1104' : undefined,
        };
      });

    this.logger.log(`Nikto: ${items.length} itens reportados`);
    return this.reportGenerator.generate(
      'nikto',
      ScanModule.API_SCANNER,
      baseUrl,
      items,
      { hasAuthenticatedSurface: hasAuthSurface },
    );
  }

  private niktoSeverity(msg: string): string {
    const upper = msg.toUpperCase();
    if (
      upper.includes('XSS') ||
      upper.includes('SQL INJECTION') ||
      upper.includes('OUTDATED')
    ) {
      return 'high';
    }
    if (
      upper.includes('DIRECTORY') ||
      upper.includes('BACKUP') ||
      upper.includes('ADMIN') ||
      upper.includes('MISCONFIGURATION')
    ) {
      return 'medium';
    }
    return 'low';
  }

  private isNiktoUncertain(msg: string): boolean {
    const lower = msg.toLowerCase();

    // Nikto's own uncertainty signals
    if (
      lower.includes('this might be interesting') ||
      lower.includes('might be')
    ) {
      return true;
    }

    // Generic tool signatures without content validation
    // (e.g., JAMon detected on a Node/Express app)
    const genericSignatures = [
      'jamon',
      'java application monitor',
      '.bash_history',
      '.htpasswd',
      'login.json',
      'master.json',
      '/ftp/',
      '/public/',
    ];

    for (const sig of genericSignatures) {
      if (lower.includes(sig)) {
        return true;
      }
    }

    return false;
  }

  private async getHomepageLength(baseUrl: string): Promise<number> {
    try {
      const response = await this.httpClient.get(baseUrl, { timeout: 5000 });
      if (response.status !== 200) return 0;
      const body =
        typeof response.data === 'string'
          ? response.data
          : JSON.stringify(response.data ?? '');
      return Buffer.byteLength(body);
    } catch {
      return 0;
    }
  }

  private async detectAuthenticatedSurface(baseUrl: string): Promise<boolean> {
    try {
      const response = await this.httpClient.get(baseUrl, { timeout: 5000 });
      const headers = response.headers as Record<string, string>;
      const body =
        typeof response.data === 'string'
          ? response.data
          : JSON.stringify(response.data ?? '');

      // 1. Cookie de sessão
      const setCookie = String(headers['set-cookie'] || '');
      const hasSessionCookie = /session|sid|token|auth|jwt/i.test(setCookie);

      // 2. Rotas de login/auth na homepage (HTML ou meta tags)
      const hasLoginReferences =
        /\/login|\/auth|\/signin|\/signup|\/register|\/oauth/i.test(body);

      // 3. Formulários de autenticação
      const hasAuthForms =
        /password|login|email.*password|sign.?in/i.test(body) &&
        /<form/i.test(body);

      // 4. Headers de API com estado
      const hasApiState = /x-access-token|authorization|www-authenticate/i.test(
        String(headers['www-authenticate'] || ''),
      );

      // 5. SPAs com rotas de auth no JS (angular/vue react hash routing)
      const hasSpaAuthRoutes =
        /["'](?:\/#\/|#\/|\/)?(?:login|auth|signin|signup|register|account)["']/i.test(
          body,
        );

      // 6. Referências a auth em atributos data, routes, ou config
      const hasAuthConfig =
        /(?:authRoute|loginRoute|requireAuth|isAuthenticated|protectedRoute)/i.test(
          body,
        );

      return (
        hasSessionCookie ||
        hasLoginReferences ||
        hasAuthForms ||
        hasApiState ||
        hasSpaAuthRoutes ||
        hasAuthConfig
      );
    } catch {
      return false;
    }
  }

  private normalizeFuzzPath(fuzz: string): string {
    const fallback = fuzz.startsWith('/') ? fuzz : `/${fuzz}`;
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(fuzz)) return fallback;
    try {
      const decoded = Buffer.from(fuzz, 'base64').toString('utf8');
      const reencoded = Buffer.from(decoded, 'utf8').toString('base64');
      if (
        reencoded === fuzz &&
        decoded.length > 0 &&
        /^[\x20-\x7E]+$/.test(decoded)
      ) {
        return decoded.startsWith('/') ? decoded : `/${decoded}`;
      }
    } catch {
      // não é base64 — manter original
    }
    return fallback;
  }

  private normalizeUrl(url: string): string {
    return url.endsWith('/') ? url.slice(0, -1) : url;
  }
}
