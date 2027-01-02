import {
  Braces,
  Bug,
  Columns2,
  Command,
  Database,
  FolderOpen,
  FolderTree,
  GitBranch,
  Globe,
  Maximize2,
  Minimize2,
  Moon,
  Play,
  Save,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Sun,
  Terminal,
  X,
  Zap,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ideClient,
  type DapBreakpoint,
  type DiscoveredTask,
  type DocumentSymbolItem,
  type FileEntry,
  type IdeSettings,
  type SearchMatch,
  type WorkspaceInfo,
} from "./bridge/ideClient";
import { AiPanel } from "./components/AiPanel";
import { CodeEditor } from "./components/CodeEditor";
import { DbPanel } from "./components/DbPanel";
import { DebugPanel } from "./components/DebugPanel";
import { FileTree } from "./components/FileTree";
import { GitPanel } from "./components/GitPanel";
import { HttpClientPanel } from "./components/HttpClientPanel";
import { LspPanel } from "./components/LspPanel";
import { SettingsModal } from "./components/SettingsModal";
import { TerminalDock } from "./components/TerminalPanel";
import { detectLanguageLabel } from "./utils/languages";

interface OpenTab {
  path: string;
  content: string;
  savedContent: string;
}

type LeftPanel = "project" | "search" | "git" | "lsp" | "http" | "db" | "debug" | "ai";

