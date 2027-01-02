import { invoke } from "@tauri-apps/api/core";
import { open as openDialog } from "@tauri-apps/plugin-dialog";

export type KeymapProfile = "intellij" | "vim" | "hybrid";
export type IdeTheme =
  | "grandoj_dark"
  | "grandoj_light"
  | "grandoj_hc"
  | "solarized_dark"
  | "solarized_light";

export interface IdeSettings {
  keymap: KeymapProfile;
  theme: IdeTheme;
  font_size: number;
  tab_size: number;
  insert_spaces: boolean;
  show_line_numbers: boolean;
  word_wrap: boolean;
  auto_save: boolean;
  lite_mode: boolean;
  mask_env_values: boolean;
}

export interface WorkspaceInfo {
  name: string;
  root_path: string;
  trust_approved: boolean;
}

export interface FileEntry {
  path: string;
  name: string;
  is_dir: boolean;
  depth: number;
}

export interface FileContent {
  path: string;
  content: string;
  size_bytes: number;
}

export interface SearchMatch {
  path: string;
  line: number;
  preview: string;
}

export interface UsageMatch {
  path: string;
  line: number;
  col: number;
  preview: string;
}

export interface TodoItem {
  path: string;
  line: number;
  tag: string;
  text: string;
}

export interface RenameSymbolResult {
  old_name: string;
  new_name: string;
  files_updated: string[];
  replacements: number;
}

export interface GitChange {
  path: string;
  status_code: string;
  staged: boolean;
  unstaged: boolean;
  untracked: boolean;
}

export interface GitBranch {
  name: string;
  is_current: boolean;
}

export interface GitCommitEntry {
  hash: string;
  short_hash: string;
  author: string;
  date: string;
  subject: string;
}

export interface GitStatusSummary {
  is_repo: boolean;
  branch: string;
  ahead: number;
  behind: number;
  changes: GitChange[];
}

export interface GitLineMarker {
  line: number;
  kind: "added" | "modified" | "deleted";
}

export interface DiscoveredTask {
  id: string;
  label: string;
  source: string;
  program: string;
  args: string[];
}

export interface TestCaseSpec {
  id: string;
  name: string;
  file_path: string;
  line: number;
  framework: string;
  program: string;
  args: string[];
}

export interface CommandOutput {
  program: string;
  args: string[];
  exit_code: number;
  stdout: string;
  stderr: string;
  duration_ms: number;
  timed_out: boolean;
}

export interface LspServerStatus {
  id: string;
  language: string;
  command: string;
  available: boolean;
  install_hint: string;
}

export interface DocumentSymbolItem {
  name: string;
  kind: string;
  line: number;
}

export interface DiagnosticItem {
  path: string;
  line: number;
  col: number;
  severity: string;
  message: string;
  source: string;
}

export interface LspHoverResult {
  contents: string;
  source: string;
}

export interface LspCompletionItem {
  label: string;
  detail?: string | null;
  kind?: string | null;
  insert_text?: string | null;
}

export interface LspLocation {
  path: string;
  line: number;
  col: number;
}

export interface HttpHeaderPair {
  name: string;
  value: string;
}

export interface HttpRequestSpec {
  name: string;
  method: string;
  url: string;
  headers: HttpHeaderPair[];
  body: string;
}

export interface HttpResponsePayload {
  status: number;
  status_text: string;
  duration_ms: number;
  headers: HttpHeaderPair[];
  body: string;
  is_json: boolean;
}

export interface CreatingJConfig {
  api_base_url: string;
  web_app_url: string;
  access_token: string;
  refresh_token?: string;
  user_email?: string | null;
  client_id?: string;
  max_context_bytes: number;
}

export interface CreatingJSystemStatus {
  service: string;
  apiVersion: string;
  status: string;
  timestamp: string;
}

