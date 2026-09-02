import { Injectable } from '@nestjs/common';

const SECRET_PATTERNS: RegExp[] = [
  /(api[_-]?key|apikey|secret|token|password|passwd|authorization)\s*[:=]\s*['"]?[^'"\s,;}]+/gi,
  /AIza[0-9A-Za-z_-]{35}/g,
  /sk-[0-9A-Za-z]{20,}/g,
  /AKIA[0-9A-Z]{16}/g,
  /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
  /Bearer\s+[A-Za-z0-9._~+/-]+/gi,
  /-----BEGIN [A-Z ]+ PRIVATE KEY-----/g,
];

const MASK = '[REDACTED]';

@Injectable()
export class EvidenceSanitizerService {
  sanitize(value: unknown): string {
    if (value === null || value === undefined) {
      return '';
    }

    let text: string;
    if (typeof value === 'string') {
      text = value;
    } else {
      try {
        text = JSON.stringify(value);
      } catch {
        text = '<valor não serializável>';
      }
    }

    for (const pattern of SECRET_PATTERNS) {
      text = text.replace(pattern, (match) => {
        const separator = match.includes('=') ? '=' : ':';
        const prefix = match.split(separator)[0];
        return `${prefix}${separator} ${MASK}`;
      });
    }

    return text;
  }

  sanitizeResponseHeaders(
    headers: Record<string, unknown>,
  ): Record<string, unknown> {
    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(headers)) {
      if (/authorization|cookie|set-cookie|proxy-authorization/i.test(key)) {
        result[key] = MASK;
      } else {
        result[key] = value;
      }
    }
    return result;
  }
}
