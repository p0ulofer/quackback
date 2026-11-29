import { Injectable } from '@nestjs/common';
import { ClientRequest, IncomingMessage, request as httpRequest } from 'http';
import { request as httpsRequest } from 'https';
import { UrlSafetyService } from '../common/security/url-safety.service';
import { VerificationResult } from './domain-dns-verifier.service';

export const VERIFICATION_FILE_PATH = '/.well-known/quacksec-verification.txt';
const MAX_BODY_BYTES = 4 * 1024;
const REQUEST_TIMEOUT_MS = 5_000;
const MAX_REDIRECTS = 3;

interface FetchResponse {
  status: number;
  body: string;
}

@Injectable()
export class DomainFileVerifierService {
  /** Portas padrão do protocolo; mutável apenas para testes de integração. */
  private readonly ports: Record<'https:' | 'http:', number> = {
    'https:': 443,
    'http:': 80,
  };

  constructor(private readonly urlSafety: UrlSafetyService) {}

  /**
   * GET http(s)://<host>/.well-known/quacksec-verification.txt e compara o
   * corpo (trim) com o token. Proteções:
   * - resolve o DNS e valida TODOS os IPs (UrlSafetyService);
   * - conecta no IP já validado via `lookup` (sem nova resolução);
   * - timeout curto de 5s e teto de 4 KB (aborta o stream);
   * - só segue redirect no MESMO host; redirect para outro host falha.
   */
  async verify(hostname: string, token: string): Promise<VerificationResult> {
    const expected = token.trim();
    let lastError = 'Não foi possível obter o arquivo de verificação.';

    for (const protocol of ['https:', 'http:'] as const) {
      try {
        const response = await this.request(
          protocol,
          hostname,
          VERIFICATION_FILE_PATH,
          MAX_REDIRECTS,
        );

        if (response.status !== 200) {
          lastError = `Arquivo de verificação respondeu HTTP ${response.status}.`;
          continue;
        }

        if (response.body.trim() === expected) {
          return { verified: true };
        }

        lastError =
          'O conteúdo do arquivo não corresponde ao token de verificação.';
      } catch (error) {
        lastError = this.shortError(error);
      }
    }

    return { verified: false, error: lastError };
  }

  private async request(
    protocol: 'https:' | 'http:',
    hostname: string,
    path: string,
    redirectsLeft: number,
  ): Promise<FetchResponse> {
    const addresses = await this.urlSafety.resolveSafeAddresses(hostname);
    const target = addresses[0];
    if (!target) {
      throw new Error('Host sem endereço válido.');
    }

    const requester = protocol === 'https:' ? httpsRequest : httpRequest;
    const options = {
      protocol,
      hostname,
      port: this.ports[protocol],
      path,
      method: 'GET',
      agent: false,
      headers: {
        Host: hostname,
        Accept: 'text/plain',
        'User-Agent': 'QuackSec-DomainVerification/1.0',
        Connection: 'close',
      },
      // Conecta exatamente no IP validado; não há segunda resolução DNS.
      // Node 20 pode chamar lookup com `all: true` (happy eyeballs/auto
      // family): nesse caso o callback recebe um array.
      lookup: (
        _host: string,
        lookupOptions: { all?: boolean },
        callback: (...args: unknown[]) => void,
      ) => {
        if (lookupOptions?.all) {
          callback(null, [{ address: target.address, family: target.family }]);
          return;
        }
        callback(null, target.address, target.family);
      },
      ...(protocol === 'https:' ? { servername: hostname } : {}),
    };

    return new Promise<FetchResponse>((resolve, reject) => {
      let settled = false;
      // eslint-disable-next-line prefer-const -- atribuído depois do timer, que o referencia nos callbacks.
      let request: ClientRequest;

      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        fn();
      };

      const timer = setTimeout(() => {
        finish(() => reject(new Error('Timeout de 5s na verificação.')));
        request?.destroy();
      }, REQUEST_TIMEOUT_MS);
      timer.unref?.();

      request = requester(options as never, (response: IncomingMessage) => {
        const status = response.statusCode ?? 0;

        if (status >= 300 && status < 400) {
          response.resume();
          const location = response.headers.location;
          if (!location) {
            finish(() => reject(new Error('Redirect sem Location.')));
            return;
          }
          if (redirectsLeft <= 0) {
            finish(() => reject(new Error('Muitos redirects.')));
            return;
          }

          let next: URL;
          try {
            next = new URL(location, `${protocol}//${hostname}${path}`);
          } catch {
            finish(() => reject(new Error('Redirect com URL inválida.')));
            return;
          }

          const nextHostname = next.hostname.toLowerCase().replace(/\.$/, '');
          if (nextHostname !== hostname) {
            finish(() =>
              reject(
                new Error(
                  'Redirect para outro host bloqueado na verificação de domínio.',
                ),
              ),
            );
            return;
          }
          if (next.username || next.password) {
            finish(() =>
              reject(new Error('Redirect com credenciais bloqueado.')),
            );
            return;
          }
          if (next.protocol !== 'https:' && next.protocol !== 'http:') {
            finish(() => reject(new Error('Redirect com protocolo inválido.')));
            return;
          }

          const nextPath = `${next.pathname}${next.search}`;
          this.request(
            next.protocol,
            nextHostname,
            nextPath,
            redirectsLeft - 1,
          ).then(
            (result) => finish(() => resolve(result)),
            (error) => finish(() => reject(error)),
          );
          return;
        }

        const declaredLength = Number(response.headers['content-length'] ?? 0);
        if (
          Number.isFinite(declaredLength) &&
          declaredLength > MAX_BODY_BYTES
        ) {
          response.destroy();
          finish(() =>
            reject(
              new Error('Arquivo de verificação excede o limite de 4 KB.'),
            ),
          );
          return;
        }

        const chunks: Buffer[] = [];
        let bytes = 0;

        response.on('data', (chunk: Buffer) => {
          bytes += chunk.length;
          if (bytes > MAX_BODY_BYTES) {
            response.destroy();
            finish(() =>
              reject(
                new Error('Arquivo de verificação excede o limite de 4 KB.'),
              ),
            );
            return;
          }
          chunks.push(chunk);
        });

        response.on('end', () => {
          finish(() =>
            resolve({
              status,
              body: Buffer.concat(chunks).toString('utf-8'),
            }),
          );
        });

        response.on('error', (error) => {
          finish(() => reject(error));
        });
      });

      request.on('error', (error) => {
        finish(() => reject(error));
      });
      request.end();
    });
  }

  private shortError(error: unknown): string {
    const message =
      error instanceof Error ? error.message : 'Falha ao buscar o arquivo.';
    return message.length > 200 ? `${message.slice(0, 200)}…` : message;
  }
}
