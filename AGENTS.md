# AGENTS.md — GrandoJ-IDEA

Instruções permanentes do projeto **GrandoJ-IDEA** (`https://github.com/jvpgjava/GrandoJ-IDEA`).

## Regras de Autoria Git

- Todos os commits, branches e PRs devem usar exclusivamente a autoria de **João Vitor Prestes Grando** (`<jjdevv05@gmail.com>` / usuário GitHub `jvpgjava`).
- Nunca commitar como `Antigravity` nem incluir trailers `Co-authored-by`.

## Arquitetura do Monorepo

- `crates/grandoj-core` — Configurações (`IdeSettings`, `KeymapProfile`, `IdeTheme`, `lite_mode`, `mask_env_values`), persistência JSON atômica, `WorkspaceTrustStore` e `RecentWorkspacesStore`.
- `crates/grandoj-vfs` — Árvore de arquivos respeitando `.gitignore`, CRUD seguro (`create_file`, `create_dir`, `rename_path`, `delete_path`), busca no projeto e máscara de `.env`.
- `crates/grandoj-git` — Status, diff colorido, stage/unstage, discard, stash, fetch/pull/push, commit, branches e log recente.
- `crates/grandoj-terminal` — Sessões PTY (`portable-pty`), descoberta de tarefas e Test Runner (`discover_test_cases`).
- `crates/grandoj-lsp` — `LspSessionManager` stdio persistente sem download silencioso (`didOpen`/`didChange`), autocomplete, diagnósticos, hover, outline e Go-to-Definition (`F12`).
- `crates/grandoj-dap` — Depurador DAP (`codelldb`, `debugpy`, `dlv`, `netcoredbg`), breakpoints e `.grandoj/launch.json`.
- `crates/grandoj-http` — Parser `.http` e cliente HTTP assíncrono (`reqwest`).
- `crates/grandoj-db` — Cliente SQLite integrado (`rusqlite` bundled) para listar tabelas, inspecionar schemas e executar consultas SQL.
- `crates/grandoj-ai` — Cliente da API `/api/v1`, **OAuth PKCE S256**, refresh token e stream SSE do **CreatingJ AI** com validação HTTPS e redação de segredos.
- `src-tauri/` — Shell desktop Tauri v2, `tauri-plugin-dialog` e comandos IPC.
- `src/` — Frontend React 19 + TypeScript + CodeMirror 6 (Islands Dark/Light, Split Editor, busca/substituição, code folding, `@xterm/xterm`, DebugPanel, AI Diff Apply).

## Validação

```bash
cargo test --workspace
pnpm test
pnpm build
```
