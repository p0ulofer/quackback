export type EmailLocale = 'pt-BR' | 'en';

export interface SendVerificationCodeOptions {
  /** Nome exibido na saudação. */
  name?: string | null;
  /** Idioma do template (padrão: pt-BR). */
  locale?: EmailLocale;
  /** Validade do código em minutos (padrão: 10). */
  expiresInMinutes?: number;
  /**
   * Link opcional de verificação. Mantido para compatibilidade com o fluxo
   * por link; o código de 6 dígitos continua sendo o dado principal.
   */
  link?: string | null;
}
