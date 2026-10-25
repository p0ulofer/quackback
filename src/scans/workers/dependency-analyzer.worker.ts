import { Injectable, Logger } from '@nestjs/common';
import axios, { AxiosInstance } from 'axios';
import { Severity, Confidence, ScanModule } from '../../common/enums';
import {
  VulnerabilityFinding,
  DependencyFinding,
} from '../../common/types/findings';
import { EvidenceSanitizerService } from '../../common/security/evidence-sanitizer.service';
import { Soft404Service } from '../../common/security/soft-404.service';
import { ToolRunnerService } from '../../common/tools/tool-runner.service';
import {
  ScanCancellationService,
  ScanCancelledError,
} from '../../common/cancellation/scan-cancellation.service';
import { TOOL_DEFAULTS } from '../../common/tools/tools.config';
import type { PinnedLookup } from '../../common/security/url-safety.service';
import {
  LIBRARY_FINGERPRINTS,
  MANIFEST_PATHS,
  SOURCE_MAP_PATHS,
} from './fingerprints';

interface AnalysisResult {
  vulnerabilities: VulnerabilityFinding[];
  dependencies: DependencyFinding[];
}

interface HttpxResult {
  url?: string;
  status_code?: number;
  title?: string;
  tech?: string[];
  server?: string;
  content_type?: string;
  ip?: string;
}

@Injectable()
export class DependencyAnalyzerWorker {
  private readonly logger = new Logger(DependencyAnalyzerWorker.name);
  private httpClient: AxiosInstance;

  constructor(
    private readonly sanitizer: EvidenceSanitizerService,
    private readonly soft404Service: Soft404Service,
    private readonly toolRunner: ToolRunnerService,
    private readonly cancellation: ScanCancellationService,
  ) {
    this.httpClient = axios.create({
      timeout: 4000,
      validateStatus: () => true,
      maxRedirects: 5,
      headers: { 'User-Agent': 'CyberLens-Security-Scanner/1.0' },
    });
  }

  async analyze(
    targetUrl: string,
    scanId?: string,
    lookup?: PinnedLookup,
  ): Promise<AnalysisResult> {
    // TOOL_HTTPX_ENABLED=false: pula o módulo inteiro de análise de
    // dependências com log claro (mesmo padrão do TOOL_NUCLEI_ENABLED).
    // O scan completa normalmente e /dependencies/scan/:scanId devolve [].
    if (!this.toolRunner.isToolEnabled('TOOL_HTTPX_ENABLED', true)) {
      this.logger.log(
        'Análise de dependências desabilitada via configuração ' +
          '(TOOL_HTTPX_ENABLED=false) — módulo pulado',
      );
      return {
        vulnerabilities: [
          {
            title: 'Análise de dependências desabilitada nesta execução',
            description:
              'O módulo de análise de dependências foi intencionalmente desativado via configuração (TOOL_HTTPX_ENABLED=false). Para ativar, defina TOOL_HTTPX_ENABLED=true.',
            severity: Severity.INFO,
            confidence: Confidence.HIGH,
            module: ScanModule.DEPENDENCY_ANALYZER,
            affectedEndpoint: targetUrl,
            evidence: 'TOOL_HTTPX_ENABLED=false',
            recommendation:
              'Para executar a análise de dependências (manifestos, scripts, source maps e httpx), defina TOOL_HTTPX_ENABLED=true na configuração.',
            cweId: 'CWE-1104',
            source: 'dependency-analyzer-skipped',
          },
        ],
        dependencies: [],
      };
    }

    this.logger.log(`Analyzing dependencies: ${targetUrl}`);
    const vulnerabilities: VulnerabilityFinding[] = [];
    const dependencies: DependencyFinding[] = [];

    const previousLookup = this.httpClient.defaults.lookup;
    if (lookup) this.httpClient.defaults.lookup = lookup as any;

    try {
      const baseUrl = this.normalizeUrl(targetUrl);

      const manifestResults = await this.checkManifestFiles(baseUrl);
      vulnerabilities.push(...manifestResults.vulnerabilities);
      dependencies.push(...manifestResults.dependencies);
      this.cancellation.throwIfCancelled(scanId);

      const headerResults = await this.checkServerHeaders(baseUrl);
      vulnerabilities.push(...headerResults.vulnerabilities);
      dependencies.push(...headerResults.dependencies);
      this.cancellation.throwIfCancelled(scanId);

      const clientResults = await this.checkClientSideScripts(baseUrl);
      vulnerabilities.push(...clientResults.vulnerabilities);
      dependencies.push(...clientResults.dependencies);
      this.cancellation.throwIfCancelled(scanId);

      const sourceMapResults = await this.checkSourceMaps(baseUrl);
      vulnerabilities.push(...sourceMapResults);
      this.cancellation.throwIfCancelled(scanId);

      const httpxResults = await this.runHttpx(baseUrl, scanId);
      vulnerabilities.push(...httpxResults.vulnerabilities);
      dependencies.push(...httpxResults.dependencies);
      this.cancellation.throwIfCancelled(scanId);
    } catch (error) {
      if (error instanceof ScanCancelledError) throw error;
      this.logger.error(
        `Dependency analysis error: ${(error as Error).message}`,
      );
    } finally {
      if (lookup) this.httpClient.defaults.lookup = previousLookup;
    }

    return { vulnerabilities, dependencies };
  }

