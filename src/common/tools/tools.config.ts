export type ScanMode = 'normal' | 'lab';

export const TOOL_DEFAULTS = {
  ffufBin: 'ffuf',
  nucleiBin: 'nuclei',
  httpxBin: 'httpx',
  niktoBin: 'nikto',
  testsslBin: '/opt/testssl/testssl.sh',
  // Wordlists ficam em /wordlist (volume montado de backend/wordlist/).
  seclistsDir: '/wordlist',
  wordlist: 'quickhits.txt',
  wordlistLab: 'raft-medium-directories.txt',
  // Wordlist mínima embutida na imagem (fallback caso o volume não esteja montado)
  fallbackWordlist: '/opt/wordlists/fallback.txt',
  timeoutsMs: {
    ffuf: 360_000,
    nuclei: 360_000,
    nikto: 300_000,
    testssl: 240_000,
    // httpx com GOMEMLIMIT+GOGC ativos é ~1.5x mais lento (~30s isolado,
    // mais sob competição de CPU); 60s cabe no --cpus 0.1 do Render free.
    httpx: 60_000,
  },
  // Teto de stdout/stderr acumulado em memória por ferramenta
  // (TOOL_MAX_OUTPUT_BYTES sobrescreve).
  maxOutputBytes: 16 * 1024 * 1024,
  // Limites de memória do processo httpx (Go): soft limit do GC e agressividade.
  httpxGomeMlimit: '160MiB',
  httpxGogc: '75',
  // Limite de bytes do corpo lido/salvo pelo httpx (default dele é 50MB).
  httpxResponseBytes: 65_536,
  interToolDelayMs: 250,
  geminiRatePerMinute: 20,
  geminiModel: 'gemini-2.0-flash',
  geminiCacheTtlMs: 10 * 60_000,
} as const;
