import {
  Braces,
  Command,
  FolderTree,
  GitBranch,
  Moon,
  Save,
  Search,
  Sparkles,
  Sun,
  Terminal,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ideClient,
  type FileEntry,
  type IdeSettings,
  type SearchMatch,
  type WorkspaceInfo,
} from "./bridge/ideClient";
import { CodeEditor } from "./components/CodeEditor";
import { FileTree } from "./components/FileTree";
import { GitPanel } from "./components/GitPanel";
import { LspPanel } from "./components/LspPanel";
import { TerminalDock } from "./components/TerminalPanel";
import { detectLanguageLabel } from "./utils/languages";

interface OpenTab {
  path: string;
  content: string;
  savedContent: string;
}

type LeftPanel = "project" | "search" | "git" | "lsp" | "ai";

export function App() {
  const [workspace, setWorkspace] = useState<WorkspaceInfo | null>(null);
  const [settings, setSettings] = useState<IdeSettings | null>(null);
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [tabs, setTabs] = useState<OpenTab[]>([]);
  const [activePath, setActivePath] = useState<string | null>(null);
  const [leftPanel, setLeftPanel] = useState<LeftPanel>("project");
  const [terminalOpen, setTerminalOpen] = useState(false);
  const [branch, setBranch] = useState<string>("main");
  const [cursor, setCursor] = useState<{ line: number; col: number }>({ line: 1, col: 1 });
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<SearchMatch[]>([]);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [statusMessage, setStatusMessage] = useState("Pronto");

  const activeTab = useMemo(
    () => tabs.find((tab) => tab.path === activePath) ?? null,
    [tabs, activePath],
  );

  const dirtyPaths = useMemo(
    () => new Set(tabs.filter((t) => t.content !== t.savedContent).map((t) => t.path)),
    [tabs],
  );

  const openFile = useCallback(
    async (path: string) => {
      const existing = tabs.find((t) => t.path === path);
      if (existing) {
        setActivePath(path);
        return;
      }
      const file = await ideClient.readFile(path);
      setTabs((prev) => [
        ...prev,
        { path: file.path, content: file.content, savedContent: file.content },
      ]);
      setActivePath(file.path);
    },
    [tabs],
  );

  const saveActiveFile = useCallback(async () => {
    if (!activeTab) return;
    await ideClient.writeFile(activeTab.path, activeTab.content);
    setTabs((prev) =>
      prev.map((tab) =>
        tab.path === activeTab.path ? { ...tab, savedContent: tab.content } : tab,
      ),
    );
    setStatusMessage(`Salvo: ${activeTab.path}`);
  }, [activeTab]);

  const closeTab = (path: string) => {
    setTabs((prev) => {
      const next = prev.filter((t) => t.path !== path);
      if (activePath === path) {
        setActivePath(next.length > 0 ? next[next.length - 1].path : null);
      }
      return next;
    });
  };

  const toggleTheme = useCallback(async () => {
    if (!settings) return;
    const nextTheme = settings.theme === "grandoj_dark" ? "grandoj_light" : "grandoj_dark";
    const updated = await ideClient.updateSettings({ ...settings, theme: nextTheme });
    setSettings(updated);
  }, [settings]);

  useEffect(() => {
    let active = true;
    (async () => {
      const [ws, cfg, tree, git] = await Promise.all([
        ideClient.getWorkspaceInfo(),
        ideClient.getSettings(),
        ideClient.listTree(),
        ideClient.gitStatus().catch(() => null),
      ]);
      if (!active) return;
      setWorkspace(ws);
      setSettings(cfg);
      setEntries(tree);
      if (git?.is_repo && git.branch) {
        setBranch(git.branch);
      }

      const firstFile = tree.find((e) => !e.is_dir && e.path === "README.md") ?? tree.find((e) => !e.is_dir);
      if (firstFile) {
        const file = await ideClient.readFile(firstFile.path);
        if (!active) return;
        setTabs([{ path: file.path, content: file.content, savedContent: file.content }]);
        setActivePath(file.path);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === "f") {
        event.preventDefault();
        setLeftPanel("search");
      } else if (
        (event.ctrlKey || event.metaKey) &&
        event.shiftKey &&
        event.key.toLowerCase() === "a"
      ) {
        event.preventDefault();
        setPaletteOpen((prev) => !prev);
      } else if (event.altKey && event.key === "F12") {
        event.preventDefault();
        setTerminalOpen((prev) => !prev);
      } else if (event.key === "Escape") {
        setPaletteOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const handleSearch = async (query: string) => {
    setSearchQuery(query);
    if (!query.trim()) {
      setSearchResults([]);
      return;
    }
    const matches = await ideClient.search(query);
    setSearchResults(matches);
  };

  const themeClass = settings?.theme === "grandoj_light" ? "theme-light" : "theme-dark";

  return (
    <div className={`ide-shell ${themeClass}`}>
      <header className="top-toolbar">
        <div className="brand-group">
          <span className="brand-badge">GJ</span>
          <strong>GrandoJ-IDEA</strong>
          <span className="workspace-pill">{workspace?.name ?? "carregando..."}</span>
          <span className="branch-pill">
            <GitBranch size={13} />
            {branch}
          </span>
        </div>

        <div className="toolbar-actions">
          <button
            type="button"
            className="toolbar-btn"
            onClick={() => setLeftPanel("search")}
            title="Buscar no projeto (Ctrl+Shift+F)"
          >
            <Search size={14} />
            Buscar
          </button>
          <button
            type="button"
            className="toolbar-btn"
            onClick={() => setPaletteOpen(true)}
            title="Paleta de ações (Ctrl+Shift+A)"
          >
            <Command size={14} />
            Ações
          </button>
          <button
            type="button"
            className="toolbar-btn"
            onClick={saveActiveFile}
            disabled={!activeTab || !dirtyPaths.has(activeTab.path)}
            title="Salvar arquivo (Ctrl+S)"
          >
            <Save size={14} />
            Salvar
          </button>
          <button
            type="button"
            className="toolbar-btn"
            onClick={toggleTheme}
            title="Alternar tema"
          >
            {settings?.theme === "grandoj_light" ? <Moon size={14} /> : <Sun size={14} />}
          </button>
        </div>
      </header>

      <div className="ide-main">
        <aside className="tool-rail" aria-label="Painéis laterais">
          <button
            type="button"
            className={`rail-btn ${leftPanel === "project" ? "is-active" : ""}`}
            onClick={() => setLeftPanel("project")}
            title="Projeto"
          >
            <FolderTree size={18} />
          </button>
          <button
            type="button"
            className={`rail-btn ${leftPanel === "search" ? "is-active" : ""}`}
            onClick={() => setLeftPanel("search")}
            title="Buscar"
          >
            <Search size={18} />
          </button>
          <button
            type="button"
            className={`rail-btn ${leftPanel === "git" ? "is-active" : ""}`}
            onClick={() => setLeftPanel("git")}
            title="Git Integrado"
          >
            <GitBranch size={18} />
          </button>
          <button
            type="button"
            className={`rail-btn ${leftPanel === "lsp" ? "is-active" : ""}`}
            onClick={() => setLeftPanel("lsp")}
            title="Estrutura & LSP"
          >
            <Braces size={18} />
          </button>
          <button
            type="button"
            className={`rail-btn ${terminalOpen ? "is-active" : ""}`}
            onClick={() => setTerminalOpen((prev) => !prev)}
            title="Terminal e Tarefas (Alt+F12)"
          >
            <Terminal size={18} />
          </button>
          <button
            type="button"
            className={`rail-btn ${leftPanel === "ai" ? "is-active" : ""}`}
            onClick={() => setLeftPanel("ai")}
            title="CreatingJ AI (Etapa 8)"
          >
            <Sparkles size={18} />
          </button>
        </aside>

        <aside className="side-panel">
          {leftPanel === "project" && (
            <>
              <div className="panel-header">PROJETO</div>
              <FileTree
                entries={entries}
                activePath={activePath}
                dirtyPaths={dirtyPaths}
                onOpenFile={openFile}
              />
            </>
          )}

          {leftPanel === "search" && (
            <>
              <div className="panel-header">BUSCA UNIVERSAL</div>
              <div className="search-box">
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => handleSearch(e.target.value)}
                  placeholder="Buscar texto no workspace..."
                />
              </div>
              <div className="search-results">
                {searchResults.map((hit, idx) => (
                  <button
                    key={`${hit.path}:${hit.line}:${idx}`}
                    type="button"
                    className="search-hit"
                    onClick={() => openFile(hit.path)}
                  >
                    <span className="hit-path">
                      {hit.path}:{hit.line}
                    </span>
                    <span className="hit-preview">{hit.preview}</span>
                  </button>
                ))}
              </div>
            </>
          )}

          {leftPanel === "git" && (
            <GitPanel
              onOpenFile={openFile}
              onBranchChange={setBranch}
              onStatusMessage={setStatusMessage}
            />
          )}

          {leftPanel === "lsp" && (
            <LspPanel
              activePath={activeTab?.path ?? null}
              activeContent={activeTab?.content ?? ""}
            />
          )}

          {leftPanel === "ai" && (
            <div className="panel-placeholder">
              <strong>CreatingJ AI</strong>
              <p>Previsto para a Etapa 8: integração direta com a API hospedada do CreatingJ.</p>
            </div>
          )}
        </aside>

        <main className="editor-workspace">
          <div className="tabs-bar">
            {tabs.map((tab) => {
              const isActive = tab.path === activePath;
              const isDirty = tab.content !== tab.savedContent;
              const fileName = tab.path.split("/").pop() ?? tab.path;
              return (
                <div
                  key={tab.path}
                  className={`editor-tab ${isActive ? "is-active" : ""}`}
                  onClick={() => setActivePath(tab.path)}
                >
                  <span>{fileName}</span>
                  {isDirty ? <span className="dirty-dot" /> : null}
                  <button
                    type="button"
                    className="tab-close"
                    onClick={(e) => {
                      e.stopPropagation();
                      closeTab(tab.path);
                    }}
                    aria-label={`Fechar ${fileName}`}
                  >
                    <X size={12} />
                  </button>
                </div>
              );
            })}
          </div>

          {activeTab ? (
            <>
              <div className="breadcrumbs-bar">
                <span>{workspace?.name ?? "workspace"}</span>
                {activeTab.path.split("/").map((segment) => (
                  <span key={segment} className="crumb-segment">
                    / {segment}
                  </span>
                ))}
              </div>
              <div className="editor-container">
                <CodeEditor
                  path={activeTab.path}
                  value={activeTab.content}
                  theme={settings?.theme ?? "grandoj_dark"}
                  fontSize={settings?.font_size ?? 13}
                  tabSize={settings?.tab_size ?? 4}
                  showLineNumbers={settings?.show_line_numbers ?? true}
                  onChange={(nextValue) => {
                    setTabs((prev) =>
                      prev.map((tab) =>
                        tab.path === activeTab.path ? { ...tab, content: nextValue } : tab,
                      ),
                    );
                  }}
                  onSave={saveActiveFile}
                  onCursorChange={(line, col) => setCursor({ line, col })}
                />
              </div>
            </>
          ) : (
            <div className="empty-editor">
              <h2>GrandoJ-IDEA</h2>
              <p>Selecione um arquivo no explorador ou pressione Ctrl+Shift+F para buscar.</p>
            </div>
          )}

          {terminalOpen ? (
            <TerminalDock
              onClose={() => setTerminalOpen(false)}
              onStatusMessage={setStatusMessage}
            />
          ) : null}
        </main>
      </div>

      <footer className="status-bar">
        <div className="status-left">
          <span>{statusMessage}</span>
          <span>Keymap: {settings?.keymap ?? "intellij"}</span>
        </div>
        <div className="status-right">
          {activeTab ? (
            <>
              <span>
                Ln {cursor.line}, Col {cursor.col}
              </span>
              <span>{detectLanguageLabel(activeTab.path)}</span>
            </>
          ) : null}
          <span>UTF-8</span>
          <span className="status-accent">GrandoJ Core</span>
        </div>
      </footer>

      {paletteOpen ? (
        <div className="palette-backdrop" onClick={() => setPaletteOpen(false)}>
          <div className="palette-modal" onClick={(e) => e.stopPropagation()}>
            <div className="panel-header">PALETA DE AÇÕES (GrandoJ-IDEA)</div>
            <button
              type="button"
              className="palette-item"
              onClick={() => {
                setLeftPanel("project");
                setPaletteOpen(false);
              }}
            >
              Abrir Explorador de Projeto
            </button>
            <button
              type="button"
              className="palette-item"
              onClick={() => {
                setLeftPanel("search");
                setPaletteOpen(false);
              }}
            >
              Busca Universal no Workspace (Ctrl+Shift+F)
            </button>
            <button
              type="button"
              className="palette-item"
              onClick={() => {
                toggleTheme();
                setPaletteOpen(false);
              }}
            >
              Alternar Tema (GrandoJ Dark / Light)
            </button>
            <button
              type="button"
              className="palette-item"
              onClick={() => {
                saveActiveFile();
                setPaletteOpen(false);
              }}
            >
              Salvar Arquivo Atual (Ctrl+S)
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