  private async checkManifestFiles(baseUrl: string) {
    const vulnerabilities: VulnerabilityFinding[] = [];
    const dependencies: DependencyFinding[] = [];

    for (const manifest of MANIFEST_PATHS) {
      try {
        const response = await this.httpClient.get(
          `${baseUrl}${manifest.path}`,
        );

        if (response.status !== 200) continue;

        const extractedDeps = this.extractDependencies(
          response.data,
          manifest.type,
        );
        
        // Check if this is a real manifest response (not soft-404 and has valid content)
        const isRealManifest = await this.soft404Service.isRealManifestResponse(
          baseUrl,
          response,
          manifest.type,
          extractedDeps,
        );
        
        if (!isRealManifest) continue;
        
        dependencies.push(...extractedDeps);

        const isSecretFile =
          manifest.type === 'env' || manifest.type === 'config';

        vulnerabilities.push({
          title: `Arquivo de manifesto exposto publicamente: ${manifest.path}`,
          description: `O arquivo ${manifest.path} está acessível publicamente, expondo a lista de dependências do projeto${isSecretFile ? ' e possivelmente segredos' : ''}.`,
          severity: isSecretFile ? Severity.HIGH : Severity.MEDIUM,
          confidence: Confidence.HIGH,
          module: ScanModule.DEPENDENCY_ANALYZER,
          affectedEndpoint: `${baseUrl}${manifest.path}`,
          evidence: this.sanitizer.sanitize(
            `Manifesto ${manifest.type} encontrado com ${extractedDeps.length} dependências`,
          ),
          recommendation: isSecretFile
            ? 'Remova ou restrinja o acesso a arquivos de configuração em produção.'
            : 'Remova ou restrinja o acesso a arquivos de manifesto em produção.',
          cweId: 'CWE-200',
          source: 'manifests',
        });
      } catch {
        // Skip
      }
    }

    return { vulnerabilities, dependencies };
  }

