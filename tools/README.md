# Ferramentas versionadas (ffuf, httpx, Nuclei)

Binários compilados das releases oficiais no GitHub, versionados no repositório.
O Dockerfile apenas faz `COPY` deles — **sem `go install` e sem download no build**
(builds rápidos, previsíveis e sem risco de travar em redes instáveis).

| Ferramenta | Versão pinada | Origem |
|---|---|---|
| ffuf | v2.2.1 | https://github.com/ffuf/ffuf/releases |
| Nuclei | v3.11.1 | https://github.com/projectdiscovery/nuclei/releases |
| httpx | v1.10.0 | https://github.com/projectdiscovery/httpx/releases |

Arquitetura atual: **linux/amd64** (produção/CI). Binários foram verificados
por SHA-256 contra a checksum da própria release.

## Atualizar uma ferramenta (ação manual e intencional)

1. Baixe o binário da release desejada com o script (verifica checksum e extrai):
   ```bash
   sh backend/scripts/download-tools.sh                 # linux/amd64
   TOOLS_ARCH=arm64 sh backend/scripts/download-tools.sh # Apple Silicon (dev)
   ```
2. Verifique que os binários de `backend/tools/` executam:
   ```bash
   ./ffuf -V && ./nuclei -version && ./httpx -version
   ```
3. Se o time desenvolve em arquiteturas diferentes do servidor, rode o script
   na arquitetura alvo (CI `linux/amd64`) e commite — nunca um binário da
   arquitetura errada.
4. Atualize este README com a nova versão e faça commit dos binários.

> **Nuclei** depende também dos **templates** — esses NÃO ficam aqui (mudam com
> frequência): são baixados no primeiro boot do container e atualizados
> diariamente via cron (ver `Dockerfile` e `scripts/update-nuclei-templates.sh`).