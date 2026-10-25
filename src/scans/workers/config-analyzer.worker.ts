import { Injectable, Logger } from '@nestjs/common';
import axios, { AxiosInstance } from 'axios';
import * as tls from 'tls';
import * as net from 'net';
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

interface TestsslResult {
  scanResult?: {
    severity?: string;
    id?: string;
    finding?: string;
    ip?: string;
    port?: string;
    cve?: string | string[];
    cwe?: string | string[];
    vuln?: boolean;
  }[];
}

const COMMON_PORTS = [
  22, 80, 443, 3000, 3001, 3306, 5432, 6379, 8080, 8443, 9200, 27017,
];

const SENSITIVE_PATHS = [
  '/.env',
  '/.env.local',
  '/.env.production',
  '/.env.development',
  '/.env.bak',
  '/config.json',
  '/config.js',
  '/config.yaml',
  '/config.yml',
  '/env.json',
  '/wp-config.php',
  '/database.yml',
  '/secrets.json',
  '/credentials.json',
];

const LOG_PATHS = [
  '/logs',
  '/log',
  '/debug/logs',
  '/application.log',
  '/error.log',
  '/server.log',
];

const KNOWN_EOL_SERVERS: Record<string, string[]> = {
  nginx: ['1.16', '1.14', '1.12', '1.10', '1.8'],
  apache: ['2.4.6', '2.4.7', '2.2'],
  tomcat: ['7.0', '8.0', '8.5'],
  php: ['5.6', '7.0', '7.1', '7.2', '7.3', '7.4'],
  'microsoft-iis': ['7.5', '8.0'],
};

@Injectable()
export class ConfigAnalyzerWorker {
  private readonly logger = new Logger(ConfigAnalyzerWorker.name);
  private httpClient: AxiosInstance;

  constructor(
    private readonly sanitizer: EvidenceSanitizerService,
    private readonly soft404Service: Soft404Service,
    private readonly toolRunner: ToolRunnerService,
    private readonly reportGenerator: ReportGeneratorService,
    private readonly cancellation: ScanCancellationService,
  ) {
    this.httpClient = axios.create({
      timeout: 3000,
      validateStatus: () => true,
      maxRedirects: 5,
      headers: { 'User-Agent': 'CyberLens-Security-Scanner/1.0' },
    });
  }

  async analyze(
    targetUrl: string,
    scanId?: string,
    lookup?: PinnedLookup,
  ): Promise<{ vulnerabilities: VulnerabilityFinding[] }> {
    this.logger.log(`Analyzing configuration: ${targetUrl}`);
    const vulnerabilities: VulnerabilityFinding[] = [];

    const previousLookup = this.httpClient.defaults.lookup;
    if (lookup) this.httpClient.defaults.lookup = lookup as any;

    try {
      const baseUrl = this.normalizeUrl(targetUrl);

      const hasAuthSurface = await this.detectAuthenticatedSurface(baseUrl);
      this.cancellation.throwIfCancelled(scanId);

      const corsResults = await this.checkCorsConfig(baseUrl, hasAuthSurface);
      vulnerabilities.push(...corsResults);
      this.cancellation.throwIfCancelled(scanId);

      const envResults = await this.checkEnvFiles(baseUrl);
      vulnerabilities.push(...envResults);
      this.cancellation.throwIfCancelled(scanId);

      const tlsResults = await this.checkTlsConfig(targetUrl, lookup);
      vulnerabilities.push(...tlsResults);
      this.cancellation.throwIfCancelled(scanId);

      const testsslResults = await this.runTestssl(targetUrl, scanId);
      vulnerabilities.push(...testsslResults);
      this.cancellation.throwIfCancelled(scanId);

      const credResults = await this.checkExposedCredentials(baseUrl);
      vulnerabilities.push(...credResults);
      this.cancellation.throwIfCancelled(scanId);

      const headerResults = await this.checkSecurityHeaders(baseUrl);
      vulnerabilities.push(...headerResults);
      this.cancellation.throwIfCancelled(scanId);

      const bannerResults = await this.checkServerBanners(baseUrl);
      vulnerabilities.push(...bannerResults);
      this.cancellation.throwIfCancelled(scanId);

      const logResults = await this.checkLogEndpoints(baseUrl);
      vulnerabilities.push(...logResults);
      this.cancellation.throwIfCancelled(scanId);

      const portResults = await this.checkExposedPorts(targetUrl, lookup);
      vulnerabilities.push(...portResults);
      this.cancellation.throwIfCancelled(scanId);
    } catch (error) {
      if (error instanceof ScanCancelledError) throw error;
      this.logger.error(`Config analysis error: ${(error as Error).message}`);
    } finally {
      if (lookup) this.httpClient.defaults.lookup = previousLookup;
    }

    return { vulnerabilities };
  }

