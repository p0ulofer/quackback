import { Injectable } from '@nestjs/common';
import {
  collectDefaultMetrics,
  Counter,
  Histogram,
  Registry,
} from 'prom-client';

@Injectable()
export class MetricsService {
  readonly registry = new Registry();

  private readonly requestsTotal = new Counter({
    name: 'http_requests_total',
    help: 'Total de requisicoes HTTP processadas pela API',
    labelNames: ['method', 'route', 'status'] as const,
    registers: [this.registry],
  });

  private readonly requestDuration = new Histogram({
    name: 'http_request_duration_seconds',
    help: 'Duracao das requisicoes HTTP em segundos',
    labelNames: ['method', 'route', 'status'] as const,
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
    registers: [this.registry],
  });

  constructor() {
    collectDefaultMetrics({
      register: this.registry,
      prefix: 'quackback_',
    });
  }

  observe(
    method: string,
    route: string,
    status: number,
    durationSeconds: number,
  ): void {
    const labels = {
      method,
      route: route || 'unknown',
      status: String(status),
    };
    this.requestsTotal.inc(labels);
    this.requestDuration.observe(labels, durationSeconds);
  }

  async metrics(): Promise<string> {
    return this.registry.metrics();
  }

  get contentType(): string {
    return this.registry.contentType;
  }
}