export interface ConversationSummary {
  id: string;
  title: string;
  modelId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AiReplyResult {
  conversation_id: string;
  content: string;
  generation_id?: string | null;
  total_tokens?: number | null;
}

export interface DbColumnInfo {
  name: string;
  col_type: string;
  primary_key: boolean;
}

export interface DbTableInfo {
  name: string;
  table_type: string;
  columns: DbColumnInfo[];
}

export interface DbQueryResult {
  columns: string[];
  rows: string[][];
  rows_affected: number;
  duration_ms: number;
}

export interface DapAdapterStatus {
  id: string;
  language: string;
  command: string;
  available: boolean;
  install_hint: string;
}

export interface DapLaunchConfig {
  name: string;
  adapter: string;
  program: string;
  args: string[];
}

export interface DapBreakpoint {
  path: string;
  line: number;
}

export interface DapStackFrame {
  id: number;
  name: string;
  path: string;
  line: number;
}

export interface DapVariable {
  name: string;
  value: string;
  var_type: string;
}

export interface DapSnapshot {
  running: boolean;
  stopped: boolean;
  stop_reason?: string | null;
  thread_id?: number | null;
  stack_frames: DapStackFrame[];
  variables: DapVariable[];
}

const isTauriRuntime = (): boolean =>
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

const mockFiles = new Map<string, string>([
  [
    "README.md",
    `# GrandoJ-IDEA\n\nIDE desktop leve e de baixo consumo de memória.\n\n- Núcleo em Rust\n- UI em React + CodeMirror 6\n- Empacotamento Tauri v2\n`,
  ],
  [
    "crates/grandoj-core/src/lib.rs",
    `use serde::{Deserialize, Serialize};\n\n#[derive(Debug, Clone, Serialize, Deserialize)]\npub struct IdeSettings {\n    pub font_size: u16,\n    pub tab_size: u8,\n}\n`,
  ],
  [
    "src/main.tsx",
    `import { StrictMode } from "react";\nimport { createRoot } from "react-dom/client";\nimport { App } from "./App";\n\ncreateRoot(document.getElementById("root")!).render(\n  <StrictMode>\n    <App />\n  </StrictMode>,\n);\n`,
  ],
  [
    "Cargo.toml",
    `[workspace]\nresolver = "2"\nmembers = ["crates/grandoj-core", "crates/grandoj-vfs", "crates/grandoj-git", "src-tauri"]\n`,
  ],
]);

let mockSettings: IdeSettings = {
  keymap: "intellij",
  theme: "grandoj_dark",
  font_size: 13,
  tab_size: 4,
  insert_spaces: true,
  show_line_numbers: true,
  word_wrap: false,
  auto_save: false,
  lite_mode: false,
  mask_env_values: true,
};

let mockWorkspaceTrust = true;
const mockRecentWorkspaces: string[] = ["/workspace/GrandoJ-IDEA"];

let mockGitStatus: GitStatusSummary = {
  is_repo: true,
  branch: "main",
  ahead: 0,
  behind: 0,
  changes: [
    {
      path: "README.md",
      status_code: " M",
      staged: false,
      unstaged: true,
      untracked: false,
    },
  ],
};

let mockBranches: GitBranch[] = [{ name: "main", is_current: true }];
const mockBreakpoints: DapBreakpoint[] = [];
let mockAiConfig: CreatingJConfig = {
  api_base_url: "http://127.0.0.1:8080",
  web_app_url: "http://localhost:4200",
  access_token: "",
  refresh_token: "",
  user_email: null,
  client_id: "creatingj-jetbrains",
  max_context_bytes: 65536,
};
let mockCommits: GitCommitEntry[] = [
  {
    hash: "0000000000000000000000000000000000000001",
    short_hash: "0000001",
    author: "João Vitor Prestes Grando",
    date: "2027-01-01",
    subject: "chore: bootstrap GrandoJ-IDEA workspace",
  },
];

function buildMockTree(): FileEntry[] {
  const dirs = new Set<string>();
  const entries: FileEntry[] = [];

  for (const path of mockFiles.keys()) {
    const parts = path.split("/");
    for (let i = 1; i < parts.length; i++) {
      const dirPath = parts.slice(0, i).join("/");
      if (!dirs.has(dirPath)) {
        dirs.add(dirPath);
        entries.push({
          path: dirPath,
          name: parts[i - 1],
          is_dir: true,
          depth: i,
        });
      }
    }
    entries.push({
      path,
      name: parts[parts.length - 1],
      is_dir: false,
      depth: parts.length,
    });
  }

  return entries.sort((a, b) => a.path.localeCompare(b.path));
}

export const ideClient = {
  async getWorkspaceInfo(): Promise<WorkspaceInfo> {
    if (isTauriRuntime()) {
      return invoke<WorkspaceInfo>("get_workspace_info");
    }
    return {
      name: "GrandoJ-IDEA",
      root_path: "/workspace/GrandoJ-IDEA",
      trust_approved: mockWorkspaceTrust,
    };
  },

  async setWorkspaceTrust(trusted: boolean): Promise<WorkspaceInfo> {
    if (isTauriRuntime()) {
      return invoke<WorkspaceInfo>("set_workspace_trust", { trusted });
    }
    mockWorkspaceTrust = trusted;
    return {
      name: "GrandoJ-IDEA",
      root_path: "/workspace/GrandoJ-IDEA",
      trust_approved: mockWorkspaceTrust,
    };
  },

  async openWorkspaceDir(path: string): Promise<WorkspaceInfo> {
    if (isTauriRuntime()) {
      return invoke<WorkspaceInfo>("open_workspace_dir", { path });
    }
    const clean = path.trim() || "/workspace/GrandoJ-IDEA";
    if (!mockRecentWorkspaces.includes(clean)) {
      mockRecentWorkspaces.unshift(clean);
    }
    const name = clean.split("/").filter(Boolean).pop() ?? "workspace";
    return {
      name,
      root_path: clean,
      trust_approved: mockWorkspaceTrust,
    };
  },

  async listRecentWorkspaces(): Promise<string[]> {
    if (isTauriRuntime()) {
      return invoke<string[]>("list_recent_workspaces");
    }
    return [...mockRecentWorkspaces];
  },

  async getMemoryUsageMb(): Promise<number | null> {
    if (isTauriRuntime()) {
      return invoke<number | null>("get_memory_usage_mb");
    }
    const perf = performance as Performance & {
      memory?: { usedJSHeapSize?: number };
    };
    if (perf.memory?.usedJSHeapSize) {
      return Math.round((perf.memory.usedJSHeapSize / (1024 * 1024)) * 10) / 10;
    }
    return 42.0;
  },

  async pickWorkspaceFolder(): Promise<string | null> {
    if (isTauriRuntime()) {
      const selected = await openDialog({
        directory: true,
        multiple: false,
        title: "Selecionar pasta do projeto — GrandoJ-IDEA",
      });
      return typeof selected === "string" ? selected : null;
    }
    return null;
  },

  async getSettings(): Promise<IdeSettings> {
    if (isTauriRuntime()) {
      return invoke<IdeSettings>("get_settings");
    }
    return { ...mockSettings };
  },

  async updateSettings(next: IdeSettings): Promise<IdeSettings> {
    if (isTauriRuntime()) {
      return invoke<IdeSettings>("update_settings", { newSettings: next });
    }
    mockSettings = { ...next };
    return { ...mockSettings };
  },

  async listTree(maxDepth?: number): Promise<FileEntry[]> {
    if (isTauriRuntime()) {
      return invoke<FileEntry[]>("list_workspace_tree", { maxDepth: maxDepth ?? null });
    }
    const all = buildMockTree();
    return maxDepth ? all.filter((e) => e.depth <= maxDepth) : all;
  },

  async getWorkspaceStamp(): Promise<string> {
    if (isTauriRuntime()) {
      return invoke<string>("get_workspace_stamp");
    }
    const keys = [...mockFiles.keys()].sort().join(",");
    return `${mockFiles.size}:${keys.length}:${mockGitStatus.branch}:${mockGitStatus.changes.length}`;
  },

  async findFiles(query: string, limit = 50): Promise<FileEntry[]> {
    if (isTauriRuntime()) {
      return invoke<FileEntry[]>("find_workspace_files", { query, limit });
    }
    const q = query.trim().toLowerCase();
    return buildMockTree()
      .filter((e) => !e.is_dir && (!q || e.path.toLowerCase().includes(q)))
      .slice(0, limit);
  },

  async readFile(path: string): Promise<FileContent> {
    if (isTauriRuntime()) {
      return invoke<FileContent>("read_workspace_file", { path });
    }
    const content = mockFiles.get(path) ?? "";
    return { path, content, size_bytes: content.length };
  },

  async writeFile(path: string, content: string): Promise<void> {
    if (isTauriRuntime()) {
      return invoke<void>("write_workspace_file", { path, content });
    }
    mockFiles.set(path, content);
    if (!mockGitStatus.changes.some((c) => c.path === path)) {
      mockGitStatus = {
        ...mockGitStatus,
        changes: [
          ...mockGitStatus.changes,
          { path, status_code: " M", staged: false, unstaged: true, untracked: false },
        ],
      };
    }
  },

  async createFile(path: string, initialContent = ""): Promise<void> {
    if (isTauriRuntime()) {
      return invoke<void>("create_workspace_file", { path, initialContent });
    }
    mockFiles.set(path, initialContent);
  },

  async createDir(path: string): Promise<void> {
    if (isTauriRuntime()) {
      return invoke<void>("create_workspace_dir", { path });
    }
  },

  async renamePath(fromPath: string, toPath: string): Promise<void> {
    if (isTauriRuntime()) {
      return invoke<void>("rename_workspace_path", { fromPath, toPath });
    }
    const content = mockFiles.get(fromPath);
    if (content !== undefined) {
      mockFiles.delete(fromPath);
      mockFiles.set(toPath, content);
    }
  },

  async deletePath(path: string): Promise<void> {
    if (isTauriRuntime()) {
      return invoke<void>("delete_workspace_path", { path });
    }
    mockFiles.delete(path);
  },

  async search(query: string, limit = 80): Promise<SearchMatch[]> {
    if (isTauriRuntime()) {
      return invoke<SearchMatch[]>("search_workspace", { query, limit });
    }
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const results: SearchMatch[] = [];
    for (const [path, content] of mockFiles.entries()) {
      const lines = content.split("\n");
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].toLowerCase().includes(q)) {
          results.push({ path, line: i + 1, preview: lines[i].trim() });
          if (results.length >= limit) return results;
        }
      }
    }
    return results;
  },

  async findUsages(symbol: string, limit = 150): Promise<UsageMatch[]> {
    const sym = symbol.trim();
    if (!sym) return [];
    if (isTauriRuntime()) {
      return invoke<UsageMatch[]>("find_symbol_usages", { symbol: sym, limit });
    }
    const escaped = sym.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const wordRegex = new RegExp(`\\b${escaped}\\b`, "g");
    const results: UsageMatch[] = [];
    for (const [path, content] of mockFiles.entries()) {
      const lines = content.split("\n");
      for (let i = 0; i < lines.length; i++) {
        wordRegex.lastIndex = 0;
        let match: RegExpExecArray | null;
        while ((match = wordRegex.exec(lines[i])) !== null) {
          results.push({
            path,
            line: i + 1,
            col: match.index + 1,
            preview: lines[i].trim(),
          });
          if (results.length >= limit) return results;
        }
      }
    }
    return results;
  },

  async scanTodos(limit = 200): Promise<TodoItem[]> {
    if (isTauriRuntime()) {
      return invoke<TodoItem[]>("scan_workspace_todos", { limit });
    }
    const tagRegex = /\b(TODO|FIXME|HACK|BUG)\b[:\s]*(.*)$/;
    const results: TodoItem[] = [];
    for (const [path, content] of mockFiles.entries()) {
      const lines = content.split("\n");
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (!line.includes("//") && !line.includes("#") && !line.includes("/*") && !line.includes(":")) {
          continue;
        }
        const m = tagRegex.exec(line);
        if (m) {
          results.push({
            path,
            line: i + 1,
            tag: m[1],
            text: m[2].trim() || line.trim(),
          });
          if (results.length >= limit) return results;
        }
      }
    }
    return results;
  },

  async renameSymbol(oldName: string, newName: string): Promise<RenameSymbolResult> {
    const from = oldName.trim();
    const to = newName.trim();
    if (!from || !to) {
      throw new Error("Informe o nome atual e o novo nome do símbolo.");
    }
    if (isTauriRuntime()) {
      return invoke<RenameSymbolResult>("rename_workspace_symbol", {
        oldName: from,
        newName: to,
      });
    }
    const escaped = from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(`(?<![A-Za-z0-9_])${escaped}(?![A-Za-z0-9_])`, "g");
    const filesUpdated: string[] = [];
    let replacements = 0;
    for (const [filePath, content] of mockFiles.entries()) {
      let count = 0;
      const next = content.replace(regex, () => {
        count++;
        return to;
      });
      if (count > 0) {
        mockFiles.set(filePath, next);
        filesUpdated.push(filePath);
        replacements += count;
      }
    }
    return {
      old_name: from,
      new_name: to,
      files_updated: filesUpdated,
      replacements,
    };
  },

  async gitStatus(): Promise<GitStatusSummary> {
    if (isTauriRuntime()) {
      return invoke<GitStatusSummary>("git_status");
    }
    return { ...mockGitStatus, changes: [...mockGitStatus.changes] };
  },

  async gitDiff(path: string, staged: boolean): Promise<string> {
    if (isTauriRuntime()) {
      return invoke<string>("git_diff", { path, staged });
    }
    return `--- a/${path}\n+++ b/${path}\n@@ -1,1 +1,2 @@\n+// Alteração simulada em preview (${staged ? "staged" : "working tree"})`;
  },

  async gitLineMarkers(path: string): Promise<GitLineMarker[]> {
    if (isTauriRuntime()) {
      return invoke<GitLineMarker[]>("git_file_line_markers", { path });
    }
    if (path === "src/main.tsx") {
      return [{ line: 2, kind: "modified" }];
    }
    return [];
  },

  async gitStage(path: string): Promise<void> {
    if (isTauriRuntime()) {
      return invoke<void>("git_stage", { path });
    }
    mockGitStatus = {
      ...mockGitStatus,
      changes: mockGitStatus.changes.map((c) =>
        c.path === path ? { ...c, staged: true, unstaged: false, status_code: "M " } : c,
      ),
    };
  },

  async gitUnstage(path: string): Promise<void> {
    if (isTauriRuntime()) {
      return invoke<void>("git_unstage", { path });
    }
    mockGitStatus = {
      ...mockGitStatus,
      changes: mockGitStatus.changes.map((c) =>
        c.path === path ? { ...c, staged: false, unstaged: true, status_code: " M" } : c,
      ),
    };
  },

  async gitCommit(message: string): Promise<string> {
    if (isTauriRuntime()) {
      return invoke<string>("git_commit", { message });
    }
    const stagedCount = mockGitStatus.changes.filter((c) => c.staged).length;
    mockGitStatus = {
      ...mockGitStatus,
      changes: mockGitStatus.changes.filter((c) => !c.staged),
    };
    mockCommits = [
      {
        hash: `${Date.now()}`,
        short_hash: "preview",
        author: "João Vitor Prestes Grando",
        date: "2027-01-01",
        subject: message,
      },
      ...mockCommits,
    ];
    return `${stagedCount} arquivo(s) commitado(s)`;
  },

  async gitBranches(): Promise<GitBranch[]> {
    if (isTauriRuntime()) {
      return invoke<GitBranch[]>("git_branches");
    }
    return [...mockBranches];
  },

  async gitCheckout(branch: string, create = false): Promise<void> {
    if (isTauriRuntime()) {
      return invoke<void>("git_checkout", { branch, create });
    }
    if (create && !mockBranches.some((b) => b.name === branch)) {
      mockBranches = [...mockBranches, { name: branch, is_current: false }];
    }
    mockBranches = mockBranches.map((b) => ({ ...b, is_current: b.name === branch }));
    mockGitStatus = { ...mockGitStatus, branch };
  },

  async gitLog(limit = 15): Promise<GitCommitEntry[]> {
    if (isTauriRuntime()) {
      return invoke<GitCommitEntry[]>("git_log", { limit });
    }
    return mockCommits.slice(0, limit);
  },

  async gitDiscard(path: string): Promise<void> {
    if (isTauriRuntime()) {
      return invoke<void>("git_discard", { path });
    }
    mockGitStatus = {
      ...mockGitStatus,
      changes: mockGitStatus.changes.filter((c) => c.path !== path),
    };
  },

  async gitStashSave(message?: string): Promise<string> {
    if (isTauriRuntime()) {
      return invoke<string>("git_stash_save", { message: message ?? null });
    }
    return "[preview] alterações salvas em stash";
  },

  async gitStashPop(): Promise<string> {
    if (isTauriRuntime()) {
      return invoke<string>("git_stash_pop");
    }
    return "[preview] stash aplicado";
  },

  async gitFetch(): Promise<string> {
    if (isTauriRuntime()) {
      return invoke<string>("git_fetch");
    }
    return "[preview] fetch concluído";
  },

  async gitPull(): Promise<string> {
    if (isTauriRuntime()) {
      return invoke<string>("git_pull");
    }
    return "[preview] pull concluído";
  },

  async gitPush(): Promise<string> {
    if (isTauriRuntime()) {
      return invoke<string>("git_push");
    }
    return "[preview] push concluído";
  },

  async gitShowCommit(hash: string): Promise<string> {
    if (isTauriRuntime()) {
      return invoke<string>("git_show_commit", { hash });
    }
    return `commit ${hash}\nAuthor: João Vitor Prestes Grando\n\n README.md | 2 +-\n+ GrandoJ-IDEA workspace commit preview`;
  },

  async discoverTasks(): Promise<DiscoveredTask[]> {
    if (isTauriRuntime()) {
      return invoke<DiscoveredTask[]>("discover_workspace_tasks");
    }
    return [
      { id: "cargo:test", label: "cargo test", source: "Cargo", program: "cargo", args: ["test"] },
      { id: "js:test", label: "pnpm test", source: "package.json", program: "pnpm", args: ["test"] },
      { id: "js:build", label: "pnpm build", source: "package.json", program: "pnpm", args: ["build"] },
    ];
  },

  async discoverTests(): Promise<TestCaseSpec[]> {
    if (isTauriRuntime()) {
      return invoke<TestCaseSpec[]>("discover_workspace_tests");
    }
    return [
      {
        id: "rs:crates/grandoj-core/src/lib.rs:default_settings_use_intellij_keymap_and_dark_theme",
        name: "default_settings_use_intellij_keymap_and_dark_theme",
        file_path: "crates/grandoj-core/src/lib.rs",
        line: 145,
        framework: "Cargo",
        program: "cargo",
        args: ["test", "default_settings_use_intellij_keymap_and_dark_theme"],
      },
    ];
  },

  isDesktopRuntime(): boolean {
    return isTauriRuntime();
  },

  async ptySpawn(sessionId: string, cols: number, rows: number): Promise<void> {
    if (isTauriRuntime()) {
      return invoke<void>("pty_spawn", { sessionId, cols, rows });
    }
  },

  async ptyWrite(sessionId: string, data: string): Promise<void> {
    if (isTauriRuntime()) {
      return invoke<void>("pty_write", { sessionId, data });
    }
  },

  async ptyResize(sessionId: string, cols: number, rows: number): Promise<void> {
    if (isTauriRuntime()) {
      return invoke<void>("pty_resize", { sessionId, cols, rows });
    }
  },

  async ptyClose(sessionId: string): Promise<void> {
    if (isTauriRuntime()) {
      return invoke<void>("pty_close", { sessionId });
    }
  },

  async runTask(program: string, args: string[]): Promise<CommandOutput> {
    if (isTauriRuntime()) {
      return invoke<CommandOutput>("run_workspace_task", { program, args });
    }
    return {
      program,
      args,
      exit_code: 0,
      stdout: `[preview] executado: ${program} ${args.join(" ")}\n`,
      stderr: "",
      duration_ms: 42,
      timed_out: false,
    };
  },

  async runTerminalCommand(commandLine: string): Promise<CommandOutput> {
    if (isTauriRuntime()) {
      return invoke<CommandOutput>("run_terminal_command", { commandLine });
    }
    return {
      program: "sh",
      args: ["-lc", commandLine],
      exit_code: 0,
      stdout: `[preview] $ ${commandLine}\n`,
      stderr: "",
      duration_ms: 15,
      timed_out: false,
    };
  },

  async listLspServers(): Promise<LspServerStatus[]> {
    if (isTauriRuntime()) {
      return invoke<LspServerStatus[]>("list_lsp_servers");
    }
    return [
      {
        id: "rust-analyzer",
        language: "Rust",
        command: "rust-analyzer",
        available: true,
        install_hint: "rustup component add rust-analyzer",
      },
      {
        id: "typescript-language-server",
        language: "TypeScript / JavaScript",
        command: "typescript-language-server",
        available: false,
        install_hint: "npm i -g typescript-language-server typescript",
      },
    ];
  },

  async getDocumentOutline(path: string, content: string): Promise<DocumentSymbolItem[]> {
    if (isTauriRuntime()) {
      return invoke<DocumentSymbolItem[]>("get_document_outline", { path, content });
    }
    const items: DocumentSymbolItem[] = [];
    content.split("\n").forEach((line, idx) => {
      const t = line.trim();
      const lineNum = idx + 1;
      let match: RegExpMatchArray | null;
      if (t.startsWith("# ") || t.startsWith("## ")) {
        items.push({ name: t.replace(/^#+\s*/, ""), kind: "heading", line: lineNum });
      } else if ((match = t.match(/^(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+([A-Za-z_]\w*)/))) {
        items.push({ name: match[1], kind: "fn", line: lineNum });
      } else if ((match = t.match(/^(?:pub(?:\([^)]*\))?\s+)?struct\s+([A-Za-z_]\w*)/))) {
        items.push({ name: match[1], kind: "struct", line: lineNum });
      } else if ((match = t.match(/^(?:pub(?:\([^)]*\))?\s+)?enum\s+([A-Za-z_]\w*)/))) {
        items.push({ name: match[1], kind: "enum", line: lineNum });
      } else if ((match = t.match(/^(?:pub(?:\([^)]*\))?\s+)?trait\s+([A-Za-z_]\w*)/))) {
        items.push({ name: match[1], kind: "trait", line: lineNum });
      } else if ((match = t.match(/^(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/))) {
        items.push({ name: match[1], kind: "fn", line: lineNum });
      } else if ((match = t.match(/^(?:export\s+)?interface\s+([A-Za-z_$][\w$]*)/))) {
        items.push({ name: match[1], kind: "interface", line: lineNum });
      } else if ((match = t.match(/^(?:export\s+)?class\s+([A-Za-z_$][\w$]*)/))) {
        items.push({ name: match[1], kind: "class", line: lineNum });
      } else if ((match = t.match(/^def\s+([A-Za-z_]\w*)/))) {
        items.push({ name: match[1], kind: "fn", line: lineNum });
      }
    });
    return items;
  },

  async getFileDiagnostics(path: string, content: string): Promise<DiagnosticItem[]> {
    if (isTauriRuntime()) {
      return invoke<DiagnosticItem[]>("get_file_diagnostics", { path, content });
    }
    if (path.endsWith(".json")) {
      try {
        JSON.parse(content);
      } catch (err) {
        return [
          {
            path,
            line: 1,
            col: 1,
            severity: "error",
            message: err instanceof Error ? err.message : "JSON inválido",
            source: "grandoj-quick",
          },
        ];
      }
    }
    return [];
  },

  async queryLspHover(
    path: string,
    content: string,
    line: number,
    col: number,
  ): Promise<LspHoverResult | null> {
    if (isTauriRuntime()) {
      return invoke<LspHoverResult | null>("query_lsp_hover", { path, content, line, col });
    }
    const lines = content.split("\n");
    const lineText = lines[line - 1] ?? "";
    const offset = Math.max(0, col - 1);
    let word: string | null = null;
    for (const m of lineText.matchAll(/[A-Za-z_]\w*/g)) {
      const start = m.index ?? 0;
      const end = start + m[0].length;
      if (offset >= start && offset <= end) {
        word = m[0];
        break;
      }
    }
    if (!word) return null;
    const outline = await this.getDocumentOutline(path, content);
    const decl = outline.find((sym) => sym.name === word);
    if (!decl) return null;
    return {
      source: "grandoj-preview-lsp",
      contents: `${decl.kind} ${decl.name}\nDeclarado em ${path}:${decl.line}\n(Alt+F7 para buscar usos)`,
    };
  },

  async lspSyncDocument(path: string, content: string): Promise<void> {
    if (isTauriRuntime()) {
      return invoke<void>("lsp_sync_document", { path, content });
    }
  },

  async lspComplete(
    path: string,
    content: string,
    line: number,
    col: number,
  ): Promise<LspCompletionItem[]> {
    if (isTauriRuntime()) {
      return invoke<LspCompletionItem[]>("lsp_complete", { path, content, line, col });
    }
    return [];
  },

  async lspGotoDefinition(
    path: string,
    content: string,
    line: number,
    col: number,
  ): Promise<LspLocation | null> {
    if (isTauriRuntime()) {
      return invoke<LspLocation | null>("lsp_goto_definition", { path, content, line, col });
    }
    return null;
  },

  async parseHttpFile(source: string): Promise<HttpRequestSpec[]> {
    if (isTauriRuntime()) {
      return invoke<HttpRequestSpec[]>("parse_http_file", { source });
    }
    return [
      {
        name: "Preview Request",
        method: "GET",
        url: source.trim() || "https://api.github.com/zen",
        headers: [],
        body: "",
      },
    ];
  },

  async executeHttpRequest(spec: HttpRequestSpec): Promise<HttpResponsePayload> {
    if (isTauriRuntime()) {
      return invoke<HttpResponsePayload>("execute_http_request", { spec });
    }
    return {
      status: 200,
      status_text: "OK",
      duration_ms: 18,
      headers: [{ name: "content-type", value: "application/json" }],
      body: JSON.stringify({ preview: true, method: spec.method, url: spec.url }, null, 2),
      is_json: true,
    };
  },

  async aiGetConfig(): Promise<CreatingJConfig> {
    if (isTauriRuntime()) {
      return invoke<CreatingJConfig>("ai_get_config");
    }
    return { ...mockAiConfig };
  },

  async aiSaveConfig(config: CreatingJConfig): Promise<CreatingJConfig> {
    if (isTauriRuntime()) {
      return invoke<CreatingJConfig>("ai_save_config", { config });
    }
    mockAiConfig = { ...config };
    return { ...mockAiConfig };
  },

  async aiPkceLogin(): Promise<CreatingJConfig> {
    if (isTauriRuntime()) {
      return invoke<CreatingJConfig>("ai_pkce_login");
    }
    mockAiConfig = {
      ...mockAiConfig,
      access_token: "preview-pkce-jwt-token",
      refresh_token: "preview-pkce-refresh-token",
      user_email: "jvpgjava@creatingj.dev",
    };
    return { ...mockAiConfig };
  },

  async aiRefreshToken(): Promise<CreatingJConfig> {
    if (isTauriRuntime()) {
      return invoke<CreatingJConfig>("ai_refresh_token");
    }
    mockAiConfig = {
      ...mockAiConfig,
      access_token: "preview-refreshed-jwt-token",
      refresh_token: "preview-refreshed-refresh-token",
      user_email: mockAiConfig.user_email ?? "jvpgjava@creatingj.dev",
    };
    return { ...mockAiConfig };
  },

  async aiSystemStatus(): Promise<CreatingJSystemStatus> {
    if (isTauriRuntime()) {
      return invoke<CreatingJSystemStatus>("ai_system_status");
    }
    return {
      service: "creatingj-backend",
      apiVersion: "v1",
      status: "UP",
      timestamp: new Date().toISOString(),
    };
  },

  async aiListConversations(): Promise<ConversationSummary[]> {
    if (isTauriRuntime()) {
      return invoke<ConversationSummary[]>("ai_list_conversations");
    }
    return [
      {
        id: "preview-conv-1",
        title: "Sessão GrandoJ-IDEA",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ];
  },

  async aiCreateConversation(title: string): Promise<ConversationSummary> {
    if (isTauriRuntime()) {
      return invoke<ConversationSummary>("ai_create_conversation", { title, modelId: null });
    }
    return {
      id: `preview-${Date.now()}`,
      title,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  },

  async aiSendMessage(conversationId: string, prompt: string): Promise<AiReplyResult> {
    if (isTauriRuntime()) {
      return invoke<AiReplyResult>("ai_send_message", { conversationId, prompt });
    }
    return {
      conversation_id: conversationId,
      content: `[Preview CreatingJ AI] Recebido: ${prompt.slice(0, 120)}`,
      generation_id: "preview-gen",
      total_tokens: 24,
    };
  },

  async dbListTables(dbPath: string): Promise<DbTableInfo[]> {
    if (isTauriRuntime()) {
      return invoke<DbTableInfo[]>("db_list_tables", { dbPath });
    }
    return [
      {
        name: "projects",
        table_type: "table",
        columns: [
          { name: "id", col_type: "INTEGER", primary_key: true },
          { name: "name", col_type: "TEXT", primary_key: false },
        ],
      },
    ];
  },

  async dbExecuteQuery(dbPath: string, sql: string, limit = 200): Promise<DbQueryResult> {
    if (isTauriRuntime()) {
      return invoke<DbQueryResult>("db_execute_query", { dbPath, sql, limit });
    }
    return {
      columns: ["id", "name"],
      rows: [["1", `Preview (${dbPath})`]],
      rows_affected: 1,
      duration_ms: 4,
    };
  },

  async dapListAdapters(): Promise<DapAdapterStatus[]> {
    if (isTauriRuntime()) {
      return invoke<DapAdapterStatus[]>("dap_list_adapters");
    }
    return [
      {
        id: "codelldb",
        language: "Rust / C / C++",
        command: "codelldb",
        available: false,
        install_hint: "Instalar codelldb no PATH para depurar binários nativos",
      },
      {
        id: "debugpy",
        language: "Python",
        command: "debugpy",
        available: false,
        install_hint: "pip install debugpy",
      },
    ];
  },

  async dapLoadLaunchConfigs(): Promise<DapLaunchConfig[]> {
    if (isTauriRuntime()) {
      return invoke<DapLaunchConfig[]>("dap_load_launch_configs");
    }
    const raw = mockFiles.get(".grandoj/launch.json");
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as unknown;
        if (Array.isArray(parsed)) return parsed as DapLaunchConfig[];
        if (
          parsed &&
          typeof parsed === "object" &&
          Array.isArray((parsed as { configurations?: unknown }).configurations)
        ) {
          return (parsed as { configurations: DapLaunchConfig[] }).configurations;
        }
      } catch {
        // ignore invalid json in preview
      }
    }
    return [
      {
        name: "Debug GrandoJ Core (codelldb)",
        adapter: "codelldb",
        program: "target/debug/grandoj-idea-tauri",
        args: [],
      },
    ];
  },

  async dapToggleBreakpoint(path: string, line: number): Promise<DapBreakpoint[]> {
    if (isTauriRuntime()) {
      return invoke<DapBreakpoint[]>("dap_toggle_breakpoint", { path, line });
    }
    const idx = mockBreakpoints.findIndex((b) => b.path === path && b.line === line);
    if (idx >= 0) {
      mockBreakpoints.splice(idx, 1);
    } else {
      mockBreakpoints.push({ path, line });
    }
    return [...mockBreakpoints];
  },

  async dapListBreakpoints(): Promise<DapBreakpoint[]> {
    if (isTauriRuntime()) {
      return invoke<DapBreakpoint[]>("dap_list_breakpoints");
    }
    return [...mockBreakpoints];
  },

  async dapStart(
    adapterCommand: string,
    program: string,
    args: string[] = [],
  ): Promise<DapSnapshot> {
    if (isTauriRuntime()) {
      return invoke<DapSnapshot>("dap_start", { adapterCommand, program, args });
    }
    return {
      running: true,
      stopped: true,
      stop_reason: "breakpoint",
      thread_id: 1,
      stack_frames: [{ id: 1, name: "main", path: program, line: 1 }],
      variables: [{ name: "preview", value: "true", var_type: "bool" }],
    };
  },

  async dapCommand(command: string): Promise<DapSnapshot> {
    if (isTauriRuntime()) {
      return invoke<DapSnapshot>("dap_command", { command });
    }
    return {
      running: command !== "disconnect",
      stopped: command !== "continue" && command !== "disconnect",
      stack_frames: [],
      variables: [],
    };
  },
};