  private async checkCorsConfig(
    baseUrl: string,
    hasAuthSurface?: boolean,
  ): Promise<VulnerabilityFinding[]> {
    const vulns: VulnerabilityFinding[] = [];

    const maliciousOrigins = [
      'https://evil.com',
      'https://attacker.com',
      'null',
    ];

    let failedOrigins = 0;
    let acceptedOrigin = false;

    for (const origin of maliciousOrigins) {
      try {
        const response = await this.httpClient.get(baseUrl, {
          headers: { Origin: origin },
        });

        const acao = String(
          response.headers['access-control-allow-origin'] || '',
        );
        if (acao === origin || acao === '*') {
          acceptedOrigin = true;

          // Se o alvo não tem superfície autenticada, CORS permissivo é menos grave
          const baseSeverity = origin === '*' ? Severity.HIGH : Severity.MEDIUM;
          const severity = hasAuthSurface
            ? baseSeverity
            : baseSeverity === Severity.HIGH
              ? Severity.MEDIUM
              : Severity.LOW;

          vulns.push({
            title: `CORS mal configurado - origem arbitrária aceita`,
            description: hasAuthSurface
              ? 'O servidor aceita qualquer origem no CORS. Isso permite que sites maliciosos façam requisições autenticadas em nome do usuário.'
              : 'O servidor aceita qualquer origem no CORS. Embora o alvo não tenha sinais de autenticação explícita, CORS permissivo pode ser explorado se a aplicação evoluir para incluir funcionalidades autenticadas.',
            severity,
            confidence: Confidence.HIGH,
            module: ScanModule.CONFIG_ANALYZER,
            affectedEndpoint: baseUrl,
            evidence: `Origin: ${origin}, ACAO: ${acao}${hasAuthSurface ? ' (superfície autenticada detectada)' : ''}`,
            recommendation:
              'Configure CORS para aceitar apenas origens específicas e conhecidas.',
            cweId: 'CWE-942',
            source: 'cors',
          });
          break;
        }
      } catch {
        failedOrigins++;
      }
    }

    if (!acceptedOrigin && failedOrigins === maliciousOrigins.length) {
      this.logger.warn(
        `CORS check: todas as ${failedOrigins} origens testadas falharam — verificação inconclusiva`,
      );
    }

    return vulns;
  }

  private async checkEnvFiles(
    baseUrl: string,
  ): Promise<VulnerabilityFinding[]> {
    const vulns: VulnerabilityFinding[] = [];

    for (const path of SENSITIVE_PATHS) {
      try {
        const response = await this.httpClient.get(`${baseUrl}${path}`);

        if (response.status === 200) {
          // Check for soft-404 - SPAs may return 200 with the same content
          if (await this.soft404Service.isSoft404(baseUrl, response)) continue;
          
          const body =
            typeof response.data === 'string'
              ? response.data
              : JSON.stringify(response.data);

          const hasSecrets =
            body.includes('API_KEY') ||
            body.includes('SECRET') ||
            body.includes('PASSWORD') ||
            body.includes('DATABASE_URL') ||
            body.includes('AWS_') ||
            body.includes('TOKEN');

          vulns.push({
            title: `Arquivo sensível exposto: ${path}`,
            description: `O arquivo ${path} está acessível publicamente${hasSecrets ? ' e contém possíveis credenciais' : ''}.`,
            severity: hasSecrets ? Severity.CRITICAL : Severity.HIGH,
            confidence: Confidence.HIGH,
            module: ScanModule.CONFIG_ANALYZER,
            affectedEndpoint: `${baseUrl}${path}`,
            evidence: this.sanitizer.sanitize(
              `Arquivo acessível em ${path}${hasSecrets ? ' contendo possíveis segredos' : ''}`,
            ),
            recommendation:
              'Remova ou restrinja o acesso a arquivos de configuração em produção.',
            cweId: 'CWE-200',
            source: 'env-files',
          });
        }
      } catch {
        // Skip
      }
    }

    return vulns;
  }

