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

> **Estado do projeto:** release **`v0.1.0`** pronta para uso desktop (Linux, Windows e macOS via GitHub Actions). Todas as camadas principais estão implementadas, testadas e validadas no navegador e workspace Rust.

---

## Arquitetura Modular

O **GrandoJ-IDEA** separa o núcleo de alta performance em **Rust** da interface leve em **React + TypeScript + CodeMirror 6**, empacotados via **Tauri v2** (usando o WebView nativo do sistema operacional em vez de embarcar um Chromium inteiro):

| Camada / Crate | Tecnologia | Responsabilidade |
| --- | --- | --- |
| `crates/grandoj-core` | Rust | Configurações da IDE, perfis de atalho (IntelliJ/Vim/Híbrido), 5 temas OpenIDEA e metadados de workspace |
| `crates/grandoj-vfs` | Rust (`ignore`) | Árvore de arquivos respeitando `.gitignore`, stamp watcher leve, Find Usages, Rename, TODO scanner e máscara `.env` |
| `crates/grandoj-git` | Rust | Status, diff colorido, VCS gutter por linha (`-U0`), stage/unstage, discard, stash, fetch/pull/push, commit, branches e log recente |
| `crates/grandoj-terminal` | Rust (`tokio` + `portable-pty`) | Sessões PTY interativas (`@xterm/xterm`), descoberta de tarefas e Test Runner integrado |
| `crates/grandoj-lsp` | Rust (`serde_json`) | Gerenciador LSP persistente (`didOpen`/`didChange`), autocomplete, diagnósticos, hover inline e Go-to-Definition (`F12`) |
| `crates/grandoj-dap` | Rust (`serde_json`) | Depurador Debug Adapter Protocol (`codelldb`, `debugpy`, `dlv`, `netcoredbg`), breakpoints e `.grandoj/launch.json` |
| `crates/grandoj-http` | Rust (`reqwest`) | Parser `.http` e cliente HTTP assíncrono com formatação automática de JSON |
| `crates/grandoj-db` | Rust (`rusqlite` bundled) | Cliente SQLite integrado para listar tabelas, schemas e executar consultas SQL |
| `crates/grandoj-ai` | Rust (`reqwest` + `sha2`) | **CreatingJ AI** com login **OAuth PKCE S256**, refresh token, `/api/v1` SSE e redação de segredos |
| `src-tauri/` | Tauri v2 + Rust | Ponte desktop nativa (IPC), Workspace Trust, diálogos nativos de pasta e empacotamento multiplataforma |
| `src/` | React 19 + TypeScript + CodeMirror 6 | Visual **OpenIDEA Islands** (5 temas), Split Editor, Code Vision, Sticky Scroll, Bookmarks, Structure, Problemas e CreatingJ AI Diff Apply |

---

## Roadmap por Etapas

- [x] **Etapa 1 — Núcleo e Workspace (`grandoj-core`)**: estrutura do workspace Rust, configurações atômicas, Modo Lite, perfis de atalhos e `WorkspaceTrustStore`.
- [x] **Etapa 2 — VFS e Busca (`grandoj-vfs`)**: árvore de diretórios rápida respeitando `.gitignore`, CRUD seguro, busca no projeto e máscara de `.env`.
- [x] **Etapa 3 — Shell Desktop (`src-tauri`)**: comandos Tauri tipados, diálogo nativo de pasta (`tauri-plugin-dialog`) e ponte nativa para o WebView.
- [x] **Etapa 4 — Interface Base & Visual Islands (`src/`)**: layout JetBrains Islands Dark & Light, Split Editor lado a lado, CodeMirror 6 com modo Vim e múltiplas linguagens, Busca Universal (`Ctrl+K`) e Configurações (`Ctrl+,`).
- [x] **Etapa 5 — Git Integrado (`grandoj-git`)**: status por arquivo, diff colorido, stage/unstage, discard, stash, fetch/pull/push, commit, branches e log recente.
- [x] **Etapa 6 — Terminal PTY, Tarefas & Test Runner (`grandoj-terminal`)**: terminal interativo via `portable-pty` + `@xterm/xterm` (`Alt+F12`), descoberta de tarefas e painel Test Runner.
- [x] **Etapa 7 — LSP Persistente & Inteligência de Código (`grandoj-lsp`)**: sessões stdio persistentes sem download automático, autocomplete, diagnósticos em tempo real, hover, outline e `F12` Go-to-Definition.
- [x] **Etapa 8 — HTTP Client, SQLite & Depurador DAP (`grandoj-http`, `grandoj-db`, `grandoj-dap`)**: cliente `.http`, navegador SQLite embutido e depurador DAP com breakpoints clicáveis, call stack e variáveis.
- [x] **Etapa 9 — Integração CreatingJ AI PKCE & Diff Apply (`grandoj-ai`)**: autenticação OAuth PKCE loopback (`127.0.0.1`), renovação automática de token, stream SSE `/api/v1`, proteção contra vazamento de segredos e preview de diff + aplicação no arquivo ativo.
- [x] **Etapa 10 — Produtividade & Ergonomia Islands (`src/` + `grandoj-core`)**: barra lateral redimensionável e recolhível (`Ctrl+B` / `Alt+1`), `Shift+Shift` (Search Everywhere), `Ctrl+G` / `:linha`, busca/substituição (`Ctrl+F` / `Ctrl+H`), code folding, reabertura de aba (`Ctrl+Shift+T`), seletor Run/Debug na toolbar e switcher de **Projetos Recentes**.
- [x] **Etapa 11 — Paridade OpenIDEA (`v0.1.0`)**: 5 temas completos (Islands Dark/Light, High Contrast, Solarized Dark/Light), calha compacta com breakpoints inline + VCS Diff Gutter, Code Vision (`X usos`), Hover LSP inline, Find Usages (`Alt+F7`), TODO scanner, Problemas (`Alt+6`), Structure (`Alt+7`), Rename Symbol (`Shift+F6`), Bookmarks (`F11` / `Shift+F11`), guias de indentação, Sticky Scroll e auto-refresh leve do workspace.
- [x] **Etapa 12 — Paridade CreatingJ AI com GrandoJ-TUI**: URL padrão `https://api-creatingj.jgnx.com.br`, login por Email+Senha + Logout + PKCE, consentimento explícito v3, modos (`Padrão`/`Edu`/`Arquiteto`), roteamento (`Auto`/`Rápido`/`Qualidade`/`Privado`), cota `/usage/me`, projetos associados (`projectId` RAG), seletor `@`, anexos de texto/documentos/prints (`Ctrl+V`) com proteção forte de segredos, comandos `/`, streaming SSE em tempo real com cancelamento, preview de edição por hunk (`Aceitar`/`Rejeitar hunk`) e agente com executor local seguro e evidências.
- [x] **Etapa 13 — Paridade Visual & Editor OpenIDEA**: ícones SVG coloridos por tipo de arquivo (árvore, abas, breadcrumbs e Search Everywhere), avatar gradiente do workspace, ilhas unificadas com breadcrumbs e símbolo ativo clicável, **Inlay Hints** inline (`textDocument/inlayHint` LSP + heurística local), gutter clicável **`▷`** para rodar testes/entrypoints, **Quick Fixes & Intenções (`Alt+Enter` + lâmpada)** integrados ao LSP e à CreatingJ AI, **Fold Preview** no hover, **Comparador Diff Visual lado a lado**, **Histórico do Clipboard (`Ctrl+Shift+V`)** e expansão para **30+ linguagens** / **21 servidores LSP** detectados no `PATH`.

