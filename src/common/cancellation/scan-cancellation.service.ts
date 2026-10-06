import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { ChildProcess } from 'child_process';
import * as fs from 'fs/promises';

export class ScanCancelledError extends Error {
  constructor(scanId?: string) {
    super(scanId ? `Scan ${scanId} cancelado` : 'Scan cancelado');
    this.name = 'ScanCancelledError';
  }
}

@Injectable()
export class ScanCancellationService {
  private readonly logger = new Logger(ScanCancellationService.name);

  /** AbortController por scan — é o sinal lido pelo worker/tool-runner. */
  private readonly controllers = new Map<string, AbortController>();
  /** Processos filhos (ffuf, httpx, nuclei...) vivos por scan. */
  private readonly processes = new Map<string, Set<ChildProcess>>();
  /** Timers de escalada SIGTERM -> SIGKILL por scan. */
  private readonly killTimers = new Map<string, NodeJS.Timeout[]>();
  /** Arquivos temporários criados por scan. */
  private readonly tempFiles = new Map<string, Set<string>>();
  private readonly tempIndex = new Map<string, string>();

  constructor(private readonly config: ConfigService) {}

  private get killGraceMs(): number {
    const raw = this.config.get<string>('CANCEL_KILL_GRACE_MS');
    const parsed = raw ? parseInt(raw, 10) : NaN;
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 5000;
  }

  register(scanId: string): AbortController {
    let controller = this.controllers.get(scanId);
    if (!controller) {
      controller = new AbortController();
      this.controllers.set(scanId, controller);
    }
    return controller;
  }

  /**
   * Encerra todo o rastro do scan: garante SIGKILL nos processos restantes,
   * limpa timers de kill e remove arquivos temporários rastreados.
   * Chamado no finally do processor (concluído, falho ou cancelado).
   */
  unregister(scanId: string): void {
    const children = this.processes.get(scanId);
    if (children) {
      for (const child of children) {
        this.signal(child, 'SIGKILL');
      }
      this.processes.delete(scanId);
    }

    const timers = this.killTimers.get(scanId) ?? [];
    for (const timer of timers) clearTimeout(timer);
    this.killTimers.delete(scanId);

    this.controllers.delete(scanId);

    const files = this.tempFiles.get(scanId);
    if (files) {
      for (const file of files) void this.deleteFile(file);
      this.tempFiles.delete(scanId);
    }
    for (const [file, owner] of this.tempIndex) {
      if (owner === scanId) this.tempIndex.delete(file);
    }
  }

  isCancelled(scanId?: string): boolean {
    if (!scanId) return false;
    return this.controllers.get(scanId)?.signal.aborted === true;
  }

  /**
   * Existe execução ativa deste scan nesta instância? Só consulta o mapa —
   * ao contrário de `cancel()`, NÃO cria um AbortController fantasma.
   * Usado pelo cancel/reconciliação para detectar scans órfãos (sem worker).
   */
  isExecuting(scanId: string): boolean {
    return this.controllers.has(scanId);
  }

  throwIfCancelled(scanId?: string): void {
    if (this.isCancelled(scanId)) throw new ScanCancelledError(scanId);
  }

  /**
   * Ponto único de cancelamento: aborta o AbortController e mata (SIGTERM,
   * SIGKILL após a gracia) todos os processos filhos rastreados do scan.
   */
  cancel(scanId: string): void {
    const controller = this.register(scanId);
    if (!controller.signal.aborted) controller.abort();

    const children = this.processes.get(scanId);
    if (children && children.size > 0) {
      for (const child of children) this.killWithGrace(scanId, child);
      this.logger.warn(
        `Cancelamento do scan ${scanId}: ${children.size} processo(s) recebendo SIGTERM`,
      );
    } else {
      this.logger.warn(
        `Cancelamento do scan ${scanId}: nenhum processo filho ativo no momento`,
      );
    }

    this.deleteTempFiles(scanId);
  }

  trackProcess(scanId: string, child: ChildProcess): void {
    const set = this.processes.get(scanId) ?? new Set<ChildProcess>();
    set.add(child);
    this.processes.set(scanId, set);

    child.once('close', () => {
      set.delete(child);
    });

    // Corrida: cancelamento pode ter chegado entre o check e o track.
    if (this.isCancelled(scanId)) this.killWithGrace(scanId, child);
  }

  trackTempFile(scanId: string, filePath: string): void {
    const set = this.tempFiles.get(scanId) ?? new Set<string>();
    set.add(filePath);
    this.tempFiles.set(scanId, set);
    this.tempIndex.set(filePath, scanId);

    if (this.isCancelled(scanId)) void this.deleteFile(filePath);
  }

  untrackTempFile(filePath: string): void {
    const owner = this.tempIndex.get(filePath);
    if (!owner) return;
    this.tempIndex.delete(filePath);
    this.tempFiles.get(owner)?.delete(filePath);
  }

  private deleteTempFiles(scanId: string): void {
    const files = this.tempFiles.get(scanId);
    if (!files) return;
    for (const file of files) void this.deleteFile(file);
    this.tempFiles.delete(scanId);
    for (const [path, owner] of this.tempIndex) {
      if (owner === scanId) this.tempIndex.delete(path);
    }
  }

  private async deleteFile(filePath: string): Promise<void> {
    try {
      await fs.unlink(filePath);
    } catch {
      // arquivo já removido — nada a fazer
      return;
    }
    const owner = this.tempIndex.get(filePath);
    if (owner) {
      this.tempIndex.delete(filePath);
      this.tempFiles.get(owner)?.delete(filePath);
    }
  }

  private killWithGrace(scanId: string, child: ChildProcess): void {
    if (this.hasExited(child)) return;

    this.signal(child, 'SIGTERM');

    const timer = setTimeout(() => {
      if (this.hasExited(child)) return;
      this.signal(child, 'SIGKILL');
      this.logger.warn(
        `Scan ${scanId}: processo pid=${child.pid} não respondeu ao SIGTERM — SIGKILL enviado`,
      );
    }, this.killGraceMs);
    timer.unref?.();

    const timers = this.killTimers.get(scanId) ?? [];
    timers.push(timer);
    this.killTimers.set(scanId, timers);
  }

  /**
   * Manda o sinal para o grupo de processos do filho (spawn feito com
   * detached: true) — mata também qualquer neto — e cai para o pid simples
   * como fallback.
   */
  private signal(child: ChildProcess, signal: NodeJS.Signals): void {
    if (this.hasExited(child)) return;
    try {
      if (child.pid) {
        try {
          process.kill(-child.pid, signal);
          return;
        } catch {
          // sem grupo (ex.: spawn antigo) — tenta o pid direto
        }
      }
      child.kill(signal);
    } catch {
      // processo já morreu — ignorar
    }
  }

  private hasExited(child: ChildProcess): boolean {
    return child.exitCode !== null || child.signalCode !== null;
  }
}