  private async checkTlsConfig(
    targetUrl: string,
    lookup?: PinnedLookup,
  ): Promise<VulnerabilityFinding[]> {
    const vulns: VulnerabilityFinding[] = [];

    try {
      const parsedUrl = new URL(targetUrl);

      if (parsedUrl.protocol !== 'https:') {
        vulns.push({
          title: 'Site não utiliza HTTPS',
          description:
            'O site não possui certificado SSL/TLS ou não redireciona para HTTPS.',
          severity: Severity.HIGH,
          confidence: Confidence.HIGH,
          module: ScanModule.CONFIG_ANALYZER,
          affectedEndpoint: targetUrl,
          evidence: `Protocol: ${parsedUrl.protocol}`,
          recommendation:
            'Configure HTTPS com certificado válido e redirecione todo tráfego HTTP.',
          cweId: 'CWE-319',
          source: 'tls',
        });
        return vulns;
      }

      const port = parseInt(parsedUrl.port || '443');

      await new Promise<void>((resolve, reject) => {
        const socket = tls.connect(
          {
            host: parsedUrl.hostname,
            port,
            servername: parsedUrl.hostname,
            rejectUnauthorized: false,
            ...(lookup ? { lookup: lookup as any } : {}),
          },
          () => {
            const cert = socket.getPeerCertificate();
            const protocol = socket.getProtocol();
            const cipher = socket.getCipher();

            if (!cert.valid_from || !cert.valid_to) {
              vulns.push({
                title: 'Certificado TLS com datas inválidas',
                description: 'O certificado não possui datas de validade.',
                severity: Severity.HIGH,
                confidence: Confidence.HIGH,
                module: ScanModule.CONFIG_ANALYZER,
                affectedEndpoint: targetUrl,
                evidence: `Certificate subject: ${String(cert.subject?.CN ?? '')}`,
                recommendation: 'Renove o certificado TLS.',
                cweId: 'CWE-295',
                source: 'tls',
              });
            }

            const expiryDate = new Date(cert.valid_to);
            if (expiryDate < new Date()) {
              vulns.push({
                title: 'Certificado TLS expirado',
                description: `O certificado expirou em ${cert.valid_to}.`,
                severity: Severity.CRITICAL,
                confidence: Confidence.HIGH,
                module: ScanModule.CONFIG_ANALYZER,
                affectedEndpoint: targetUrl,
                evidence: `Expirou em: ${cert.valid_to}`,
                recommendation: 'Renove o certificado TLS.',
                cweId: 'CWE-295',
                source: 'tls',
              });
            }

            if (cert.subject?.CN === cert.issuer?.CN) {
              vulns.push({
                title: 'Certificado TLS self-signed',
                description: 'O certificado é auto-assinado e não é confiável.',
                severity: Severity.HIGH,
                confidence: Confidence.HIGH,
                module: ScanModule.CONFIG_ANALYZER,
                affectedEndpoint: targetUrl,
                evidence: `Subject: ${String(cert.subject?.CN ?? '')}, Issuer: ${String(cert.issuer?.CN ?? '')}`,
                recommendation: 'Use um certificado de uma CA reconhecida.',
                cweId: 'CWE-295',
                source: 'tls',
              });
            }

            if (protocol === 'TLSv1' || protocol === 'TLSv1.1') {
              vulns.push({
                title: `Protocolo TLS desatualizado: ${protocol}`,
                description: `${protocol} é considerado inseguro.`,
                severity: Severity.HIGH,
                confidence: Confidence.HIGH,
                module: ScanModule.CONFIG_ANALYZER,
                affectedEndpoint: targetUrl,
                evidence: `Protocol: ${protocol}`,
                recommendation: 'Atualize para TLS 1.2 ou superior.',
                cweId: 'CWE-326',
                source: 'tls',
              });
            }

            if (cipher) {
              const weakCiphers = ['RC4', 'DES', '3DES', 'MD5', 'NULL'];
              const isWeak = weakCiphers.some((w) =>
                cipher.name?.toUpperCase().includes(w),
              );
              if (isWeak) {
                vulns.push({
                  title: `Cipher suite fraca: ${cipher.name}`,
                  description: `A cipher ${cipher.name} é considerada fraca.`,
                  severity: Severity.HIGH,
                  confidence: Confidence.HIGH,
                  module: ScanModule.CONFIG_ANALYZER,
                  affectedEndpoint: targetUrl,
                  evidence: `Cipher: ${cipher.name}`,
                  recommendation: 'Configure cipher suites modernas e seguras.',
                  cweId: 'CWE-326',
                  source: 'tls',
                });
              }
            }

            socket.end();
            resolve();
          },
        );

        socket.on('error', (err: Error) => {
          reject(err);
        });

        setTimeout(() => {
          socket.destroy();
          reject(new Error('TLS connection timeout'));
        }, 5000);
      });
    } catch (error) {
      this.logger.warn(`TLS check failed: ${(error as Error).message}`);
      vulns.push({
        title: 'Verificação de certificado TLS não pôde ser concluída',
        description: `A verificação de certificado TLS via socket falhou: ${(error as Error).message}. Resultado não confiável para este item.`,
        severity: Severity.INFO,
        confidence: Confidence.HIGH,
        module: ScanModule.CONFIG_ANALYZER,
        affectedEndpoint: targetUrl,
        evidence: `Erro: ${(error as Error).message}`,
        recommendation:
          'A verificação pode ter falhado por timeout ou bloqueio de rede. Tente novamente ou verifique manualmente.',
        cweId: 'CWE-295',
        source: 'scan-incomplete',
      });
    }

    return vulns;
  }

