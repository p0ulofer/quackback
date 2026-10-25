import { Injectable } from '@nestjs/common';
import {
  DomainVerificationMethod,
} from './domain-verification.enums';
import { NormalizedDomainHost } from './domain-host.service';
import {
  DomainDnsVerifierService,
  VerificationResult,
} from './domain-dns-verifier.service';
import { DomainFileVerifierService } from './domain-file-verifier.service';

@Injectable()
export class DomainVerificationService {
  constructor(
    private readonly dnsVerifier: DomainDnsVerifierService,
    private readonly fileVerifier: DomainFileVerifierService,
  ) {}

  async verify(
    domain: NormalizedDomainHost,
    method: DomainVerificationMethod,
    token: string,
  ): Promise<VerificationResult> {
    if (method === DomainVerificationMethod.DNS) {
      return this.dnsVerifier.verify(domain, token);
    }
    return this.fileVerifier.verify(domain.hostname, token);
  }
}
