import { Injectable, Logger } from '@nestjs/common';
import axios, { AxiosInstance, AxiosResponse } from 'axios';

@Injectable()
export class Soft404Service {
  private readonly logger = new Logger(Soft404Service.name);
  private httpClient: AxiosInstance;
  private homepageBodyCache = new Map<string, string>();

  constructor() {
    this.httpClient = axios.create({
      timeout: 5000,
      validateStatus: () => true,
      maxRedirects: 5,
    });
  }

  async isSoft404(
    baseUrl: string,
    response: AxiosResponse,
    contentType?: string,
  ): Promise<boolean> {
    const responseContentType =
      contentType || String(response.headers['content-type'] || '');

    // Only check HTML responses for soft-404
    if (!responseContentType.includes('text/html')) {
      return false;
    }

    const body = this.extractBody(response);
    if (!body) {
      return false;
    }

    const homepage = await this.getHomepageBody(baseUrl);
    if (!homepage) {
      return false;
    }

    // Compare response body with homepage
    return body === homepage;
  }

  async isRealManifestResponse(
    baseUrl: string,
    response: AxiosResponse,
    manifestType: string,
    extractedDeps: unknown[],
  ): Promise<boolean> {
    // First check if it's a soft-404
    if (await this.isSoft404(baseUrl, response)) {
      return false;
    }

    // For manifests, we need to check if real content was extracted
    const body = this.extractBody(response);
    if (!body) {
      return false;
    }

    // Check based on manifest type
    switch (manifestType) {
      case 'npm':
        return this.isValidNpmManifest(body, extractedDeps.length);
      case 'composer':
        return this.isValidComposerManifest(body, extractedDeps.length);
      case 'python':
        return this.isValidPythonManifest(body, extractedDeps.length);
      case 'go':
        return this.isValidGoManifest(body, extractedDeps.length);
      case 'ruby':
        return this.isValidRubyManifest(body, extractedDeps.length);
      case 'env':
      case 'config':
        return this.isValidConfigFile(body, manifestType);
      default:
        return extractedDeps.length > 0;
    }
  }

  private isValidNpmManifest(body: string, depCount: number): boolean {
    try {
      const json = JSON.parse(body);
      // Valid npm manifest must have dependencies or devDependencies
      const hasDeps =
        json.dependencies && Object.keys(json.dependencies).length > 0;
      const hasDevDeps =
        json.devDependencies && Object.keys(json.devDependencies).length > 0;
      const hasScripts = json.scripts && Object.keys(json.scripts).length > 0;

      // If we extracted deps, it's valid
      if (depCount > 0) return true;

      // If it's a valid package.json structure but no deps, it's still a real manifest
      return hasDeps || hasDevDeps || hasScripts || json.name || json.version;
    } catch {
      return false;
    }
  }

  private isValidComposerManifest(body: string, depCount: number): boolean {
    try {
      const json = JSON.parse(body);
      const hasRequire = json.require && Object.keys(json.require).length > 0;
      const hasRequireDev =
        json['require-dev'] && Object.keys(json['require-dev']).length > 0;

      if (depCount > 0) return true;
      return hasRequire || hasRequireDev || json.name || json.description;
    } catch {
      return false;
    }
  }

  private isValidPythonManifest(body: string, depCount: number): boolean {
    // requirements.txt format: package>=version
    const lines = body
      .split('\n')
      .filter((line) => line.trim() && !line.startsWith('#'));
    const validLines = lines.filter((line) => /^[A-Za-z0-9_.-]+/.test(line));

    if (depCount > 0) return true;
    return validLines.length > 0;
  }

  private isValidGoManifest(body: string, depCount: number): boolean {
    // go.sum format: module version
    const lines = body.split('\n').filter((line) => line.trim());
    const validLines = lines.filter((line) => /^[^\s]+\s+v?[\d.]+/.test(line));

    if (depCount > 0) return true;
    return validLines.length > 0;
  }

  private isValidRubyManifest(body: string, depCount: number): boolean {
    // Gemfile.lock format
    const hasSpecs = body.includes('specs:');
    const hasDependencies = body.includes('DEPENDENCIES');

    if (depCount > 0) return true;
    return hasSpecs || hasDependencies;
  }

  private isValidConfigFile(body: string, type: string): boolean {
    if (type === 'env') {
      // .env format: KEY=VALUE
      const lines = body
        .split('\n')
        .filter((line) => line.trim() && !line.startsWith('#'));
      const validLines = lines.filter((line) => /^[A-Z_]+=.+/.test(line));
      return validLines.length > 0;
    }

    if (type === 'config') {
      // Try JSON
      try {
        const json = JSON.parse(body);
        return Object.keys(json).length > 0;
      } catch {
        // Try YAML
        return body.includes(':') && body.split('\n').length > 1;
      }
    }

    return false;
  }

  private extractBody(response: AxiosResponse): string {
    const data = response.data;
    if (typeof data === 'string') {
      return data;
    }
    if (typeof data === 'object' && data !== null) {
      try {
        return JSON.stringify(data);
      } catch {
        return '';
      }
    }
    return String(data || '');
  }

  private async getHomepageBody(baseUrl: string): Promise<string> {
    const cached = this.homepageBodyCache.get(baseUrl);
    if (cached !== undefined) return cached;

    let body = '';
    try {
      const response = await this.httpClient.get(baseUrl, { timeout: 5000 });
      if (response.status === 200) {
        body = this.extractBody(response);
      }
    } catch {
      // No accessible homepage
    }

    this.homepageBodyCache.set(baseUrl, body);
    return body;
  }

  clearCache(): void {
    this.homepageBodyCache.clear();
  }
}
