import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { spawn } from 'child_process';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { TOOL_DEFAULTS } from './tools.config';
import { ScanCancellationService } from '../cancellation/scan-cancellation.service';

export interface ToolRunOptions {
  binary: string;
  args: string[];
  timeoutMs?: number;
  cwd?: string;
  env?: Record<string, string>;
  maxBuffer?: number;
}

export interface ToolRunResult {
  available: boolean;
  stdout: string;
  stderr: string;
  exitCode: number | null;
  durationMs: number;
  timedOut: boolean;
}

@Injectable()
export class ToolRunnerService {
  private readonly logger = new Logger(ToolRunnerService.name);
  private readonly availability = new Map<string, Promise<boolean>>();
  private queue: Promise<void> = Promise.resolve();

  constructor(
    private readonly config: ConfigService,
    private readonly cancellation: ScanCancellationService,
  ) {}

  get scanMode(): 'normal' | 'lab' {
    const mode = this.config.get<string>('SCAN_MODE') || 'normal';
    return mode === 'lab' ? 'lab' : 'normal';
  }

  getBin(envKey: string, fallback: string): string {
    return this.config.get<string>(envKey) || fallback;
  }

  getTimeoutMs(envKey: string, fallbackMs: number): number {
    const raw = this.config.get<string>(envKey);
    const parsed = raw ? parseInt(raw, 10) : NaN;
    return Number.isFinite(parsed) && parsed > 0 ? parsed * 1000 : fallbackMs;
  }

  getConcurrency(envKey: string, fallback: number): number {
    const raw = this.config.get<string>(envKey);
    const parsed = raw ? parseInt(raw, 10) : NaN;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
  }

  /** Lê uma env string; vazia/ausente usa o fallback. */
  getString(envKey: string, fallback: string): string {
    const raw = this.config.get<string>(envKey);
    return raw === undefined || raw === null || raw === '' ? fallback : raw;
  }

  /**
   * Teto de bytes de stdout/stderr mantidos em memória por execução
   * (TOOL_MAX_OUTPUT_BYTES, em bytes). Padrão: TOOL_DEFAULTS.maxOutputBytes.
   */
  getMaxOutputBytes(): number {
    const raw = this.config.get<string>('TOOL_MAX_OUTPUT_BYTES');
    const parsed = raw ? parseInt(raw, 10) : NaN;
    return Number.isFinite(parsed) && parsed > 0
      ? parsed
      : TOOL_DEFAULTS.maxOutputBytes;
  }

  /** Manda sinal para o grupo do processo (fallback: o próprio PID). */
  private killProcessGroup(
    pid: number | undefined,
    signal: NodeJS.Signals,
  ): void {
    if (!pid) return;
    try {
      process.kill(-pid, signal);
    } catch {
      try {
        process.kill(pid, signal);
      } catch {
        // Processo já finalizado — nada a fazer.
      }
    }
  }

  isToolEnabled(envKey: string, defaultEnabled: boolean): boolean {
    const raw = this.config.get<string>(envKey);
    if (raw === undefined || raw === null || raw === '') return defaultEnabled;
    return raw === 'true' || raw === '1';
  }

  /**
   * Nice level aplicado aos processos dos scanners (quanto maior, menor a
   * prioridade). Padrão 10; 0 desativa o nice.
   */
  getNiceLevel(): number {
    const raw = this.config.get<string>('NICE_LEVEL');
    if (raw === undefined || raw === null || raw === '') return 10;
    const parsed = parseInt(raw, 10);
    if (!Number.isFinite(parsed) || parsed < 0) return 10;
    return Math.min(parsed, 19);
  }

  isCancelled(scanId?: string): boolean {
    return this.cancellation.isCancelled(scanId);
  }

  getSeclistsDir(): string {
    return this.config.get<string>('SECLISTS_DIR') || TOOL_DEFAULTS.seclistsDir;
  }

  getFallbackWordlist(): string {
    return (
      this.config.get<string>('FALLBACK_WORDLIST') ||
      TOOL_DEFAULTS.fallbackWordlist
    );
  }

  async getWordlist(): Promise<string> {
    const isLab = this.scanMode === 'lab';
    const custom = this.config.get<string>(
      isLab ? 'FFUF_WORDLIST_LAB' : 'FFUF_WORDLIST',
    );
    if (custom) return custom;

    const wordlistPath = this.config.get<string>('WORDLIST_PATH');
    if (wordlistPath) return wordlistPath;

    const seclists = this.getSeclistsDir();
    const candidate = path.join(
      seclists,
      isLab ? TOOL_DEFAULTS.wordlistLab : TOOL_DEFAULTS.wordlist,
    );

    if (await this.fileExists(candidate)) return candidate;

    const fallback = this.getFallbackWordlist();
    this.logger.warn(
      `Wordlist do SecLists não encontrada em ${candidate} — usando fallback embutida: ${fallback}. ` +
        'Monte o volume /wordlist (backend/wordlist/) para um fuzzing completo.',
    );
    return fallback;
  }

  isAvailable(binary: string): Promise<boolean> {
    let cached = this.availability.get(binary);
    if (!cached) {
      cached = this.checkAvailability(binary).catch(() => false);
      this.availability.set(binary, cached);
    }
    return cached;
  }

  async fileExists(filePath: string): Promise<boolean> {
    try {
      await fs.access(filePath);
      return true;
    } catch {
      return false;
    }
  }

  tmpPath(prefix: string, scanId?: string): string {
    const filePath = path.join(os.tmpdir(), `${prefix}-${randomUUID()}`);
    if (scanId) this.cancellation.trackTempFile(scanId, filePath);
    return filePath;
  }

