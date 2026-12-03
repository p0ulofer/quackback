import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'crypto';
import { GoogleGenAI, Type } from '@google/genai';
import type { Schema } from '@google/genai';
import { TOOL_DEFAULTS } from '../common/tools/tools.config';

export type ToolSource = 'nuclei' | 'ffuf' | 'nikto' | 'testssl';

export interface RawEvidenceItem {
  title?: string;
  description?: string;
  severity?: string;
  confidence?: string;
  endpoint?: string;
  evidence?: string;
  cveIds?: string[];
  cweId?: string;
  toolData?: Record<string, unknown>;
}

export interface AiStructuredFinding {
  title: string;
  description: string;
  severity: string;
  confidence: string;
  category: string;
  recommendation: string;
  endpoint?: string;
  evidence?: string;
  cweId?: string;
  cveIds?: string[];
}

const FINDINGS_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    findings: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          description: { type: Type.STRING },
          severity: {
            type: Type.STRING,
            enum: ['critical', 'high', 'medium', 'low', 'info'],
          },
          confidence: {
            type: Type.STRING,
            enum: ['high', 'medium', 'low'],
          },
          category: { type: Type.STRING },
          recommendation: { type: Type.STRING },
          endpoint: { type: Type.STRING },
          evidence: { type: Type.STRING },
          cweId: { type: Type.STRING },
        },
        required: [
          'title',
          'description',
          'severity',
          'confidence',
          'category',
          'recommendation',
        ],
      },
    },
  },
  required: ['findings'],
};

@Injectable()
export class GeminiService {
  private readonly logger = new Logger(GeminiService.name);
  private readonly cache = new Map<
    string,
    { expiresAt: number; value: AiStructuredFinding[] }
  >();
  private requestQueue: Promise<void> = Promise.resolve();
  private tokens: number | null = null;
  private lastRefill = Date.now();
  private client: GoogleGenAI | null = null;
  private clientKey: string | undefined;

  constructor(private readonly config: ConfigService) {}

  get isEnabled(): boolean {
    return !!this.apiKey();
  }

  async classify(
    tool: ToolSource,
    targetUrl: string,
    items: RawEvidenceItem[],
    context?: { hasAuthenticatedSurface?: boolean },
  ): Promise<AiStructuredFinding[] | null> {
    const apiKey = this.apiKey();
    if (!apiKey || items.length === 0) return null;

    const cacheKey = createHash('sha1')
      .update(JSON.stringify({ tool, targetUrl, items, context }))
      .digest('hex');

    const cached = this.cache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) return cached.value;
    if (cached) this.cache.delete(cacheKey);

    if (this.cache.size > 100) this.cache.clear();