  private async checkExposedCredentials(
    baseUrl: string,
  ): Promise<VulnerabilityFinding[]> {
    const vulns: VulnerabilityFinding[] = [];

    for (const file of SENSITIVE_PATHS) {
      try {
        const response = await this.httpClient.get(`${baseUrl}${file}`);

        if (response.status === 200) {
          // Check for soft-404 - SPAs may return 200 with the same content
          if (await this.soft404Service.isSoft404(baseUrl, response)) continue;
          
          const body =
            typeof response.data === 'string'
              ? response.data
              : JSON.stringify(response.data);

          const hasApiKeys =
            /AIza[0-9A-Za-z_-]{35}/.test(body) ||
            /sk-[0-9A-Za-z]{20,}/.test(body) ||
            /AKIA[0-9A-Z]{16}/.test(body);

          const hasPasswords =
            /password['":\s]*['"][^'"]+['"]/i.test(body) ||
            /passwd['":\s]*['"][^'"]+['"]/i.test(body);

          if (hasApiKeys || hasPasswords) {
            vulns.push({
              title: `Credenciais expostas em ${file}`,
              description: `O arquivo ${file} contém chaves de API ou senhas.`,
              severity: Severity.CRITICAL,
              confidence: Confidence.HIGH,
              module: ScanModule.CONFIG_ANALYZER,
              affectedEndpoint: `${baseUrl}${file}`,
              evidence: this.sanitizer.sanitize(
                'Credenciais detectadas no conteúdo do arquivo',
              ),
              recommendation:
                'Remova o arquivo imediatamente e rotacione todas as credenciais.',
              cweId: 'CWE-798',
              source: 'credentials',
            });
          }
        }
      } catch {
        // Skip
      }
    }

    return vulns;
  }

  private async checkSecurityHeaders(
    baseUrl: string,
  ): Promise<VulnerabilityFinding[]> {
    const vulns: VulnerabilityFinding[] = [];

    try {
      const response = await this.httpClient.get(baseUrl);
      const headers = response.headers;

      const requiredHeaders = [
        {
          name: 'strict-transport-security',
          title: 'Header HSTS ausente',
          severity: Severity.MEDIUM,
        },
        {
          name: 'x-content-type-options',
          title: 'Header X-Content-Type-Options ausente',
          severity: Severity.LOW,
        },
        {
          name: 'x-frame-options',
          title: 'Header X-Frame-Options ausente',
          severity: Severity.LOW,
        },
        {
          name: 'content-security-policy',
          title: 'Header CSP ausente',
          severity: Severity.MEDIUM,
        },
        {
          name: 'x-xss-protection',
          title: 'Header X-XSS-Protection ausente',
          severity: Severity.LOW,
        },
      ];

      for (const header of requiredHeaders) {
        if (!headers[header.name]) {
          vulns.push({
            title: header.title,
            description: `O header de segurança ${header.name} não está configurado.`,
            severity: header.severity,
            confidence: Confidence.HIGH,
            module: ScanModule.CONFIG_ANALYZER,
            affectedEndpoint: baseUrl,
            evidence: `Header ${header.name} não encontrado`,
            recommendation: `Adicione o header ${header.name} na resposta.`,
            cweId: 'CWE-693',
            source: 'headers',
          });
        }
      }
    } catch (error) {
      this.logger.warn(
        `Security headers check failed: ${(error as Error).message}`,
      );
      vulns.push({
        title: 'Verificação de headers de segurança não pôde ser concluída',
        description: `A checagem de headers de segurança falhou: ${(error as Error).message}. Resultado não confiável para este item.`,
        severity: Severity.INFO,
        confidence: Confidence.HIGH,
        module: ScanModule.CONFIG_ANALYZER,
        affectedEndpoint: baseUrl,
        evidence: `Erro: ${(error as Error).message}`,
        recommendation:
          'A verificação pode ter falhado por timeout ou bloqueio de rede. Tente novamente ou verifique manualmente.',
        cweId: 'CWE-693',
        source: 'scan-incomplete',
      });
    }

    return vulns;
  }

  private async checkServerBanners(
    baseUrl: string,
  ): Promise<VulnerabilityFinding[]> {
    const vulns: VulnerabilityFinding[] = [];

    try {
      const response = await this.httpClient.get(baseUrl);
      const headers = response.headers as Record<string, string>;

      const banners = [headers['server'], headers['x-powered-by']].filter(
        (b): b is string => !!b,
      );

      for (const banner of banners) {
        const match = banner.match(/^([^\s/]+)\/([\d.]+)/);
        if (!match) continue;

        const [name, version] = [match[1].toLowerCase(), match[2]];
        const eolPrefixes = KNOWN_EOL_SERVERS[name];

        if (eolPrefixes?.some((prefix) => version.startsWith(prefix))) {
          vulns.push({
            title: `Servidor com versão desatualizada (EOL): ${banner}`,
            description: `O banner ${banner} indica uma versão desatualizada sem suporte, o que aumenta o risco de exploração de vulnerabilidades conhecidas.`,
            severity: Severity.MEDIUM,
            confidence: Confidence.MEDIUM,
            module: ScanModule.CONFIG_ANALYZER,
            affectedEndpoint: baseUrl,
            evidence: `Banner: ${banner}`,
            recommendation:
              'Atualize o servidor para uma versão com suporte ativo.',
            cweId: 'CWE-1104',
            source: 'server-banners',
          });
        }

        vulns.push({
          title: 'Indícios de container/imagem desatualizada',
          description: `Detectado via banner público: ${banner}. A confirmação de container rodando como root ou imagem desatualizada NÃO é verificável via URL — requer acesso ao runtime (Dockerfile/imagem).`,
          severity: Severity.INFO,
          confidence: Confidence.LOW,
          module: ScanModule.CONFIG_ANALYZER,
          affectedEndpoint: baseUrl,
          evidence: `Banner: ${banner} (verificação de container: não verificável via URL)`,
          recommendation:
            'Revise manualmente a imagem e o runtime do container no ambiente de deploy.',
          cweId: 'CWE-1104',
          source: 'server-banners',
        });
      }
    } catch (error) {
      this.logger.warn(
        `Server banner check failed: ${(error as Error).message}`,
      );
      vulns.push({
        title: 'Verificação de banners do servidor não pôde ser concluída',
        description: `A checagem de headers Server/X-Powered-by falhou: ${(error as Error).message}. Resultado não confiável para este item.`,
        severity: Severity.INFO,
        confidence: Confidence.HIGH,
        module: ScanModule.CONFIG_ANALYZER,
        affectedEndpoint: baseUrl,
        evidence: `Erro: ${(error as Error).message}`,
        recommendation:
          'A verificação pode ter falhado por timeout ou bloqueio de rede. Tente novamente ou verifique manualmente.',
        cweId: 'CWE-1104',
        source: 'scan-incomplete',
      });
    }

    return vulns;
  }

  private async checkLogEndpoints(
    baseUrl: string,
  ): Promise<VulnerabilityFinding[]> {
    const vulns: VulnerabilityFinding[] = [];

    for (const path of LOG_PATHS) {
      try {
        const response = await this.httpClient.get(`${baseUrl}${path}`);

        if (response.status !== 200) continue;

        // Check for soft-404 - SPAs may return 200 with the same content
        if (await this.soft404Service.isSoft404(baseUrl, response)) continue;
        
        const body =
          typeof response.data === 'string'
            ? response.data
            : JSON.stringify(response.data);

        const hasTokens =
          /(token|password|passwd|secret|api[_-]?key|authorization)[=:"'\s]/i.test(
            body,
          ) && body.length < 200_000;

        vulns.push({
          title: `Endpoint de log exposto: ${path}`,
          description: `O endpoint de log ${path} está acessível publicamente${hasTokens ? ' e o conteúdo parece conter tokens ou senhas' : ''}.`,
          severity: hasTokens ? Severity.CRITICAL : Severity.HIGH,
          confidence: Confidence.HIGH,
          module: ScanModule.CONFIG_ANALYZER,
          affectedEndpoint: `${baseUrl}${path}`,
          evidence: this.sanitizer.sanitize(
            `Endpoint de log acessível em ${path}${hasTokens ? ' contendo possíveis segredos' : ''}`,
          ),
          recommendation:
            'Remova ou restrinja o acesso ao endpoint de logs e garanta que logs não contenham segredos.',
          cweId: 'CWE-532',
          source: 'log-endpoints',
        });
      } catch {
        // Skip
      }
    }

    return vulns;
  }

  private async checkExposedPorts(
    targetUrl: string,
    lookup?: PinnedLookup,
  ): Promise<VulnerabilityFinding[]> {
    const vulns: VulnerabilityFinding[] = [];

    try {
      const parsedUrl = new URL(targetUrl);
      const host = parsedUrl.hostname;

      const openPorts: number[] = [];

      for (const port of COMMON_PORTS) {
        if (
          port ===
          (parsedUrl.port
            ? parseInt(parsedUrl.port, 10)
            : parsedUrl.protocol === 'https:'
              ? 443
              : 80)
        ) {
          continue;
        }

        const isOpen = await this.checkPort(host, port, lookup);
        if (isOpen) {
          openPorts.push(port);
        }
        await new Promise((r) => setTimeout(r, 200));
      }

      if (openPorts.length > 0) {
        // 80/443 são as portas web do próprio alvo — não são "portas adicionais".
        const extraPorts = openPorts.filter((p) => p !== 80 && p !== 443);

        if (extraPorts.length > 0) {
          vulns.push({
            title: `Portas adicionais expostas no host`,
            description: `As portas ${extraPorts.join(', ')} estão acessíveis no host ${host}. Serviços extras ampliam a superfície de ataque.`,
            severity: Severity.MEDIUM,
            confidence: Confidence.MEDIUM,
            module: ScanModule.CONFIG_ANALYZER,
            affectedEndpoint: `${parsedUrl.protocol}//${host}`,
            evidence: `Portas abertas: ${extraPorts.join(', ')}`,
            recommendation:
              'Feche portas não utilizadas no firewall e restrinja serviços internos à rede privada.',
            cweId: 'CWE-1104',
            source: 'ports',
          });
        }
      }
    } catch (error) {
      this.logger.warn(`Port check failed: ${(error as Error).message}`);
      vulns.push({
        title: 'Verificação de portas expostas não pôde ser concluída',
        description: `A checagem de portas abertas no host falhou: ${(error as Error).message}. Resultado não confiável para este item.`,
        severity: Severity.INFO,
        confidence: Confidence.HIGH,
        module: ScanModule.CONFIG_ANALYZER,
        affectedEndpoint: targetUrl,
        evidence: `Erro: ${(error as Error).message}`,
        recommendation:
          'A verificação pode ter falhado por timeout ou bloqueio de rede. Tente novamente ou verifique manualmente.',
        cweId: 'CWE-1104',
        source: 'scan-incomplete',
      });
    }

    return vulns;
  }

  private checkPort(
    host: string,
    port: number,
    lookup?: PinnedLookup,
  ): Promise<boolean> {
    return new Promise((resolve) => {
      const socket = new net.Socket();
      const timeout = setTimeout(() => {
        socket.destroy();
        resolve(false);
      }, 1500);

      socket.connect({ port, host, lookup: lookup as any }, () => {
        clearTimeout(timeout);
        socket.destroy();
        resolve(true);
      });

      socket.on('error', () => {
        clearTimeout(timeout);
        socket.destroy();
        resolve(false);
      });
    });
  }

  private async runTestssl(
    targetUrl: string,
    scanId?: string,
  ): Promise<VulnerabilityFinding[]> {
    const bin = this.toolRunner.getBin('TESTSSL_BIN', TOOL_DEFAULTS.testsslBin);
    if (!(await this.toolRunner.isAvailable(bin))) return [];

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(targetUrl);
    } catch {
      return [];
    }

    if (parsedUrl.protocol !== 'https:') return [];

    const host = parsedUrl.hostname;
    const port = parsedUrl.port || '443';
    const jsonFile = this.toolRunner.tmpPath('testssl', scanId);
    this.toolRunner.trackTempFile(scanId, `${jsonFile}.json`);

    const result = await this.toolRunner.run(
      {
        binary: bin,
        args: [
          '--quiet',
          '--color',
          '0',
          '--jsonfile',
          jsonFile,
          '--protocols',
          '--vulnerabilities',
          '--headers',
          '--severity',
          'LOW',
          `${host}:${port}`,
        ],
        timeoutMs: this.toolRunner.getTimeoutMs(
          'TOOL_TIMEOUT_TESTSSL',
          TOOL_DEFAULTS.timeoutsMs.testssl,
        ),
      },
      scanId,
    );

    this.cancellation.throwIfCancelled(scanId);

    this.logger.log(
      `testssl.sh finalizado: exitCode=${result.exitCode}, timedOut=${result.timedOut}`,
    );

    if (result.stderr) {
      this.logger.warn(
        `testssl.sh stderr (últimos 500 chars): ${result.stderr.slice(-500)}`,
      );
    }

    // testssl.sh acrescenta ".json" ao nome passado em --jsonfile
    // (grava em ${jsonFile}.json, não em jsonFile).
    const data = (await this.toolRunner.readJsonFile(
      `${jsonFile}.json`,
    )) as TestsslResult | null;
    await this.toolRunner.removeFile(jsonFile);
    await this.toolRunner.removeFile(`${jsonFile}.json`);

    // Falha de execução: JSON ausente = tool não produziu resultado útil.
    // Pode ser exit code != 0, timeout, ou exit code 0 mas sem JSON
    // (ex: DNS falhou dentro do container, "nslookup: invalid query type HTTPS").
    const executionFailed = !data?.scanResult?.length;

    if (executionFailed) {
      const reason = !result.available
        ? 'binário indisponível'
        : result.timedOut
          ? 'timeout na execução'
          : result.exitCode !== 0
            ? `exit code ${result.exitCode}`
            : 'JSON ausente (possível erro de DNS ou rede)';
      this.logger.warn(
        `testssl.sh: falha na execução (${reason}) — JSON ausente ou inválido`,
      );
      return [
        {
          title: 'Verificação TLS (testssl.sh) não pôde ser concluída',
          description: `O testssl.sh não gerou resultado confiável (${reason}). Possíveis causas: timeout, erro de execução, ou JSON corrompido.`,
          severity: Severity.INFO,
          confidence: Confidence.HIGH,
          module: ScanModule.CONFIG_ANALYZER,
          affectedEndpoint: targetUrl,
          evidence: `exitCode=${result.exitCode}, timedOut=${result.timedOut}, JSON=${data ? 'parseado' : 'ausente'}`,
          recommendation:
            'A verificação TLS pode ter falhado por timeout ou bloqueio de rede. Tente novamente ou verifique manualmente.',
          cweId: 'CWE-319',
          source: 'scan-incomplete',
        },
      ];
    }

    if (!data?.scanResult?.length) {
      this.logger.log('testssl.sh: nenhum achado relevante');
      return [];
    }

    const items: RawEvidenceItem[] = [];

    for (const finding of data.scanResult) {
      const severity = (finding.severity ?? '').toUpperCase();
      if (!['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'].includes(severity)) continue;
      if (!finding.finding && !finding.id) continue;

      const mapped =
        severity === 'CRITICAL'
          ? 'critical'
          : severity === 'HIGH'
            ? 'high'
            : severity === 'MEDIUM'
              ? 'medium'
              : 'low';

      items.push({
        title: finding.id ? `TLS: ${finding.id}` : 'Achado de configuração TLS',
        description:
          typeof finding.finding === 'string'
            ? finding.finding
            : `Detalhe do teste TLS reportado pelo testssl.sh (${finding.id ?? 'desconhecido'})`,
        severity: mapped,
        confidence: 'high',
        endpoint: `${host}:${port}`,
        evidence: `${finding.id ?? 'testssl'} — ${String(finding.finding ?? '').slice(0, 600)}`,
        cveIds: Array.isArray(finding.cve)
          ? finding.cve
          : finding.cve
            ? [finding.cve]
            : undefined,
        cweId: Array.isArray(finding.cwe)
          ? finding.cwe[0]
          : finding.cwe || undefined,
      });
    }

    if (items.length === 0) return [];

    this.logger.log(`testssl.sh: ${items.length} achados TLS`);
    return this.reportGenerator.generate(
      'testssl',
      ScanModule.CONFIG_ANALYZER,
      targetUrl,
      items,
    );
  }

  private normalizeUrl(urlStr: string): string {
    return urlStr.endsWith('/') ? urlStr.slice(0, -1) : urlStr;
  }

  private async detectAuthenticatedSurface(baseUrl: string): Promise<boolean> {
    try {
      const response = await this.httpClient.get(baseUrl, { timeout: 5000 });
      const headers = response.headers as Record<string, string>;
      const body =
        typeof response.data === 'string'
          ? response.data
          : JSON.stringify(response.data ?? '');

      const setCookie = String(headers['set-cookie'] || '');
      const hasSessionCookie = /session|sid|token|auth|jwt/i.test(setCookie);
      const hasLoginReferences =
        /\/login|\/auth|\/signin|\/signup|\/register|\/oauth/i.test(body);
      const hasAuthForms =
        /password|login|email.*password|sign.?in/i.test(body) &&
        /<form/i.test(body);
      const hasSpaAuthRoutes =
        /["'](?:\/#\/|#\/|\/)?(?:login|auth|signin|signup|register|account)["']/i.test(
          body,
        );
      const hasAuthConfig =
        /(?:authRoute|loginRoute|requireAuth|isAuthenticated|protectedRoute)/i.test(
          body,
        );

      return (
        hasSessionCookie ||
        hasLoginReferences ||
        hasAuthForms ||
        hasSpaAuthRoutes ||
        hasAuthConfig
      );
    } catch {
      return false;
    }
  }
}