  /** Registra um arquivo derivado (ex.: `${base}.json`) para limpeza no cancel. */
  trackTempFile(scanId: string | undefined, filePath: string): void {
    if (scanId) this.cancellation.trackTempFile(scanId, filePath);
  }

  async readJsonFile(filePath: string): Promise<unknown> {
    try {
      const raw = await fs.readFile(filePath, 'utf-8');
      return JSON.parse(raw);
    } catch (error) {
      this.logger.warn(
        `Failed to read JSON file ${filePath}: ${(error as Error).message}`,
      );
      return null;
    }
  }

  async removeFile(filePath: string): Promise<void> {
    this.cancellation.untrackTempFile(filePath);
    try {
      await fs.unlink(filePath);
    } catch {
      // Already gone — nothing to do
    }
  }

  run(options: ToolRunOptions, scanId?: string): Promise<ToolRunResult> {
    const interToolDelayMs = parseInt(
      this.config.get<string>('TOOL_DELAY_MS') ||
        String(TOOL_DEFAULTS.interToolDelayMs),
      10,
    );

    const result = this.queue.then(() => this.execute(options, scanId));
    this.queue = result.then(
      () => new Promise<void>((r) => setTimeout(r, interToolDelayMs)),
      () => new Promise<void>((r) => setTimeout(r, interToolDelayMs)),
    );
    return result;
  }

  private async execute(
    options: ToolRunOptions,
    scanId?: string,
  ): Promise<ToolRunResult> {
    const start = Date.now();

    // Scan cancelado enquanto o tool esperava na fila interna: não spawna.
    if (scanId && this.cancellation.isCancelled(scanId)) {
      this.logger.warn(
        `Execução de ${options.binary} pulada: scan ${scanId} cancelado`,
      );
      return {
        available: true,
        stdout: '',
        stderr: 'scan cancelado antes da execução',
        exitCode: null,
        durationMs: 0,
        timedOut: false,
      };
    }

    const available = await this.isAvailable(options.binary);
    if (!available) {
      this.logger.warn(`Tool not available: ${options.binary} — skipping`);
      return {
        available: false,
        stdout: '',
        stderr: '',
        exitCode: null,
        durationMs: 0,
        timedOut: false,
      };
    }

    const timeoutMs = options.timeoutMs ?? 60_000;
    const maxBuffer = options.maxBuffer ?? this.getMaxOutputBytes();

    // Prioridade baixa para não starvar a API (nice, quando disponível).
    let command = options.binary;
    let args = options.args;
    const niceLevel = this.getNiceLevel();
    if (niceLevel > 0 && (await this.isAvailable('nice'))) {
      command = 'nice';
      args = ['-n', String(niceLevel), options.binary, ...options.args];
    }

    return new Promise<ToolRunResult>((resolve) => {
      let stdout = '';
      let stderr = '';
      let settled = false;

      const child = spawn(command, args, {
        cwd: options.cwd,
        env: { ...process.env, ...options.env },
        stdio: ['ignore', 'pipe', 'pipe'],
        // Grupo de processos próprio: cancelamento mata a árvore inteira
        // com process.kill(-pid, ...), sem deixar órfãos.
        detached: true,
      });

      if (scanId) this.cancellation.trackProcess(scanId, child);

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        // Timeout encerra o GRUPO (spawn é detached): SIGTERM para dar
        // chance de finalizar e, 2s depois, SIGKILL no grupo inteiro —
        // sem deixar filhos órfãos/zumbis.
        this.killProcessGroup(child.pid, 'SIGTERM');
        const killTimer = setTimeout(
          () => this.killProcessGroup(child.pid, 'SIGKILL'),
          2_000,
        );
        killTimer.unref?.();
        resolve({
          available: true,
          stdout,
          stderr,
          exitCode: null,
          durationMs: Date.now() - start,
          timedOut: true,
        });
      }, timeoutMs);

      // Truncamento em TOOL_MAX_OUTPUT_BYTES: mantém os primeiros bytes
      // (JSONL/linhas iniciadas continuam úteis) e descarta o resto, em vez
      // de matar a ferramenta por buffer estourado.
      let truncated = false;
      const onData = (chunk: Buffer, buffer: string) => {
        if (buffer.length >= maxBuffer) return buffer;
        const next = buffer + chunk.toString('utf-8');
        if (next.length <= maxBuffer) return next;
        if (!truncated) {
          truncated = true;
          this.logger.warn(
            `Saída de ${options.binary} truncada em ${maxBuffer} bytes ` +
              '(TOOL_MAX_OUTPUT_BYTES) — conteúdo após o teto descartado',
          );
        }
        return next.slice(0, maxBuffer);
      };

      child.stdout?.on('data', (chunk: Buffer) => {
        stdout = onData(chunk, stdout);
      });
      child.stderr?.on('data', (chunk: Buffer) => {
        stderr = onData(chunk, stderr);
      });

      child.on('error', (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({
          available: true,
          stdout,
          stderr: `${err.message}\n${stderr}`,
          exitCode: null,
          durationMs: Date.now() - start,
          timedOut: false,
        });
      });

      child.on('close', (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({
          available: true,
          stdout,
          stderr,
          exitCode: code,
          durationMs: Date.now() - start,
          timedOut: false,
        });
      });
    });
  }

  private checkAvailability(binary: string): Promise<boolean> {
    return new Promise((resolve) => {
      if (binary.includes('/')) {
        fs.access(binary, fs.constants.X_OK)
          .then(() => resolve(true))
          .catch(() => resolve(false));
        return;
      }

      const child = spawn('which', [binary], {
        stdio: ['ignore', 'ignore', 'ignore'],
      });
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        resolve(false);
      }, 3000);

      child.on('close', (code) => {
        clearTimeout(timer);
        resolve(code === 0);
      });
      child.on('error', () => {
        clearTimeout(timer);
        resolve(false);
      });
    });
  }
}
