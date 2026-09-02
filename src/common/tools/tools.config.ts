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
    httpx: 30_000,
  },
  interToolDelayMs: 250,
  geminiRatePerMinute: 20,
  geminiModel: 'gemini-2.0-flash',
  geminiCacheTtlMs: 10 * 60_000,
} as const;
