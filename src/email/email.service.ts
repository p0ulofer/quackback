import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SendVerificationCodeOptions } from './email.types';
import { renderVerificationCodeEmail } from './templates/verification-code.template';

export const BREVO_ENDPOINT = 'https://api.brevo.com/v3/smtp/email';
const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_ERROR_BODY_LENGTH = 500;

/**
 * Erro normalizado de entrega. `retryable` indica se a falha foi transitória
 * (timeout, rede, 429 ou 5xx) e pode ser mapeada para 503; falhas 4xx viram
 * 502. A mensagem NUNCA contém a API key, o código ou o corpo do provedor.
 */
export class EmailDeliveryError extends Error {
  readonly status?: number;
  readonly retryable: boolean;

  constructor(
    message: string,
    options: { status?: number; retryable?: boolean } = {},
  ) {
    super(message);
    this.name = 'EmailDeliveryError';
    this.status = options.status;
    this.retryable = options.retryable ?? true;
  }
}

function positiveInt(value: string | undefined, fallback: number): number {
  const parsed = parseInt(value ?? '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  if (!domain) return '***';
  const visible = local.slice(0, 2);
  return `${visible}${'*'.repeat(Math.max(1, local.length - visible.length))}@${domain}`;
}

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 425 || status === 429 || status >= 500;
}

/**
 * Provider de e-mail via API HTTPS do Brevo (porta 443), compatível com o
 * Render free (que bloqueia saída SMTP). Para trocar de provedor, basta
 * alterar este arquivo — o restante da aplicação depende apenas do método
 * `sendVerificationCode`.
 */
@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);
  private readonly apiKey: string;
  private readonly fromAddress: string;
  private readonly fromName: string;
  private readonly timeoutMs: number;

  constructor(private readonly config: ConfigService) {
    this.apiKey = this.requireConfig('BREVO_API_KEY');
    this.fromAddress = this.requireConfig('EMAIL_FROM_ADDRESS');
    this.fromName = this.requireConfig('EMAIL_FROM_NAME');
    this.timeoutMs = positiveInt(
      this.config.get<string>('EMAIL_HTTP_TIMEOUT_MS'),
      DEFAULT_TIMEOUT_MS,
    );

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(this.fromAddress)) {
      throw new Error(
        'EMAIL_FROM_ADDRESS deve ser um endereço de e-mail válido e verificado no Brevo.',
      );
    }
  }

  async sendVerificationCode(
    to: string,
    code: string,
    options: SendVerificationCodeOptions = {},
  ): Promise<void> {
    const rendered = renderVerificationCodeEmail(code, options);

    let response: Response;
    try {
      response = await fetch(BREVO_ENDPOINT, {
        method: 'POST',
        headers: {
          'api-key': this.apiKey,
          'Content-Type': 'application/json',
          accept: 'application/json',
        },
        body: JSON.stringify({
          sender: {
            name: this.fromName,
            email: this.fromAddress,
          },
          to: [{ email: to }],
          subject: rendered.subject,
          htmlContent: rendered.html,
          textContent: rendered.text,
        }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      const name = (error as Error)?.name;
      const isTimeout = name === 'TimeoutError' || name === 'AbortError';

      // Nunca logamos headers, corpo da requisição, API key ou código.
      this.logger.error(
        isTimeout
          ? `Timeout de ${this.timeoutMs}ms ao chamar a API do Brevo para ${maskEmail(to)}.`
          : `Falha de rede ao chamar a API do Brevo para ${maskEmail(to)}.`,
      );

      throw new EmailDeliveryError(
        isTimeout
          ? 'Tempo limite ao enviar o e-mail de verificação.'
          : 'Falha de rede ao enviar o e-mail de verificação.',
        { retryable: true },
      );
    }

    if (!response.ok) {
      const rawBody = await response.text().catch(() => '');
      const safeBody = this.sanitize(rawBody, [this.apiKey, code]);

      this.logger.error(
        `Brevo respondeu ${response.status} ao enviar para ${maskEmail(to)}: ${
          safeBody.slice(0, MAX_ERROR_BODY_LENGTH) ||
          response.statusText ||
          'sem detalhes'
        }`,
      );

      throw new EmailDeliveryError(
        `A API de e-mail respondeu ${response.status}.`,
        {
          status: response.status,
          retryable: isRetryableStatus(response.status),
        },
      );
    }

    this.logger.log(`E-mail de verificação enviado para ${maskEmail(to)}`);
  }

  private requireConfig(key: string): string {
    const value = this.config.get<string>(key)?.trim();
    if (!value) {
      throw new Error(
        `Variável de ambiente ${key} é obrigatória para enviar e-mails de verificação. ` +
          'Configure-a no painel do Render (ou no .env local).',
      );
    }
    return value;
  }

  private sanitize(value: string, secrets: string[]): string {
    let sanitized = value;
    for (const secret of secrets) {
      if (secret) sanitized = sanitized.split(secret).join('[redacted]');
    }
    return sanitized;
  }
}
