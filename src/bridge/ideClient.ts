import { invoke } from "@tauri-apps/api/core";

export type KeymapProfile = "intellij" | "vim" | "hybrid";
export type IdeTheme = "grandoj_dark" | "grandoj_light";

export interface IdeSettings {
  keymap: KeymapProfile;
  theme: IdeTheme;
  font_size: number;
  tab_size: number;
  insert_spaces: boolean;
  show_line_numbers: boolean;
  word_wrap: boolean;
  auto_save: boolean;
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
    `[workspace]\nresolver = "2"\nmembers = ["crates/grandoj-core", "crates/grandoj-vfs", "src-tauri"]\n`,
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
};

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
      trust_approved: true,
    };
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
};
