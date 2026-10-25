import { Request } from 'express';

/** IP do requisitante para auditoria (respeita X-Forwarded-For/trust proxy). */
export function getClientIp(request: Request): string {
  const forwarded = request?.headers?.['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length > 0) {
    return forwarded.split(',')[0].trim();
  }
  return request?.ip || 'unknown';
}