    try {
      const findings = await this.requestClassify(
        apiKey,
        tool,
        targetUrl,
        items,
        context,
      );
      if (findings.length > 0) {
        this.cache.set(cacheKey, {
          expiresAt: Date.now() + TOOL_DEFAULTS.geminiCacheTtlMs,
          value: findings,
        });
      }
      return findings;
    } catch (error) {
      this.logger.warn(
        `Gemini classify failed (falling back to heuristics): ${(error as Error).message}`,
      );
      return null;
    }
  }

  private apiKey(): string | undefined {
    return this.config.get<string>('GEMINI_API_KEY');
  }

  private requestClassify(
    apiKey: string,
    tool: ToolSource,
    targetUrl: string,
    items: RawEvidenceItem[],
    context?: { hasAuthenticatedSurface?: boolean },
  ): Promise<AiStructuredFinding[]> {
    return this.throttle(async () => {
      const model =
        this.config.get<string>('GEMINI_MODEL') || TOOL_DEFAULTS.geminiModel;
      const prompt = this.buildPrompt(tool, targetUrl, items, context);

      const response = await this.getClient(apiKey).models.generateContent({
        model,
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
          responseSchema: FINDINGS_SCHEMA,
          temperature: 0.2,
        },
      });

      const text = response.text;
      if (!text) return [];

      const parsed = JSON.parse(text) as { findings?: AiStructuredFinding[] };
      return Array.isArray(parsed.findings) ? parsed.findings : [];
    });
  }

  private getClient(apiKey: string): GoogleGenAI {
    if (!this.client || this.clientKey !== apiKey) {
      this.client = new GoogleGenAI({ apiKey });
      this.clientKey = apiKey;
    }
    return this.client;
  }

  private throttle<T>(fn: () => Promise<T>): Promise<T> {
    const result = this.requestQueue.then(async () => {
      await this.acquireToken();
      return fn();
    });
    this.requestQueue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  private async acquireToken(): Promise<void> {
    const rate = parseInt(
      this.config.get<string>('GEMINI_RATE_LIMIT_PER_MINUTE') ||
        String(TOOL_DEFAULTS.geminiRatePerMinute),
      10,
    );

    for (;;) {
      const now = Date.now();
      if (this.tokens === null || now - this.lastRefill >= 60_000) {
        this.tokens = rate;
        this.lastRefill = now;
      }
      if (this.tokens > 0) {
        this.tokens -= 1;
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }

  private buildPrompt(
    tool: ToolSource,
    targetUrl: string,
    items: RawEvidenceItem[],
    context?: { hasAuthenticatedSurface?: boolean },
  ): string {
    const payload = items
      .slice(0, 40)
      .map((item, index) => ({
        index,
        title: this.truncate(item.title, 300),
        description: this.truncate(item.description, 800),
        severity: item.severity,
        confidence: item.confidence,
        endpoint: this.truncate(item.endpoint, 500),
        evidence: this.truncate(item.evidence, 1200),
        cveIds: item.cveIds,
        cweId: item.cweId,
      }))
      .filter((item) => item.title || item.description || item.evidence);

    const authContext = context?.hasAuthenticatedSurface
      ? [
          '',
          'CONTEXTO DE SUPERFÍCIE AUTENTICADA:',
          'O alvo possui sinais de superfície autenticada (rotas de login/auth, cookies de sessão, endpoints de API com estado, formulários de autenticação).',
          'Para achados de rate limiting ausente e CORS permissivo:',
          '- Manter/aumentar a severidade quando o alvo tiver superfície autenticada (dados de usuário, operações sensíveis, login).',
          '- Rebaixar a severidade para low/info quando o alvo for conteúdo estático/público sem sinais de autenticação.',
        ].join('\n')
      : '';

    return [
      'Você é o módulo de correlação de achados do QuackSec, um scanner de segurança para aplicações web e APIs.',
      'Você recebe a SAÍDA BRUTA de uma ferramenta de varredura e deve CLASSIFICAR, EXPLICAR e ESTRUTURAR cada evidência para o relatório final.',
      '',
      'REGRAS OBRIGATÓRIAS:',
      '1. Grounding absoluto: use APENAS as evidências fornecidas na saída bruta abaixo. NUNCA invente, adicione ou deduza vulnerabilidades que não estejam explícitas na saída. Você apenas classifica, explica e estrutura evidências já coletadas pela ferramenta.',
      '2. Para cada evidência retorne EXATAMENTE um objeto no array "findings", na mesma ordem e com o mesmo tamanho da entrada. Não omita nem crie itens.',
      '3. severity: critical/high/medium/low/info, baseada na evidência. Se não houver indício, use low.',
      '4. confidence: high (evidência direta da ferramenta, ex: resposta HTTP do alvo), medium ou low (apenas fingerprint passivo).',
      '5. category: categoria OWASP (ex: "API1: Broken Object Level Authorization", "A05: Security Misconfiguration", "A03: Injection", "A07: Identification and Authentication Failures").',
      '6. description: em português, em linguagem natural — o que é o problema, por que ocorre e o impacto.',
      '7. recommendation: em português, correção prática passo a passo.',
      '8. endpoint e evidence: preserve os valores originais quando presentes.',
      '9. Responda APENAS com JSON válido no schema solicitado, sem texto fora dele.',
      authContext,
      '',
      `Ferramenta: ${tool}`,
      `Alvo: ${targetUrl}`,
      'Saída bruta (evidências coletadas):',
      JSON.stringify(payload),
    ].join('\n');
  }

  private truncate(value: string | undefined, max: number): string {
    if (!value) return '';
    return value.length > max ? `${value.slice(0, max)}…` : value;
  }
}
