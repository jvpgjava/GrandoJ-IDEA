<p align="center">
  <strong>GrandoJ-IDEA</strong><br />
  <em>IDE desktop leve, rápida e de baixo consumo de memória — escrita do zero em Rust, Tauri v2 e TypeScript.</em>
</p>

<p align="center">
  <img alt="Rust" src="https://img.shields.io/badge/Rust-Workspace-dea584?style=flat-square&logo=rust&logoColor=black" />
  <img alt="Tauri v2" src="https://img.shields.io/badge/Tauri-v2-24c8db?style=flat-square&logo=tauri&logoColor=white" />
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-React-3178c6?style=flat-square&logo=typescript&logoColor=white" />
  <img alt="CodeMirror 6" src="https://img.shields.io/badge/Editor-CodeMirror_6-d30707?style=flat-square" />
  <img alt="Licença Apache-2.0" src="https://img.shields.io/badge/License-Apache_2.0-green?style=flat-square" />
</p>

---

## Sobre o Projeto

IDEs tradicionais baseadas em JVM ou Electron costumam consumir gigabytes de RAM logo ao abrir um projeto médio, travando em máquinas mais modestas ou quando há vários serviços rodando em paralelo.

O **GrandoJ-IDEA** nasce como uma reescrita limpa e do zero de uma IDE desktop inspirada no fluxo do **IntelliJ IDEA** e na arquitetura modular do **OpenIDEA**, mas com foco total em **baixo consumo de memória**, **inicialização instantânea** e **identidade própria da família GrandoJ** (complementando o **GrandoJ-TUI** no terminal).

O projeto é criado e mantido por **João Vitor Prestes Grando**.

> **Estado do projeto:** em desenvolvimento ativo por etapas (`v0.1.0-dev`). Cada funcionalidade está sendo construída de forma incremental, testada e validada antes de avançar para a próxima fase.

---

## Arquitetura Modular

O **GrandoJ-IDEA** separa o núcleo de alta performance em **Rust** da interface leve em **React + TypeScript + CodeMirror 6**, empacotados via **Tauri v2** (usando o WebView nativo do sistema operacional em vez de embarcar um Chromium inteiro):

| Camada / Crate | Tecnologia | Responsabilidade |
| --- | --- | --- |
| `crates/grandoj-core` | Rust | Configurações da IDE, perfis de atalho (IntelliJ/Vim/Híbrido), temas e metadados de workspace |
| `crates/grandoj-vfs` | Rust (`ignore`) | Árvore de arquivos respeitando `.gitignore`, leitura/escrita segura e busca universal no projeto |
| `crates/grandoj-git` | Rust | Status, diff, stage/unstage, commit, troca de branches e histórico recente |
| `crates/grandoj-terminal` | Rust (`tokio`) | Descoberta automática de tarefas (Cargo, npm/pnpm, Maven, Gradle, Go, Make) e executor de comandos |
| `crates/grandoj-lsp` | Rust (`serde_json`) | Detecção de servidores LSP locais, framing JSON-RPC (`Content-Length`), diagnósticos rápidos e hover stdio |
| `crates/grandoj-http` | Rust (`reqwest`) | Parser `.http` e cliente HTTP assíncrono com formatação automática de JSON |
| `crates/grandoj-db` | Rust (`rusqlite` bundled) | Cliente SQLite integrado para listar tabelas, schemas e executar consultas SQL |
| `crates/grandoj-ai` | Rust (`reqwest`) | Integração com a API `/api/v1` e stream SSE do **CreatingJ AI** com redação de segredos |
| `src-tauri/` | Tauri v2 + Rust | Ponte desktop nativa (IPC), Workspace Trust persistente e empacotamento multiplataforma |
| `src/` | React 19 + TypeScript + CodeMirror 6 | Interface da IDE (explorador com CRUD, abas, Git, terminal, LSP, Cliente HTTP, Banco SQLite, CreatingJ AI, modo Vim, `Ctrl+K` e `Ctrl+,`) |

---

## Roadmap por Etapas

- [x] **Etapa 1 — Núcleo e Workspace (`grandoj-core`)**: estrutura do workspace Rust, configurações atômicas, Modo Lite, perfis de atalhos e `WorkspaceTrustStore`.
- [x] **Etapa 2 — VFS e Busca (`grandoj-vfs`)**: árvore de diretórios rápida respeitando `.gitignore`, CRUD seguro, busca no projeto e máscara de `.env`.
- [x] **Etapa 3 — Shell Desktop (`src-tauri`)**: comandos Tauri tipados e ponte nativa para o WebView.
- [x] **Etapa 4 — Interface Base da IDE (`src/`)**: layout estilo IntelliJ/GrandoJ, explorador clicável, editor CodeMirror 6 com abas, Busca Universal (`Ctrl+K`) e Configurações (`Ctrl+,`).
- [x] **Etapa 5 — Git Integrado (`grandoj-git`)**: status por arquivo, diff, stage/unstage, commit, troca de branches e log recente.
- [x] **Etapa 6 — Terminal Integrado e Tarefas (`grandoj-terminal`)**: múltiplas sessões no dock inferior (`Alt+F12`) e detecção automática de tarefas (Cargo, npm/pnpm, Maven, Gradle, Go, Python, Make).
- [x] **Etapa 7 — LSP e Inteligência de Código (`grandoj-lsp`)**: detecção de servidores LSP locais sem download automático, hover stdio, diagnósticos rápidos e outline leve.
- [x] **Etapa 8 — Integração com IA do CreatingJ (`grandoj-ai`)**: conexão configurável com `/api/v1` e stream SSE do CreatingJ, proteção contra vazamento de segredos e ações rápidas sobre o arquivo ativo.

---

## Início Rápido (Desenvolvimento Local)

### Pré-requisitos

- **Rust** (`rustup` / `cargo` 1.85+)
- **Node.js** 22+ e **pnpm**

### 1. Instalar dependências do frontend

```bash
pnpm install
```

### 2. Rodar testes do núcleo Rust

```bash
cargo test --workspace --exclude grandoj-idea-tauri
```

### 3. Rodar a interface web em modo desenvolvimento

```bash
pnpm dev
```

### 4. Rodar o app desktop com Tauri (requer bibliotecas WebKit/GTK no Linux)

```bash
pnpm tauri dev
```