  private extractDependencies(
    data: unknown,
    type: string,
  ): DependencyFinding[] {
    const deps: DependencyFinding[] = [];
    const record = (data ?? {}) as Record<string, unknown>;

    try {
      if (type === 'npm' && record.dependencies) {
        for (const [name, version] of Object.entries(
          record.dependencies as Record<string, unknown>,
        )) {
          deps.push({
            name,
            detectedVersion: this.cleanVersion(String(version)),
            confidence: Confidence.HIGH,
            detectionMethod: 'package.json exposto',
          });
        }
      }

      if (type === 'npm-lock' && record.packages) {
        for (const [path, info] of Object.entries(
          record.packages as Record<string, unknown>,
        )) {
          const pkgInfo = info as Record<string, unknown> | undefined;
          if (path === '' || !pkgInfo?.version) continue;
          const name = path.split('node_modules/').pop() || path;
          deps.push({
            name,
            detectedVersion:
              typeof pkgInfo.version === 'string' ? pkgInfo.version : '',
            confidence: Confidence.HIGH,
            detectionMethod: 'package-lock.json exposto',
          });
        }
      } else if (type === 'npm-lock' && record.dependencies) {
        for (const [name, info] of Object.entries(
          record.dependencies as Record<string, unknown>,
        )) {
          const depInfo = info as Record<string, unknown> | undefined;
          deps.push({
            name,
            detectedVersion:
              typeof depInfo?.version === 'string' ? depInfo.version : '',
            confidence: Confidence.HIGH,
            detectionMethod: 'package-lock.json exposto',
          });
        }
      }

      if (type === 'composer' && record.require) {
        for (const [name, version] of Object.entries(
          record.require as Record<string, unknown>,
        )) {
          deps.push({
            name,
            detectedVersion: this.cleanVersion(String(version)),
            confidence: Confidence.HIGH,
            detectionMethod: 'composer.json exposto',
          });
        }
      }

      if (type === 'composer-lock' && record.packages) {
        for (const pkg of record.packages as Record<string, unknown>[]) {
          deps.push({
            name: typeof pkg?.name === 'string' ? pkg.name : '',
            detectedVersion:
              typeof pkg?.version === 'string' ? pkg.version : '',
            confidence: Confidence.HIGH,
            detectionMethod: 'composer.lock exposto',
          });
        }
      }

      if (type === 'yarn' && typeof data === 'string') {
        for (const match of data.matchAll(
          /^([^\s@]+)(?:@[^@\s]+)?@([^\s:]+):/gm,
        )) {
          deps.push({
            name: match[1],
            detectedVersion: match[2],
            confidence: Confidence.HIGH,
            detectionMethod: 'yarn.lock exposto',
          });
        }
      }

      if (type === 'python' && typeof data === 'string') {
        for (const line of data.split('\n')) {
          const match = line.match(
            /^([A-Za-z0-9_.-]+)\s*(?:==|>=|<=|~=)\s*([\d.]+)/,
          );
          if (match) {
            deps.push({
              name: match[1],
              detectedVersion: match[2],
              confidence: Confidence.HIGH,
              detectionMethod: 'requirements.txt exposto',
            });
          }
        }
      }

      if (type === 'go' && typeof data === 'string') {
        for (const line of data.split('\n')) {
          const match = line.match(/^([^\s]+)\s+v?([\d.]+)/);
          if (match) {
            deps.push({
              name: match[1],
              detectedVersion: match[2],
              confidence: Confidence.HIGH,
              detectionMethod: 'go.sum exposto',
            });
          }
        }
      }

      if (type === 'ruby' && typeof data === 'string') {
        for (const match of data.matchAll(
          /^ {4}([A-Za-z0-9_.-]+) \(([\d.]+)/gm,
        )) {
          deps.push({
            name: match[1],
            detectedVersion: match[2],
            confidence: Confidence.HIGH,
            detectionMethod: 'Gemfile.lock exposto',
          });
        }
      }
    } catch {
      this.logger.warn(`Failed to parse ${type} manifest`);
    }

    return deps;
  }

  private cleanVersion(version: string): string {
    return version.replace(/^[\^~>=< ]+/, '');
  }

  private async checkServerHeaders(baseUrl: string): Promise<{
    vulnerabilities: VulnerabilityFinding[];
    dependencies: DependencyFinding[];
  }> {
    const vulns: VulnerabilityFinding[] = [];
    const deps: DependencyFinding[] = [];

    try {
      const response = await this.httpClient.get(baseUrl);
      const headers = response.headers as Record<string, string>;

      const poweredBy = headers['x-powered-by'];
      if (poweredBy) {
        const versionMatch = poweredBy.match(/[\d.]+/);
        const techName = poweredBy.split('/')[0].trim().toLowerCase();

        vulns.push({
          title: `Header X-Powered-By expõe tecnologia: ${poweredBy}`,
          description: `O header X-Powered-By revela ${poweredBy}, permitindo ataques direcionados.`,
          severity: Severity.LOW,
          confidence: Confidence.HIGH,
          module: ScanModule.DEPENDENCY_ANALYZER,
          affectedEndpoint: baseUrl,
          evidence: `X-Powered-By: ${poweredBy}`,
          recommendation: 'Remova o header X-Powered-By.',
          cweId: 'CWE-200',
          source: 'server-headers',
        });

        if (versionMatch && techName) {
          deps.push({
            name: techName,
            detectedVersion: versionMatch[0],
            confidence: Confidence.HIGH,
            detectionMethod: 'Header X-Powered-By',
          });
        }
      }

      const server = headers['server'];
      if (server) {
        vulns.push({
          title: `Header Server expõe informação: ${server}`,
          description: `O header Server revela "${server}".`,
          severity: Severity.INFO,
          confidence: Confidence.HIGH,
          module: ScanModule.DEPENDENCY_ANALYZER,
          affectedEndpoint: baseUrl,
          evidence: `Server: ${server}`,
          recommendation: 'Considere ocultar o header Server.',
          cweId: 'CWE-200',
          source: 'server-headers',
        });

        const serverMatch = server.match(/^([^\s/]+)\/([\d.]+)/);
        if (serverMatch) {
          deps.push({
            name: serverMatch[1].toLowerCase(),
            detectedVersion: serverMatch[2],
            confidence: Confidence.HIGH,
            detectionMethod: 'Header Server',
          });
        }
      }
    } catch (error) {
      this.logger.warn(`Header check failed: ${(error as Error).message}`);
      vulns.push({
        title: 'Verificação de headers do servidor (dependências) não pôde ser concluída',
        description: `A checagem de headers para detecção de tecnologias falhou: ${(error as Error).message}. Resultado não confiável para este item.`,
        severity: Severity.INFO,
        confidence: Confidence.HIGH,
        module: ScanModule.DEPENDENCY_ANALYZER,
        affectedEndpoint: baseUrl,
        evidence: `Erro: ${(error as Error).message}`,
        recommendation:
          'A verificação pode ter falhado por timeout ou bloqueio de rede. Tente novamente ou verifique manualmente.',
        cweId: 'CWE-200',
        source: 'scan-incomplete',
      });
    }

    return { vulnerabilities: vulns, dependencies: deps };
  }

  private async checkClientSideScripts(baseUrl: string): Promise<{
    vulnerabilities: VulnerabilityFinding[];
    dependencies: DependencyFinding[];
  }> {
    const vulns: VulnerabilityFinding[] = [];
    const deps: DependencyFinding[] = [];
    const seen = new Set<string>();

    try {
      const response = await this.httpClient.get(baseUrl);
      const html = typeof response.data === 'string' ? response.data : '';

      const scripts: string[] = [];
      for (const match of html.matchAll(/<script[^>]*src=["']([^"']+)["']/gi)) {
        scripts.push(match[1]);
      }

      const targets = [...scripts];
      if (targets.length === 0) {
        targets.push('/bundle.js', '/main.js', '/app.js', '/index.js');
      }

      const bundlePromises = targets.slice(0, 8).map(async (script) => {
        const url = /^https?:\/\//.test(script)
          ? script
          : `${baseUrl}${script}`;
        try {
          const res = await this.httpClient.get(url);
          if (res.status !== 200) return '';
          return typeof res.data === 'string'
            ? res.data
            : JSON.stringify(res.data);
        } catch {
          return '';
        }
      });

      const bundleContents = await Promise.all(bundlePromises);

      for (const content of bundleContents) {
        for (const fp of LIBRARY_FINGERPRINTS) {
          for (const pattern of fp.patterns) {
            const match = content.match(pattern.regex);
            if (!match) continue;

            const key = `${fp.name}|${match[pattern.versionGroup ?? 0] || 'unknown'}`;
            if (seen.has(key)) break;
            seen.add(key);

            const detectedVersion = match[pattern.versionGroup ?? 0];

            deps.push({
              name: fp.name,
              detectedVersion: detectedVersion || 'desconhecida',
              confidence: pattern.confidence,
              detectionMethod: detectedVersion
                ? 'Fingerprint de bundle JS (versão explícita)'
                : 'Fingerprint de bundle JS (presença detectada)',
            });

            if (!detectedVersion) {
              vulns.push({
                title: `Biblioteca detectada sem versão identificada: ${fp.name}`,
                description: `A biblioteca ${fp.name} foi detectada no client-side, mas a versão não pôde ser determinada (bundle minificado/ofuscado).`,
                severity: Severity.INFO,
                confidence: pattern.confidence,
                module: ScanModule.DEPENDENCY_ANALYZER,
                affectedEndpoint: baseUrl,
                evidence: `Fingerprint: ${fp.name} (versão não identificável)`,
                recommendation:
                  'Identifique manualmente a versão da biblioteca para avaliação de risco.',
                cweId: 'CWE-1104',
                source: 'client-scripts',
              });
            }
            break;
          }
        }
      }
    } catch (error) {
      this.logger.warn(
        `Client-side fingerprint check failed: ${(error as Error).message}`,
      );
      vulns.push({
        title: 'Verificação de scripts client-side não pôde ser concluída',
        description: `A checagem de bundles JS para fingerprinting de bibliotecas falhou: ${(error as Error).message}. Resultado não confiável para este item.`,
        severity: Severity.INFO,
        confidence: Confidence.HIGH,
        module: ScanModule.DEPENDENCY_ANALYZER,
        affectedEndpoint: baseUrl,
        evidence: `Erro: ${(error as Error).message}`,
        recommendation:
          'A verificação pode ter falhado por timeout ou bloqueio de rede. Tente novamente ou verifique manualmente.',
        cweId: 'CWE-1104',
        source: 'scan-incomplete',
      });
    }

    return { vulnerabilities: vulns, dependencies: deps };
  }

  private async checkSourceMaps(
    baseUrl: string,
  ): Promise<VulnerabilityFinding[]> {
    const vulns: VulnerabilityFinding[] = [];

    for (const mapPath of SOURCE_MAP_PATHS) {
      try {
        const response = await this.httpClient.get(`${baseUrl}${mapPath}`);

        if (response.status === 200) {
          // Check for soft-404 - SPAs may return 200 with the same content
          if (await this.soft404Service.isSoft404(baseUrl, response)) continue;
          
          vulns.push({
            title: `Source map exposta: ${mapPath}`,
            description: `O arquivo source map ${mapPath} está acessível publicamente, expondo o código fonte.`,
            severity: Severity.MEDIUM,
            confidence: Confidence.HIGH,
            module: ScanModule.DEPENDENCY_ANALYZER,
            affectedEndpoint: `${baseUrl}${mapPath}`,
            evidence: this.sanitizer.sanitize(
              `Source map encontrada em ${mapPath}, Content-Type: ${String(response.headers['content-type'] || 'unknown')}`,
            ),
            recommendation: 'Remova source maps de produção.',
            cweId: 'CWE-200',
            source: 'source-maps',
          });
          break;
        }
      } catch {
        // Skip
      }
    }

    return vulns;
  }

  private async runHttpx(
    baseUrl: string,
    scanId?: string,
  ): Promise<{
    vulnerabilities: VulnerabilityFinding[];
    dependencies: DependencyFinding[];
  }> {
    const vulns: VulnerabilityFinding[] = [];
    const deps: DependencyFinding[] = [];

    const bin = this.toolRunner.getBin('HTTPX_BIN', TOOL_DEFAULTS.httpxBin);
    if (!(await this.toolRunner.isAvailable(bin)))
      return { vulnerabilities: vulns, dependencies: deps };

    // Threads configuráveis (HTTPX_THREADS, padrão 10) para caber no
    // orçamento de CPU/memória do Render free.
    const threads = this.toolRunner.getConcurrency('HTTPX_THREADS', 10);

    // Limites do processo Go: GOMEMLIMIT/GOGC seguram o pico (o wappalyzer
    // do -json soma ~160MB; sem limite o httpx chega a ~290MB).
    const env = {
      GOMEMLIMIT: this.toolRunner.getString(
        'TOOL_HTTPX_GOMEMLIMIT',
        TOOL_DEFAULTS.httpxGomeMlimit,
      ),
      GOGC: this.toolRunner.getString(
        'TOOL_HTTPX_GOGC',
        TOOL_DEFAULTS.httpxGogc,
      ),
    };

    const responseBytes = String(TOOL_DEFAULTS.httpxResponseBytes);

    const result = await this.toolRunner.run(
      {
        binary: bin,
        args: [
          '-u',
          baseUrl,
          '-json',
          '-silent',
          '-no-color',
          // Sem update check (evita tráfego extra em rede limitada).
          '-duc',
          '-timeout',
          '10',
          '-threads',
          String(threads),
          // Segue redirects SOMENTE no mesmo host (flag confirmada em
          // `httpx -h`: -fhr, -follow-host-redirects). `-fr` (follow-redirects)
          // seguiria para outros hosts e não deve ser usado.
          '-fhr',
          // Redirecionamentos limitados (default do httpx: 10).
          '-maxr',
          '3',
          // Corpo lido/salvo limitado (default do httpx: 50MB).
          '-rstr',
          responseBytes,
          '-rsts',
          responseBytes,
        ],
        timeoutMs: this.toolRunner.getTimeoutMs(
          'TOOL_TIMEOUT_HTTPX',
          TOOL_DEFAULTS.timeoutsMs.httpx,
        ),
        env,
      },
      scanId,
    );

    this.cancellation.throwIfCancelled(scanId);

    this.logger.log(
      `httpx finalizado: exitCode=${result.exitCode}, timedOut=${result.timedOut}`,
    );

    if (!result.available || !result.stdout) {
      const timedOut = result.timedOut;
      const reason = timedOut
        ? 'etapa ignorada por timeout'
        : !result.available
          ? 'binário indisponível'
          : 'sem saída';
      this.logger.warn(
        `httpx: ${reason} — available=${result.available}, exitCode=${result.exitCode}, timedOut=${result.timedOut}, duração=${result.durationMs}ms`,
      );
      vulns.push({
        title: timedOut
          ? 'Análise httpx ignorada por timeout'
          : 'Verificação httpx não pôde ser concluída',
        description: timedOut
          ? `A etapa de análise de dependências (httpx) foi ignorada por timeout após ${result.durationMs}ms (TOOL_TIMEOUT_HTTPX). O scan segue normalmente sem este enriquecimento; aumente TOOL_TIMEOUT_HTTPX se a etapa for necessária.`
          : `O httpx não gerou resultado confiável (${reason}). Possíveis causas: erro de execução ou resposta vazia.`,
        severity: Severity.INFO,
        confidence: Confidence.HIGH,
        module: ScanModule.DEPENDENCY_ANALYZER,
        affectedEndpoint: baseUrl,
        evidence: `exitCode=${result.exitCode}, timedOut=${result.timedOut}`,
        recommendation: timedOut
          ? 'Aumente TOOL_TIMEOUT_HTTPX (segundos) ou verifique manualmente as tecnologias do alvo.'
          : 'A verificação pode ter falhado por erro de execução ou bloqueio de rede. Tente novamente ou verifique manualmente.',
        cweId: 'CWE-200',
        source: 'scan-incomplete',
      });
      return { vulnerabilities: vulns, dependencies: deps };
    }

    const seen = new Set<string>();

    for (const line of result.stdout.split('\n')) {
      if (!line.trim()) continue;

      let parsed: HttpxResult;
      try {
        parsed = JSON.parse(line) as HttpxResult;
      } catch {
        continue;
      }

      for (const tech of parsed.tech ?? []) {
        const name = String(tech).toLowerCase().slice(0, 255);
        if (seen.has(name)) continue;
        seen.add(name);
        deps.push({
          name,
          detectedVersion: '',
          confidence: Confidence.LOW,
          detectionMethod: 'httpx tech fingerprint',
        });
      }

      const serverMatch = parsed.server?.match(/^([^\s/]+)/);
      if (serverMatch) {
        const name = serverMatch[1].toLowerCase();
        if (!seen.has(name)) {
          seen.add(name);
          deps.push({
            name,
            detectedVersion: '',
            confidence: Confidence.LOW,
            detectionMethod: 'httpx server fingerprint',
          });
        }
      }
    }

    if (deps.length > 0) {
      this.logger.log(`httpx: ${deps.length} tecnologias identificadas`);
    }

    return { vulnerabilities: vulns, dependencies: deps };
  }

  private normalizeUrl(url: string): string {
    return url.endsWith('/') ? url.slice(0, -1) : url;
  }
}