export function App() {
  const [workspace, setWorkspace] = useState<WorkspaceInfo | null>(null);
  const [settings, setSettings] = useState<IdeSettings | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [workspaceModalOpen, setWorkspaceModalOpen] = useState(false);
  const [workspacePathInput, setWorkspacePathInput] = useState("");
  const [recentWorkspaces, setRecentWorkspaces] = useState<string[]>([]);
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [tabs, setTabs] = useState<OpenTab[]>([]);
  const [activePath, setActivePath] = useState<string | null>(null);
  const [splitPath, setSplitPath] = useState<string | null>(null);
  const [leftPanel, setLeftPanel] = useState<LeftPanel>("project");
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => {
    try {
      const saved = Number(window.localStorage.getItem("grandoj:sidebarWidth"));
      if (Number.isFinite(saved) && saved >= 220 && saved <= 520) return saved;
    } catch {
      // ignore storage errors
    }
    return 280;
  });
  const [closedTabPaths, setClosedTabPaths] = useState<string[]>([]);
  const [terminalOpen, setTerminalOpen] = useState(false);
  const [branch, setBranch] = useState<string>("main");
  const [cursor, setCursor] = useState<{ line: number; col: number }>({ line: 1, col: 1 });
  const [jumpToLine, setJumpToLine] = useState<{ line: number; seq: number } | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<SearchMatch[]>([]);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState("");
  const [quickFiles, setQuickFiles] = useState<FileEntry[]>([]);
  const [quickSymbols, setQuickSymbols] = useState<DocumentSymbolItem[]>([]);
  const [discoveredTasks, setDiscoveredTasks] = useState<DiscoveredTask[]>([]);
  const [runTrigger, setRunTrigger] = useState<{ task: DiscoveredTask; seq: number } | null>(null);
  const [diagCounts, setDiagCounts] = useState<{ errors: number; warnings: number }>({
    errors: 0,
    warnings: 0,
  });
  const [breakpoints, setBreakpoints] = useState<DapBreakpoint[]>([]);
  const [memoryMb, setMemoryMb] = useState<number | null>(null);
  const [zenMode, setZenMode] = useState(false);
  const [statusMessage, setStatusMessage] = useState("Pronto");
  const lastShiftTapRef = useRef<number>(0);

  const toggleZenMode = useCallback(() => {
    setZenMode((prev) => {
      const next = !prev;
      if (next) {
        setSidebarOpen(false);
        setTerminalOpen(false);
        setStatusMessage("Modo Foco / Zen ativado (Ctrl+Shift+Z para sair)");
      } else {
        setSidebarOpen(true);
        setStatusMessage("Modo Foco / Zen desativado");
      }
      return next;
    });
  }, []);

  const activeTab = useMemo(
    () => tabs.find((tab) => tab.path === activePath) ?? null,
    [tabs, activePath],
  );

  const splitTab = useMemo(
    () => tabs.find((tab) => tab.path === splitPath) ?? null,
    [tabs, splitPath],
  );

  const dirtyPaths = useMemo(
    () => new Set(tabs.filter((t) => t.content !== t.savedContent).map((t) => t.path)),
    [tabs],
  );

  const toggleSidePanel = useCallback((panel: LeftPanel) => {
    setSidebarOpen((open) => {
      if (!open) {
        setLeftPanel(panel);
        return true;
      }
      if (leftPanel === panel) {
        return false;
      }
      setLeftPanel(panel);
      return true;
    });
  }, [leftPanel]);

  const startSidebarResize = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      event.preventDefault();
      const startX = event.clientX;
      const initialWidth = sidebarWidth;

      const onMouseMove = (moveEvent: MouseEvent) => {
        const nextWidth = Math.max(220, Math.min(520, initialWidth + (moveEvent.clientX - startX)));
        setSidebarWidth(nextWidth);
      };

      const onMouseUp = (upEvent: MouseEvent) => {
        const finalWidth = Math.max(220, Math.min(520, initialWidth + (upEvent.clientX - startX)));
        setSidebarWidth(finalWidth);
        try {
          window.localStorage.setItem("grandoj:sidebarWidth", String(finalWidth));
        } catch {
          // ignore
        }
        window.removeEventListener("mousemove", onMouseMove);
        window.removeEventListener("mouseup", onMouseUp);
      };

      window.addEventListener("mousemove", onMouseMove);
      window.addEventListener("mouseup", onMouseUp);
    },
    [sidebarWidth],
  );

  const [dockHeight, setDockHeight] = useState<number>(() => {
    try {
      const saved = Number(window.localStorage.getItem("grandoj:dockHeight"));
      if (Number.isFinite(saved) && saved >= 140 && saved <= 480) return saved;
    } catch {
      // ignore storage errors
    }
    return 220;
  });

  const startDockResize = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      event.preventDefault();
      const startY = event.clientY;
      const initialHeight = dockHeight;

      const onMouseMove = (moveEvent: MouseEvent) => {
        const nextHeight = Math.max(140, Math.min(480, initialHeight + (startY - moveEvent.clientY)));
        setDockHeight(nextHeight);
      };

      const onMouseUp = (upEvent: MouseEvent) => {
        const finalHeight = Math.max(140, Math.min(480, initialHeight + (startY - upEvent.clientY)));
        setDockHeight(finalHeight);
        try {
          window.localStorage.setItem("grandoj:dockHeight", String(finalHeight));
        } catch {
          // ignore
        }
        window.removeEventListener("mousemove", onMouseMove);
        window.removeEventListener("mouseup", onMouseUp);
      };

      window.addEventListener("mousemove", onMouseMove);
      window.addEventListener("mouseup", onMouseUp);
    },
    [dockHeight],
  );

  const refreshTree = useCallback(async () => {
    const tree = await ideClient.listTree();
    setEntries(tree);
  }, []);

  const openFile = useCallback(
    async (path: string, line?: number) => {
      const existing = tabs.find((t) => t.path === path);
      if (existing) {
        setActivePath(path);
        if (line) {
          setJumpToLine((prev) => ({ line, seq: (prev?.seq ?? 0) + 1 }));
        }
        return;
      }
      const file = await ideClient.readFile(path);
      setTabs((prev) => [
        ...prev,
        { path: file.path, content: file.content, savedContent: file.content },
      ]);
      setActivePath(file.path);
      if (line) {
        setJumpToLine((prev) => ({ line, seq: (prev?.seq ?? 0) + 1 }));
      }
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

  const closeTab = useCallback(
    (path: string) => {
      setClosedTabPaths((prev) => [path, ...prev.filter((p) => p !== path)].slice(0, 12));
      setTabs((prev) => {
        const next = prev.filter((t) => t.path !== path);
        if (activePath === path) {
          setActivePath(next.length > 0 ? next[next.length - 1].path : null);
        }
        return next;
      });
    },
    [activePath],
  );

  const toggleTheme = useCallback(async () => {
    if (!settings) return;
    const nextTheme = settings.theme === "grandoj_dark" ? "grandoj_light" : "grandoj_dark";
    const updated = await ideClient.updateSettings({ ...settings, theme: nextTheme });
    setSettings(updated);
  }, [settings]);

  const toggleLiteMode = useCallback(async () => {
    if (!settings) return;
    const updated = await ideClient.updateSettings({ ...settings, lite_mode: !settings.lite_mode });
    setSettings(updated);
    setStatusMessage(updated.lite_mode ? "Modo Lite ativado" : "Modo Padrão ativado");
  }, [settings]);

  const toggleTrust = useCallback(async () => {
    if (!workspace) return;
    const updated = await ideClient.setWorkspaceTrust(!workspace.trust_approved);
    setWorkspace(updated);
    setStatusMessage(
      updated.trust_approved
        ? "Workspace aprovado para tarefas e terminal"
        : "Workspace em modo seguro (não confiável)",
    );
  }, [workspace]);

  const handleCreateFile = useCallback(
    async (path: string) => {
      try {
        await ideClient.createFile(path, "");
        await refreshTree();
        await openFile(path);
        setStatusMessage(`Arquivo criado: ${path}`);
      } catch (err) {
        setStatusMessage(err instanceof Error ? err.message : String(err));
      }
    },
    [openFile, refreshTree],
  );

  const handleCreateDir = useCallback(
    async (path: string) => {
      try {
        await ideClient.createDir(path);
        await refreshTree();
        setStatusMessage(`Pasta criada: ${path}`);
      } catch (err) {
        setStatusMessage(err instanceof Error ? err.message : String(err));
      }
    },
    [refreshTree],
  );

  const handleRenamePath = useCallback(
    async (fromPath: string, toPath: string) => {
      try {
        await ideClient.renamePath(fromPath, toPath);
        setTabs((prev) =>
          prev.map((t) => (t.path === fromPath ? { ...t, path: toPath } : t)),
        );
        if (activePath === fromPath) setActivePath(toPath);
        await refreshTree();
        setStatusMessage(`Renomeado para: ${toPath}`);
      } catch (err) {
        setStatusMessage(err instanceof Error ? err.message : String(err));
      }
    },
    [activePath, refreshTree],
  );

  const handleDeletePath = useCallback(
    async (path: string) => {
      try {
        await ideClient.deletePath(path);
        closeTab(path);
        await refreshTree();
        setStatusMessage(`Excluído: ${path}`);
      } catch (err) {
        setStatusMessage(err instanceof Error ? err.message : String(err));
      }
    },
    [refreshTree],
  );

  useEffect(() => {
    let active = true;
    (async () => {
      const [ws, cfg, tree, git, tasks] = await Promise.all([
        ideClient.getWorkspaceInfo(),
        ideClient.getSettings(),
        ideClient.listTree(),
        ideClient.gitStatus().catch(() => null),
        ideClient.discoverTasks().catch(() => []),
      ]);
      if (!active) return;
      setWorkspace(ws);
      setSettings(cfg);
      setEntries(tree);
      setDiscoveredTasks(tasks);
      if (git?.is_repo && git.branch) {
        setBranch(git.branch);
      }

      if (!cfg.lite_mode) {
        const firstFile =
          tree.find((e) => !e.is_dir && e.path === "README.md") ?? tree.find((e) => !e.is_dir);
        if (firstFile) {
          const file = await ideClient.readFile(firstFile.path);
          if (!active) return;
          setTabs([{ path: file.path, content: file.content, savedContent: file.content }]);
          setActivePath(file.path);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!paletteOpen) return;
    const trimmed = paletteQuery.trim();
    if (trimmed.startsWith(":")) {
      setQuickFiles([]);
      setQuickSymbols([]);
      return;
    }
    if (trimmed.startsWith("@")) {
      setQuickFiles([]);
    } else {
      ideClient
        .findFiles(paletteQuery, 12)
        .then(setQuickFiles)
        .catch(() => setQuickFiles([]));
    }
    if (activeTab && !settings?.lite_mode) {
      const symFilter = trimmed.startsWith("@") ? trimmed.slice(1).toLowerCase() : trimmed.toLowerCase();
      ideClient
        .getDocumentOutline(activeTab.path, activeTab.content)
        .then((list) => {
          const filtered = symFilter
            ? list.filter((s) => s.name.toLowerCase().includes(symFilter))
            : list;
          setQuickSymbols(filtered.slice(0, 12));
        })
        .catch(() => setQuickSymbols([]));
    } else {
      setQuickSymbols([]);
    }
  }, [paletteOpen, paletteQuery, activeTab, settings?.lite_mode]);

  useEffect(() => {
    if (!activeTab || settings?.lite_mode) {
      setDiagCounts({ errors: 0, warnings: 0 });
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void ideClient
        .getFileDiagnostics(activeTab.path, activeTab.content)
        .then((items) => {
          if (cancelled) return;
          const errors = items.filter((d) => d.severity === "error").length;
          const warnings = items.filter((d) => d.severity === "warning").length;
          setDiagCounts({ errors, warnings });
        })
        .catch(() => {});
    }, 500);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [activeTab?.path, activeTab?.content, settings?.lite_mode]);

  useEffect(() => {
    let active = true;
    const refreshMem = () => {
      void ideClient
        .getMemoryUsageMb()
        .then((mb) => {
          if (active) setMemoryMb(mb);
        })
        .catch(() => {});
    };
    refreshMem();
    void ideClient
      .dapListBreakpoints()
      .then((list) => {
        if (active) setBreakpoints(list);
      })
      .catch(() => {});
    const timer = window.setInterval(refreshMem, 8000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  const toggleBreakpointAtLine = useCallback(async (targetPath: string, line: number) => {
    try {
      const updated = await ideClient.dapToggleBreakpoint(targetPath, line);
      setBreakpoints(updated);
      setStatusMessage(`Breakpoint alternado em ${targetPath}:${line}`);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (!settings?.auto_save || !activeTab || activeTab.content === activeTab.savedContent) {
      return;
    }
    const timer = window.setTimeout(() => {
      void saveActiveFile();
    }, 650);
    return () => window.clearTimeout(timer);
  }, [settings?.auto_save, activeTab, saveActiveFile]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Shift" && !event.ctrlKey && !event.metaKey && !event.altKey) {
        return;
      }
      lastShiftTapRef.current = 0;

      if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === "f") {
        event.preventDefault();
        setLeftPanel("search");
        setSidebarOpen(true);
      } else if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === "o") {
        event.preventDefault();
        setPaletteQuery("@");
        setPaletteOpen(true);
      } else if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === "z") {
        event.preventDefault();
        toggleZenMode();
      } else if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === "b") {
        event.preventDefault();
        setSidebarOpen((prev) => !prev);
      } else if (event.altKey && event.key === "1") {
        event.preventDefault();
        toggleSidePanel("project");
      } else if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === "g") {
        event.preventDefault();
        setPaletteQuery(":");
        setPaletteOpen(true);
      } else if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === "t") {
        const lastClosed = closedTabPaths[0];
        if (lastClosed) {
          event.preventDefault();
          setClosedTabPaths((prev) => prev.slice(1));
          void openFile(lastClosed);
        }
      } else if ((event.ctrlKey || event.metaKey) && event.key === ",") {
        event.preventDefault();
        setSettingsOpen((prev) => !prev);
      } else if (
        ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === "a") ||
        ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k")
      ) {
        event.preventDefault();
        setPaletteQuery("");
        setPaletteOpen((prev) => !prev);
      } else if (event.altKey && event.key === "F12") {
        event.preventDefault();
        setTerminalOpen((prev) => !prev);
      } else if (event.key === "Escape") {
        setPaletteOpen(false);
        setSettingsOpen(false);
      }
    };

    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === "Shift" && !event.ctrlKey && !event.metaKey && !event.altKey) {
        const now = Date.now();
        if (now - lastShiftTapRef.current <= 360) {
          lastShiftTapRef.current = 0;
          setPaletteQuery("");
          setPaletteOpen((prev) => !prev);
        } else {
          lastShiftTapRef.current = now;
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [closedTabPaths, openFile, toggleSidePanel, toggleZenMode]);

  const handleSearch = async (query: string) => {
    setSearchQuery(query);
    if (!query.trim()) {
      setSearchResults([]);
      return;
    }
    const matches = await ideClient.search(query);
    setSearchResults(matches);
  };

  const switchWorkspace = useCallback(async (targetPath: string) => {
    try {
      const ws = await ideClient.openWorkspaceDir(targetPath);
      const [tree, git, tasks, recent] = await Promise.all([
        ideClient.listTree(),
        ideClient.gitStatus().catch(() => null),
        ideClient.discoverTasks().catch(() => []),
        ideClient.listRecentWorkspaces().catch(() => []),
      ]);
      setWorkspace(ws);
      setEntries(tree);
      setDiscoveredTasks(tasks);
      setRecentWorkspaces(recent);
      setTabs([]);
      setActivePath(null);
      setBranch(git?.is_repo && git.branch ? git.branch : "sem git");
      setWorkspaceModalOpen(false);
      setStatusMessage(`Workspace aberto: ${ws.name}`);
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const runPrimaryTask = useCallback(() => {
    const primary = discoveredTasks[0];
    setTerminalOpen(true);
    if (primary) {
      setRunTrigger((prev) => ({ task: primary, seq: (prev?.seq ?? 0) + 1 }));
    } else {
      setStatusMessage("Terminal aberto — nenhuma tarefa automática detectada neste workspace");
    }
  }, [discoveredTasks]);

  const themeClass = settings?.theme === "grandoj_light" ? "theme-light" : "theme-dark";

  return (
    <div className={`ide-shell ${themeClass}`}>
      <header className="top-toolbar">
        <div className="brand-group">
          <span className="brand-badge">GJ</span>
          <strong>GrandoJ-IDEA</strong>
          <button
            type="button"
            className="workspace-pill workspace-btn"
            onClick={() => {
              setWorkspacePathInput(workspace?.root_path ?? "");
              void ideClient.listRecentWorkspaces().then(setRecentWorkspaces).catch(() => {});
              setWorkspaceModalOpen(true);
            }}
            title="Abrir outra pasta / workspace"
          >
            <FolderOpen size={13} />
            {workspace?.name ?? "carregando..."}
          </button>
          <button
            type="button"
            className="branch-pill workspace-btn"
            onClick={() => {
              setLeftPanel("git");
              setSidebarOpen(true);
            }}
            title="Abrir painel Git Integrado"
          >
            <GitBranch size={13} />
            {branch}
          </button>
          <button
            type="button"
            className={`trust-pill ${workspace?.trust_approved ? "is-trusted" : "is-untrusted"}`}
            onClick={toggleTrust}
            title="Alternar confiança do workspace para execução de tarefas e terminal"
          >
            {workspace?.trust_approved ? <ShieldCheck size={13} /> : <ShieldAlert size={13} />}
            {workspace?.trust_approved ? "Confiável" : "Modo Seguro"}
          </button>
        </div>

        <div className="toolbar-actions">
          <button
            type="button"
            className="toolbar-btn is-run"
            onClick={runPrimaryTask}
            title={
              discoveredTasks[0]
                ? `Executar tarefa principal (${discoveredTasks[0].label})`
                : "Abrir Terminal para executar comandos"
            }
          >
            <Play size={13} />
            {discoveredTasks[0] ? discoveredTasks[0].label : "Executar"}
          </button>
          <button
            type="button"
            className="toolbar-btn"
            onClick={() => {
              setLeftPanel("search");
              setSidebarOpen(true);
            }}
            title="Buscar no projeto (Ctrl+Shift+F)"
          >
            <Search size={14} />
            Buscar
          </button>
          <button
            type="button"
            className="toolbar-btn"
            onClick={() => {
              setPaletteQuery("");
              setPaletteOpen(true);
            }}
            title="Search Everywhere e Ações (Shift+Shift ou Ctrl+K)"
          >
            <Command size={14} />
            Ir / Ações
          </button>
          <button
            type="button"
            className={`toolbar-btn ${settings?.lite_mode ? "is-accent" : ""}`}
            onClick={toggleLiteMode}
            title="Alternar Modo Lite (menor uso de memória)"
          >
            <Zap size={14} />
            {settings?.lite_mode ? "Lite ON" : "Lite"}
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
            className={`toolbar-btn ${zenMode ? "is-accent" : ""}`}
            onClick={toggleZenMode}
            title="Modo Foco / Zen (Ctrl+Shift+Z)"
          >
            {zenMode ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          </button>
          <button
            type="button"
            className="toolbar-btn"
            onClick={toggleTheme}
            title="Alternar tema"
          >
            {settings?.theme === "grandoj_light" ? <Moon size={14} /> : <Sun size={14} />}
          </button>
          <button
            type="button"
            className="toolbar-btn"
            onClick={() => setSettingsOpen(true)}
            title="Configurações (Ctrl+,)"
          >
            <Settings size={14} />
          </button>
        </div>
      </header>

      {workspace && !workspace.trust_approved ? (
        <div className="trust-banner">
          <span>
            Workspace aberto em <strong>Modo Seguro</strong>: comandos no terminal e tarefas do
            projeto só rodam após sua aprovação.
          </span>
          <button type="button" className="mini-btn is-accent" onClick={toggleTrust}>
            Confiar neste workspace
          </button>
        </div>
      ) : null}

      <div className="ide-main">
        <aside className="tool-rail" aria-label="Painéis laterais">
          <button
            type="button"
            className={`rail-btn ${sidebarOpen && leftPanel === "project" ? "is-active" : ""}`}
            onClick={() => toggleSidePanel("project")}
            title="Projeto (Alt+1)"
          >
            <FolderTree size={18} />
          </button>
          <button
            type="button"
            className={`rail-btn ${sidebarOpen && leftPanel === "search" ? "is-active" : ""}`}
            onClick={() => toggleSidePanel("search")}
            title="Buscar (Ctrl+Shift+F)"
          >
            <Search size={18} />
          </button>
          <button
            type="button"
            className={`rail-btn ${sidebarOpen && leftPanel === "git" ? "is-active" : ""}`}
            onClick={() => toggleSidePanel("git")}
            title="Git Integrado"
          >
            <GitBranch size={18} />
          </button>
          <button
            type="button"
            className={`rail-btn ${sidebarOpen && leftPanel === "lsp" ? "is-active" : ""}`}
            onClick={() => toggleSidePanel("lsp")}
            title="Estrutura & LSP"
          >
            <Braces size={18} />
          </button>
          <button
            type="button"
            className={`rail-btn ${sidebarOpen && leftPanel === "http" ? "is-active" : ""}`}
            onClick={() => toggleSidePanel("http")}
            title="Cliente HTTP"
          >
            <Globe size={18} />
          </button>
          <button
            type="button"
            className={`rail-btn ${sidebarOpen && leftPanel === "db" ? "is-active" : ""}`}
            onClick={() => toggleSidePanel("db")}
            title="Banco SQLite"
          >
            <Database size={18} />
          </button>
          <button
            type="button"
            className={`rail-btn ${sidebarOpen && leftPanel === "debug" ? "is-active" : ""}`}
            onClick={() => toggleSidePanel("debug")}
            title="Depurador (DAP)"
          >
            <Bug size={18} />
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
            className={`rail-btn ${sidebarOpen && leftPanel === "ai" ? "is-active" : ""}`}
            onClick={() => toggleSidePanel("ai")}
            title="CreatingJ AI"
          >
            <Sparkles size={18} />
          </button>
        </aside>

        {sidebarOpen ? (
          <>
            <aside className="side-panel" style={{ width: `${sidebarWidth}px` }}>
              {leftPanel === "project" && (
                <>
                  <div className="panel-header">PROJETO</div>
                  <FileTree
                    entries={entries}
                    activePath={activePath}
                    dirtyPaths={dirtyPaths}
                    onOpenFile={(p) => openFile(p)}
                    onCreateFile={handleCreateFile}
                    onCreateDir={handleCreateDir}
                    onRenamePath={handleRenamePath}
                    onDeletePath={handleDeletePath}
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
                        onClick={() => openFile(hit.path, hit.line)}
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
                  onOpenFile={(p) => openFile(p)}
                  onBranchChange={setBranch}
                  onStatusMessage={setStatusMessage}
                />
              )}

              {leftPanel === "lsp" && (
                <LspPanel
                  activePath={activeTab?.path ?? null}
                  activeContent={activeTab?.content ?? ""}
                  cursor={cursor}
                  onJumpToLine={(line) =>
                    setJumpToLine((prev) => ({ line, seq: (prev?.seq ?? 0) + 1 }))
                  }
                />
              )}

              {leftPanel === "http" && (
                <HttpClientPanel
                  activePath={activeTab?.path ?? null}
                  activeContent={activeTab?.content ?? ""}
                  onStatusMessage={setStatusMessage}
                />
              )}

              {leftPanel === "db" && <DbPanel onStatusMessage={setStatusMessage} />}

              {leftPanel === "debug" && (
                <DebugPanel
                  activePath={activeTab?.path ?? null}
                  cursorLine={cursor.line}
                  externalBreakpoints={breakpoints}
                  onBreakpointsUpdated={setBreakpoints}
                  onOpenFileLine={(p, l) => void openFile(p, l)}
                  onStatusMessage={setStatusMessage}
                />
              )}

              {leftPanel === "ai" && (
                <AiPanel
                  activePath={activeTab?.path ?? null}
                  activeContent={activeTab?.content ?? ""}
                  onApplyCodeToActiveFile={(nextContent) => {
                    if (!activeTab) return;
                    setTabs((prev) =>
                      prev.map((tab) =>
                        tab.path === activeTab.path ? { ...tab, content: nextContent } : tab,
                      ),
                    );
                    setStatusMessage(
                      `Patch CreatingJ AI aplicado em ${activeTab.path} (Ctrl+S para salvar)`,
                    );
                  }}
                  onStatusMessage={setStatusMessage}
                />
              )}
            </aside>
            <div
              className="side-resizer"
              role="separator"
              aria-orientation="vertical"
              title="Arrastar para redimensionar painel (Ctrl+B para ocultar)"
              onMouseDown={startSidebarResize}
            />
          </>
        ) : null}

        <main className="editor-workspace">
          <div className="tabs-bar">
            <div className="tabs-scroll">
              {tabs.map((tab) => {
                const isActive = tab.path === activePath;
                const isDirty = tab.content !== tab.savedContent;
                const fileName = tab.path.split("/").pop() ?? tab.path;
                return (
                  <div
                    key={tab.path}
                    className={`editor-tab ${isActive ? "is-active" : ""}`}
                    onClick={() => setActivePath(tab.path)}
                    onAuxClick={(e) => {
                      if (e.button === 1) {
                        e.preventDefault();
                        if (splitPath === tab.path) setSplitPath(null);
                        closeTab(tab.path);
                      }
                    }}
                    title={tab.path}
                  >
                    <span>{fileName}</span>
                    {isDirty ? <span className="dirty-dot" /> : null}
                    <button
                      type="button"
                      className="tab-close"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (splitPath === tab.path) setSplitPath(null);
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
            {tabs.length > 0 ? (
              <div className="dock-actions">
                {tabs.length > 1 ? (
                  <button
                    type="button"
                    className="mini-btn"
                    onClick={() => {
                      if (!activeTab) return;
                      setTabs([activeTab]);
                      setSplitPath(null);
                    }}
                    title="Fechar todas as outras abas"
                  >
                    Fechar outras
                  </button>
                ) : null}
                <button
                  type="button"
                  className="mini-btn"
                  onClick={() => {
                    setTabs([]);
                    setActivePath(null);
                    setSplitPath(null);
                  }}
                  title="Fechar todas as abas"
                >
                  Fechar todas
                </button>
                <button
                  type="button"
                  className={`icon-btn ${splitTab ? "is-split-active" : ""}`}
                  onClick={() => {
                    if (splitTab) {
                      setSplitPath(null);
                    } else {
                      const other = tabs.find((t) => t.path !== activePath) ?? activeTab;
                      if (other) setSplitPath(other.path);
                    }
                  }}
                  title="Dividir Editor (Split)"
                >
                  <Columns2 size={14} />
                </button>
              </div>
            ) : null}
          </div>

          {activeTab ? (
            <>
              <div className="breadcrumbs-bar">
                <span>{workspace?.name ?? "workspace"}</span>
                {activeTab.path.split("/").map((segment, idx) => (
                  <span key={`${segment}-${idx}`} className="crumb-segment">
                    / {segment}
                  </span>
                ))}
              </div>
              <div className={`editor-container ${splitTab ? "is-split" : ""}`}>
                <div className="editor-pane">
                  <CodeEditor
                    path={activeTab.path}
                    value={activeTab.content}
                    theme={settings?.theme ?? "grandoj_dark"}
                    keymapProfile={settings?.keymap ?? "intellij"}
                    fontSize={settings?.font_size ?? 13}
                    tabSize={settings?.tab_size ?? 4}
                    showLineNumbers={settings?.show_line_numbers ?? true}
                    wordWrap={settings?.word_wrap ?? false}
                    liteMode={settings?.lite_mode ?? false}
                    breakpoints={breakpoints
                      .filter((bp) => bp.path === activeTab.path)
                      .map((bp) => bp.line)}
                    jumpToLine={jumpToLine}
                    onChange={(nextValue) => {
                      setTabs((prev) =>
                        prev.map((tab) =>
                          tab.path === activeTab.path ? { ...tab, content: nextValue } : tab,
                        ),
                      );
                    }}
                    onSave={saveActiveFile}
                    onCursorChange={(line, col) => setCursor({ line, col })}
                    onGotoDefinition={(targetPath, line) => void openFile(targetPath, line)}
                    onToggleBreakpoint={(line) => void toggleBreakpointAtLine(activeTab.path, line)}
                  />
                </div>
                {splitTab ? (
                  <div className="editor-pane split-secondary">
                    <div className="split-header">
                      <select
                        value={splitTab.path}
                        onChange={(e) => setSplitPath(e.target.value)}
                        aria-label="Arquivo no painel dividido"
                      >
                        {tabs.map((t) => (
                          <option key={t.path} value={t.path}>
                            {t.path}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        className="icon-btn"
                        onClick={() => setSplitPath(null)}
                        title="Fechar divisão"
                      >
                        <X size={12} />
                      </button>
                    </div>
                    <CodeEditor
                      path={splitTab.path}
                      value={splitTab.content}
                      theme={settings?.theme ?? "grandoj_dark"}
                      keymapProfile={settings?.keymap ?? "intellij"}
                      fontSize={settings?.font_size ?? 13}
                      tabSize={settings?.tab_size ?? 4}
                      showLineNumbers={settings?.show_line_numbers ?? true}
                      wordWrap={settings?.word_wrap ?? false}
                      liteMode={settings?.lite_mode ?? false}
                      breakpoints={breakpoints
                        .filter((bp) => bp.path === splitTab.path)
                        .map((bp) => bp.line)}
                      onChange={(nextValue) => {
                        setTabs((prev) =>
                          prev.map((tab) =>
                            tab.path === splitTab.path ? { ...tab, content: nextValue } : tab,
                          ),
                        );
                      }}
                      onSave={saveActiveFile}
                      onCursorChange={() => {}}
                      onToggleBreakpoint={(line) => void toggleBreakpointAtLine(splitTab.path, line)}
                    />
                  </div>
                ) : null}
              </div>
            </>
          ) : (
            <div className="empty-editor">
              <h2>GrandoJ-IDEA</h2>
              <p>Pressione Ctrl+K para abrir qualquer arquivo ou Ctrl+Shift+F para buscar texto.</p>
            </div>
          )}

          {terminalOpen ? (
            <>
              <div
                className="dock-resizer"
                role="separator"
                aria-orientation="horizontal"
                title="Arrastar para redimensionar terminal"
                onMouseDown={startDockResize}
              />
              <TerminalDock
                height={dockHeight}
                externalRunTrigger={runTrigger}
                onClose={() => setTerminalOpen(false)}
                onStatusMessage={setStatusMessage}
              />
            </>
          ) : null}
        </main>
      </div>

      <footer className="status-bar">
        <div className="status-left">
          <span>{statusMessage}</span>
          <button
            type="button"
            className="status-btn"
            onClick={() => setSettingsOpen(true)}
            title="Abrir Configurações (Ctrl+,)"
          >
            Keymap: {settings?.keymap ?? "intellij"}
          </button>
          <button
            type="button"
            className={`status-btn ${settings?.lite_mode ? "status-accent" : ""}`}
            onClick={() => void toggleLiteMode()}
            title="Alternar Modo Lite (menor consumo de memória)"
          >
            {settings?.lite_mode ? "Modo Lite ON" : "Modo Padrão"}
          </button>
          {activeTab ? (
            <button
              type="button"
              className={`status-btn status-diag ${diagCounts.errors > 0 ? "has-errors" : ""}`}
              onClick={() => {
                setLeftPanel("lsp");
                setSidebarOpen(true);
              }}
              title="Abrir painel Estrutura & LSP / Diagnósticos"
            >
              {diagCounts.errors} err · {diagCounts.warnings} warn
            </button>
          ) : null}
        </div>
        <div className="status-right">
          {activeTab ? (
            <>
              <button
                type="button"
                className="status-btn"
                onClick={() => {
                  setPaletteQuery(":");
                  setPaletteOpen(true);
                }}
                title="Ir para linha (Ctrl+G)"
              >
                Ln {cursor.line}, Col {cursor.col}
              </button>
              <span>{detectLanguageLabel(activeTab.path)}</span>
            </>
          ) : null}
          <span>UTF-8</span>
          {memoryMb !== null ? (
            <button
              type="button"
              className="status-btn"
              onClick={() => void toggleLiteMode()}
              title="Consumo aproximado de memória RAM (clique para alternar Modo Lite)"
            >
              RAM: {Math.round(memoryMb)} MB
            </button>
          ) : null}
          <span className="status-accent">GrandoJ Core</span>
        </div>
      </footer>

      {paletteOpen ? (
        <div className="palette-backdrop" onClick={() => setPaletteOpen(false)}>
          <div
            className="palette-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Busca Universal e Ações"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="panel-header">SEARCH EVERYWHERE &amp; AÇÕES (Shift+Shift / Ctrl+K)</div>
            <div className="search-box">
              <input
                type="text"
                autoFocus
                value={paletteQuery}
                onChange={(e) => setPaletteQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && paletteQuery.trim().startsWith(":") && activeTab) {
                    const lineNum = Number(paletteQuery.trim().slice(1));
                    if (Number.isFinite(lineNum) && lineNum >= 1) {
                      e.preventDefault();
                      setJumpToLine((prev) => ({ line: Math.floor(lineNum), seq: (prev?.seq ?? 0) + 1 }));
                      setPaletteOpen(false);
                    }
                  }
                }}
                placeholder="Arquivo, :linha (Ctrl+G), @símbolo (Ctrl+Shift+O) ou ação..."
              />
            </div>
            <div className="palette-scroll">
              {paletteQuery.trim().startsWith(":") && activeTab ? (
                <button
                  type="button"
                  className="palette-item"
                  onClick={() => {
                    const lineNum = Number(paletteQuery.trim().slice(1));
                    if (Number.isFinite(lineNum) && lineNum >= 1) {
                      setJumpToLine((prev) => ({ line: Math.floor(lineNum), seq: (prev?.seq ?? 0) + 1 }));
                      setPaletteOpen(false);
                    }
                  }}
                >
                  <span>
                    Ir para linha {Math.max(1, Math.floor(Number(paletteQuery.trim().slice(1)) || 1))}
                  </span>
                  <span className="palette-sub">{activeTab.path}</span>
                </button>
              ) : (
                <>
                  <div className="git-section-title">ARQUIVOS ({quickFiles.length})</div>
                  {quickFiles.map((file) => (
                    <button
                      key={file.path}
                      type="button"
                      className="palette-item"
                      onClick={() => {
                        void openFile(file.path);
                        setPaletteOpen(false);
                      }}
                    >
                      <span>{file.name}</span>
                      <span className="palette-sub">{file.path}</span>
                    </button>
                  ))}
                  {quickSymbols.length > 0 ? (
                    <>
                      <div className="git-section-title">SÍMBOLOS ({quickSymbols.length})</div>
                      {quickSymbols.map((sym, idx) => (
                        <button
                          key={`${sym.name}:${sym.line}:${idx}`}
                          type="button"
                          className="palette-item"
                          onClick={() => {
                            setJumpToLine((prev) => ({ line: sym.line, seq: (prev?.seq ?? 0) + 1 }));
                            setPaletteOpen(false);
                          }}
                        >
                          <span>{sym.name}</span>
                          <span className="palette-sub">
                            {sym.kind} · : {sym.line}
                          </span>
                        </button>
                      ))}
                    </>
                  ) : null}
                </>
              )}
              <div className="git-section-title">AÇÕES RÁPIDAS</div>
              <button
                type="button"
                className="palette-item"
                onClick={() => {
                  runPrimaryTask();
                  setPaletteOpen(false);
                }}
              >
                Executar Tarefa Principal ({discoveredTasks[0]?.label ?? "Terminal"})
              </button>
              <button
                type="button"
                className="palette-item"
                onClick={() => {
                  setTerminalOpen((p) => !p);
                  setPaletteOpen(false);
                }}
              >
                Alternar Terminal &amp; Tarefas (Alt+F12)
              </button>
              <button
                type="button"
                className="palette-item"
                onClick={() => {
                  setSidebarOpen((p) => !p);
                  setPaletteOpen(false);
                }}
              >
                Ocultar / Mostrar Barra Lateral (Ctrl+B)
              </button>
              <button
                type="button"
                className="palette-item"
                onClick={() => {
                  setLeftPanel("debug");
                  setSidebarOpen(true);
                  setPaletteOpen(false);
                }}
              >
                Abrir Depurador (DAP)
              </button>
              <button
                type="button"
                className="palette-item"
                onClick={() => {
                  setLeftPanel("ai");
                  setSidebarOpen(true);
                  setPaletteOpen(false);
                }}
              >
                Abrir CreatingJ AI
              </button>
              <button
                type="button"
                className="palette-item"
                onClick={() => {
                  void toggleLiteMode();
                  setPaletteOpen(false);
                }}
              >
                Alternar Modo Lite (Baixo Consumo)
              </button>
              <button
                type="button"
                className="palette-item"
                onClick={() => {
                  void toggleTheme();
                  setPaletteOpen(false);
                }}
              >
                Alternar Tema (GrandoJ Dark / Light)
              </button>
              <button
                type="button"
                className="palette-item"
                onClick={() => {
                  void saveActiveFile();
                  setPaletteOpen(false);
                }}
              >
                Salvar Arquivo Atual (Ctrl+S)
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {settingsOpen && settings ? (
        <SettingsModal
          settings={settings}
          onUpdate={(next) => {
            void ideClient.updateSettings(next).then(setSettings);
          }}
          onClose={() => setSettingsOpen(false)}
        />
      ) : null}

      {workspaceModalOpen ? (
        <div className="palette-backdrop" onClick={() => setWorkspaceModalOpen(false)}>
          <div
            className="settings-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Abrir Pasta ou Workspace"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="panel-header git-header">
              <span>ABRIR PASTA / WORKSPACE</span>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setWorkspaceModalOpen(false)}
              >
                <X size={14} />
              </button>
            </div>
            <div className="settings-body">
              <input
                type="text"
                autoFocus
                className="workspace-path-input"
                value={workspacePathInput}
                onChange={(e) => setWorkspacePathInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void switchWorkspace(workspacePathInput);
                }}
                placeholder="/caminho/absoluto/do/projeto"
              />
              <div className="ai-config-actions">
                <button
                  type="button"
                  className="commit-btn"
                  onClick={() => void switchWorkspace(workspacePathInput)}
                >
                  Abrir Pasta
                </button>
                <button
                  type="button"
                  className="mini-btn"
                  onClick={async () => {
                    const picked = await ideClient.pickWorkspaceFolder();
                    if (picked) {
                      setWorkspacePathInput(picked);
                      await switchWorkspace(picked);
                    }
                  }}
                >
                  Procurar no Sistema...
                </button>
              </div>
              {recentWorkspaces.length > 0 ? (
                <div className="palette-scroll">
                  <div className="git-section-title">PROJETOS RECENTES</div>
                  {recentWorkspaces.map((item) => (
                    <button
                      key={item}
                      type="button"
                      className="palette-item"
                      onClick={() => void switchWorkspace(item)}
                    >
                      <span>{item.split("/").filter(Boolean).pop() ?? item}</span>
                      <span className="palette-sub">{item}</span>
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
