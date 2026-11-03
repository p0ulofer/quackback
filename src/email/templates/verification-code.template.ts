import { EmailLocale, SendVerificationCodeOptions } from '../email.types';

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderVerificationCodeEmail(
  code: string,
  options: SendVerificationCodeOptions = {},
): RenderedEmail {
  const locale: EmailLocale = options.locale ?? 'pt-BR';
  const isEn = locale === 'en';
  const expires = options.expiresInMinutes ?? 10;
  const name = options.name?.trim();

  const greeting = isEn
    ? name
      ? `Hi, ${name}!`
      : 'Hi!'
    : name
      ? `Olá, ${name}!`
      : 'Olá!';

  const subject = isEn
    ? `Your QuackSec verification code: ${code}`
    : `Seu código de verificação do QuackSec: ${code}`;

  const title = isEn ? 'Verify your email' : 'Verifique seu e-mail';

  const intro = isEn
    ? 'Use the code below to confirm your email address. It can be used only once.'
    : 'Use o código abaixo para confirmar seu endereço de e-mail. Ele só pode ser usado uma vez.';

  const expiry = isEn
    ? `This code expires in ${expires} minutes.`
    : `Este código expira em ${expires} minutos.`;

  const ignore = isEn
    ? 'If you did not request this, you can safely ignore this email.'
    : 'Se você não fez esta solicitação, pode ignorar este e-mail com segurança.';

  const linkLabel = isEn
    ? 'You can also confirm using this link:'
    : 'Você também pode confirmar usando este link:';

  const safeLink = options.link ? escapeHtml(options.link) : null;

  const html = `<!doctype html>
<html lang="${isEn ? 'en' : 'pt-BR'}">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtml(subject)}</title>
  </head>
  <body style="margin:0;padding:0;background:#f4f4f5;font-family:Arial,Helvetica,sans-serif;color:#18181b;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f5;padding:32px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:12px;border:1px solid #e4e4e7;overflow:hidden;">
            <tr>
              <td style="padding:24px 32px;border-bottom:1px solid #e4e4e7;">
                <span style="font-size:20px;font-weight:700;letter-spacing:-0.02em;color:#0f766e;">QuackSec</span>
              </td>
            </tr>
            <tr>
              <td style="padding:32px;">
                <p style="margin:0 0 8px;font-size:15px;color:#52525b;">${escapeHtml(greeting)}</p>
                <h1 style="margin:0 0 16px;font-size:24px;line-height:1.25;color:#18181b;">${escapeHtml(title)}</h1>
                <p style="margin:0 0 24px;font-size:15px;line-height:1.6;color:#3f3f46;">${escapeHtml(intro)}</p>
                <p style="margin:0 0 24px;text-align:center;">
                  <span style="display:inline-block;background:#f0fdfa;border:1px dashed #0f766e;border-radius:10px;padding:16px 24px;font-size:34px;line-height:1;font-weight:700;letter-spacing:10px;color:#0f766e;font-family:'Courier New',Courier,monospace;">${escapeHtml(code)}</span>
                </p>
                <p style="margin:0 0 8px;font-size:13px;line-height:1.6;color:#52525b;">${escapeHtml(expiry)}</p>
                <p style="margin:0 0 24px;font-size:13px;line-height:1.6;color:#52525b;">${escapeHtml(ignore)}</p>
                ${
                  safeLink
                    ? `<hr style="border:none;border-top:1px solid #e4e4e7;margin:24px 0;" />
                <p style="margin:0 0 6px;font-size:12px;color:#71717a;">${escapeHtml(linkLabel)}</p>
                <p style="margin:0;font-size:12px;line-height:1.5;word-break:break-all;color:#0f766e;">${safeLink}</p>`
                    : ''
                }
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  const textLines = [
    greeting,
    '',
    title,
    '',
    intro,
    '',
    `${isEn ? 'Code' : 'Código'}: ${code}`,
    '',
    expiry,
    ignore,
  ];

  if (options.link) {
    textLines.push('', linkLabel, options.link);
  }

  return { subject, html, text: textLines.join('\n') };
}
