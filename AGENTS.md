# AGENTS.md — GrandoJ-IDEA

Instruções permanentes do projeto **GrandoJ-IDEA** (`https://github.com/jvpgjava/GrandoJ-IDEA`).

## Regras de Autoria Git

- Todos os commits, branches e PRs devem usar exclusivamente a autoria de **João Vitor Prestes Grando** (`<jjdevv05@gmail.com>` / usuário GitHub `jvpgjava`).
- Nunca commitar como `Antigravity` nem incluir trailers `Co-authored-by`.

## Arquitetura do Monorepo

- `crates/grandoj-core` — Configurações (`IdeSettings`, `KeymapProfile`, `IdeTheme`, `lite_mode`, `mask_env_values`), persistência JSON atômica e `WorkspaceTrustStore`.
- `crates/grandoj-vfs` — Árvore de arquivos respeitando `.gitignore`, CRUD seguro (`create_file`, `create_dir`, `rename_path`, `delete_path`), busca no projeto e máscara de `.env`.
- `crates/grandoj-git` — Status, diff, stage/unstage, commit, troca de branches e log recente.
- `crates/grandoj-terminal` — Descoberta automática de tarefas e executor assíncrono com timeout.
- `crates/grandoj-lsp` — Detecção local de servidores LSP sem download silencioso, framing JSON-RPC (`Content-Length`), diagnósticos rápidos e hover stdio.
- `crates/grandoj-http` — Parser `.http` e cliente HTTP assíncrono (`reqwest`).
- `crates/grandoj-db` — Cliente SQLite integrado (`rusqlite` bundled) para listar tabelas, inspecionar schemas e executar consultas SQL.
- `crates/grandoj-ai` — Cliente da API `/api/v1` e stream SSE do **CreatingJ AI** com validação HTTPS e redação de segredos.
- `src-tauri/` — Shell desktop Tauri v2 e comandos IPC.
- `src/` — Frontend React 19 + TypeScript + CodeMirror 6.

## Validação

```bash
cargo test --workspace
pnpm test
pnpm build
```
