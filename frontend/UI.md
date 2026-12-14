# 🦆 QuackSec — Interface Web

[![Next.js](https://img.shields.io/badge/Next.js-16-black?style=for-the-badge&logo=next.js)](https://nextjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-blue?style=for-the-badge&logo=typescript)](https://www.typescriptlang.org/)
[![TailwindCSS](https://img.shields.io/badge/TailwindCSS-4-06B6D4?style=for-the-badge&logo=tailwindcss)](https://tailwindcss.com/)
[![React](https://img.shields.io/badge/React-19-61DAFB?style=for-the-badge&logo=react)](https://react.dev/)

A interface web oficial do **QuackSec** — plataforma de **Application Security Posture Management (ASPM)** e **DevSecOps** para o fluxo de entrega. Desenvolvida com Next.js 16 (App Router), oferece uma experiência de usuário moderna, fluida e responsiva para monitoramento de segurança, triagem de vulnerabilidades, visualização de métricas de risco e correção assistida por Inteligência Artificial.

---

## 🎨 Identidade visual

- **Design system baseado em tokens**: cores definidas em OKLCH em `src/app/globals.css`, com temas claro e escuro completos.
- **Verde como cor primária**: transmite segurança e estabilidade sem competir com os estados de severidade (crítico, alto, médio, baixo).
- **Tipografia**: `Fraunces` para títulos, `Inter` para a interface e `JetBrains Mono` para dados técnicos, evidências e código.
- **Componentes**: Radix UI / shadcn/ui, com cantos arredondados (`--radius: 0.75rem`), contraste consistente e foco visível.
- **Movimento**: animações com Framer Motion e scroll suave com Lenis, sempre discretas e funcionais.
- **Linguagem visual operacional**: hierarquia clara para severidade, status, evidência e ações de correção.

---

## 📸 Principais Recursos da UI

- **Dashboard Executivo e Operacional**:
  - Métricas de risco global da organização e pontuação de saúde de segurança (Security Score).
  - Gráficos interativos de severidade (Crítico, Alto, Médio, Baixo).
  - Resumo de vulnerabilidades ativas, pendentes de correção e resolvidas.
- **Gestão & Orquestração de Scans**:
  - Disparo manual e acompanhamento de varreduras em tempo real.
  - Logs detalhados de execução para diagnóstico técnico.
- **Painel Interativo de Vulnerabilidades**:
  - Filtros dinâmicos por severidade, projeto, status do ciclo de vida e ferramenta detectora.
  - Modal de detalhes técnicos com evidência, causa-raiz, impacto e recomendação de correção.
  - **Correção assistida (Auto-Fix)**: snippets de código prontos para aplicar no framework/servidor do projeto.
- **Internacionalização Native (i18n)**:
  - Suporte completo aos idiomas **Português (PT-BR)** e **Inglês (EN)** via `next-intl`.
- **Tema Claro / Escuro (Dark Mode)**:
  - Design ajustável às preferências visuais do usuário.

---

## 🛠️ Stack Tecnológica

- **Framework**: [Next.js 16](https://nextjs.org/) (App Router)
- **Linguagem**: [TypeScript](https://www.typescriptlang.org/)
- **UI**: [React 19](https://react.dev/)
- **Estilização**: [Tailwind CSS 4](https://tailwindcss.com/) com design system baseado em tokens
- **Componentes**: Radix UI / Shadcn UI
- **Ícones**: [Lucide React](https://lucide.dev/)
- **Internacionalização**: [`next-intl`](https://next-intl-docs.vercel.app/)
- **Gráficos**: [Recharts](https://recharts.org/)
- **Movimento**: Framer Motion + Lenis
- **Formulários**: React Hook Form com validação Zod
- **Notificações**: Sonner

---

## 📁 Estrutura do Projeto

```
frontend/
├── src/
│   ├── app/
│   │   └── [locale]/             # Rotas internacionalizadas (/pt-BR, /en)
│   │       ├── dashboard/        # Painel de estatísticas e gráficos
│   │       ├── docs/             # Documentação da plataforma
│   │       ├── domains/          # Cadastro e verificação de domínios
│   │       ├── scans/            # Execução e histórico de scans
│   │       ├── vulnerabilidades/ # Lista, filtros e planos de correção
│   │       ├── profile/          # Perfil e segurança da conta
│   │       ├── login/            # Autenticação
│   │       ├── register/         # Cadastro
│   │       └── verify-email/     # Verificação de e-mail
│   ├── components/
│   │   ├── layout/               # Navbar, footer e navegação
│   │   ├── ui/                   # Componentes base (shadcn/UI)
│   │   ├── vulnerabilities/      # Cards, filtros e resumos de vulnerabilidades
│   │   ├── providers/            # Tema, autenticação e scroll
│   │   └── email/                # Avisos de verificação de e-mail
│   ├── i18n/
│   │   ├── messages/             # Traduções (en.json, pt-BR.json)
│   │   └── config.ts             # Idiomas suportados e roteamento
│   └── lib/                      # Cliente de API, utilitários e configurações
├── public/                       # Ativos estáticos
├── package.json
└── next.config.ts
```

---

## 🚀 Como Executar Localmente

### Pré-requisitos

- **Node.js**: v22 ou superior
- **npm** ou **yarn** / **pnpm**
- Instância da API backend (`quackback`) em execução

### Step-by-Step

1. **Instale as dependências**:
   ```bash
   npm install
   ```

2. **Configure as Variáveis de Ambiente**:
   Crie um arquivo `.env.local` na raiz da pasta `frontend`:
   ```env
   NEXT_PUBLIC_API_URL=http://localhost:3001
   ```

3. **Inicie o servidor de desenvolvimento**:
   ```bash
   npm run dev
   ```

4. **Acesse no navegador**:
   Abra [http://localhost:3000](http://localhost:3000)

---

## 📜 Scripts Disponíveis

| Comando | Descrição |
| :--- | :--- |
| `npm run dev` | Inicia o servidor Next.js em modo de desenvolvimento com hot-reload |
| `npm run build` | Compila o projeto para produção otimizando assets |
| `npm run start` | Inicia o servidor em modo de produção (após o build) |
| `npm run lint` | Executa o ESLint para verificar padrões e problemas no código |

---

## 📄 Licença

Este repositório faz parte da suíte **QuackSec**. Uso interno e comercial sujeito aos termos de licença da plataforma.