---

## Atalhos Principais

| Atalho | Ação |
| --- | --- |
| `Shift+Shift` / `Ctrl+K` | Search Everywhere, arquivos, `@símbolo`, ações rápidas (`↑`/`↓` + `Enter`) e `:linha` |
| `Ctrl+Shift+O` | Ir para símbolo (`@símbolo`) no arquivo ativo |
| `Alt+Enter` | Quick Fixes, Intenções locais, Code Actions LSP e ajuda contextual da CreatingJ AI |
| `Ctrl+Shift+V` | Abrir Histórico do Clipboard com busca e pré-visualização |
| `Ctrl+G` | Ir para linha no arquivo ativo |
| `Ctrl+F` / `Ctrl+H` | Buscar e substituir no editor |
| `Ctrl+Shift+F` | Busca global no workspace |
| `Ctrl+B` / `Alt+1` | Ocultar/mostrar barra lateral ou alternar painel Projeto |
| `Ctrl+Shift+Z` | Alternar Modo Foco / Zen (oculta rail, painéis e dock e restaura ao sair) |
| `Alt+←` / `Alt+→` | Alternar entre abas abertas |
| `Alt+W` / `Ctrl+Shift+T` | Fechar aba ativa ou reabrir última aba fechada (clique do meio fecha) |
| `F9` | Alternar breakpoint na linha atual (ou clique no número da linha) |
| `F11` / `Shift+F11` | Alternar bookmark na linha atual ou abrir painel Bookmarks |
| `F12` | Go-to-Definition via servidor LSP conectado |
| `Alt+F7` | Find Usages (encontrar usos do símbolo sob o cursor no workspace) |
| `Shift+F6` | Rename Symbol (renomear símbolo por palavra inteira no workspace) |
| `Alt+6` | Abrir dock de Problemas (erros e avisos nos arquivos abertos) |
| `Alt+7` | Abrir painel Structure (símbolos e funções do arquivo ativo) |
| `Alt+F12` | Alternar dock do Terminal PTY, Tarefas e Test Runner |
| `Ctrl+,` | Abrir Configurações (Tema, Inlay Hints, Keymap Vim/IntelliJ, Modo Lite) |

---

## Início Rápido (Desenvolvimento Local)

### Pré-requisitos

- **Rust** (`rustup` / `cargo` 1.85+)
- **Node.js** 22+ e **pnpm**

### 1. Instalar dependências do frontend

```bash
pnpm install
```

### 2. Rodar testes completos do workspace Rust e frontend

```bash
cargo test --workspace
pnpm test
pnpm build
```

### 3. Rodar a interface web em modo desenvolvimento

```bash
pnpm dev
```

### 4. Rodar ou empacotar o app desktop com Tauri (Linux, Windows e macOS via GitHub Actions)

```bash
pnpm tauri dev
pnpm tauri build
```
