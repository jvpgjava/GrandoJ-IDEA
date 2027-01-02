import {
  AlertTriangle,
  Bookmark,
  Braces,
  Bug,
  ChevronDown,
  ChevronRight,
  Columns2,
  Command,
  Database,
  FolderTree,
  GitBranch,
  Globe,
  ListTodo,
  ListTree,
  Maximize2,
  Minimize2,
  Moon,
  Play,
  Save,
  Search,
  SearchCode,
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
  type DapLaunchConfig,
  type DiscoveredTask,
  type DocumentSymbolItem,
  type FileEntry,
  type GitLineMarker,
  type DiagnosticItem,
  type IdeSettings,
  type IdeTheme,
  type SearchMatch,
  type TodoItem,
  type UsageMatch,
  type WorkspaceInfo,
} from "./bridge/ideClient";
import { AiPanel, type AiExternalAction } from "./components/AiPanel";
import { BookmarksPanel } from "./components/BookmarksPanel";
import { CodeEditor } from "./components/CodeEditor";
import { DbPanel } from "./components/DbPanel";
import { DebugPanel } from "./components/DebugPanel";
import { DiffViewerModal } from "./components/DiffViewerModal";
import { FileTree } from "./components/FileTree";
import { FindUsagesPanel } from "./components/FindUsagesPanel";
import { GitPanel } from "./components/GitPanel";
import { HttpClientPanel } from "./components/HttpClientPanel";
import { LspPanel } from "./components/LspPanel";
import { PasteHistoryModal } from "./components/PasteHistoryModal";
import { type FileDiagnosticsGroup } from "./components/ProblemsPanel";
import { SettingsModal } from "./components/SettingsModal";
import { StructurePanel } from "./components/StructurePanel";
import { TerminalDock } from "./components/TerminalPanel";
import { TodoPanel } from "./components/TodoPanel";
import {
  loadStoredBookmarks,
  saveStoredBookmarks,
  toggleBookmarkEntry,
  type EditorBookmark,
} from "./utils/bookmarks";
import { findActiveSymbolBreadcrumb } from "./utils/breadcrumbs";
import {
  loadClipboardHistory,
  pushClipboardHistory,
  type ClipboardHistoryEntry,
} from "./utils/clipboardHistory";
import {
  filterQuickActions,
  isLineJumpQuery,
  parseLineJumpTarget,
  stepSelectedIndex,
  type PaletteQuickAction,
} from "./utils/commandPalette";
import { FileTypeIcon, projectAvatarStyle, projectInitials } from "./utils/fileIcons";
import { detectLanguageLabel } from "./utils/languages";
import { isValidIdentifier, replaceWholeWordInText } from "./utils/renameSymbol";
import type { TestGutterTarget } from "./utils/testGutter";
import { computeLineDiffMarkers, mergeLineMarkers } from "./utils/vcsGutter";

interface OpenTab {
  path: string;
  content: string;
  savedContent: string;
}

type LeftPanel =
  | "project"
  | "search"
  | "git"
  | "usages"
  | "todo"
  | "structure"
  | "bookmarks"
  | "debug";
type RightPanel = "ai" | "lsp" | "http" | "db";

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
  const [rightPanel, setRightPanel] = useState<RightPanel>("ai");
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [rightSidebarOpen, setRightSidebarOpen] = useState(false);
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => {
    try {
      const saved = Number(window.localStorage.getItem("grandoj:sidebarWidth"));
      if (Number.isFinite(saved) && saved >= 220 && saved <= 520) return saved;
    } catch {
      // ignore storage errors
    }
    return 280;
  });
  const [rightSidebarWidth, setRightSidebarWidth] = useState<number>(() => {
    try {
      const saved = Number(window.localStorage.getItem("grandoj:rightSidebarWidth"));
      if (Number.isFinite(saved) && saved >= 240 && saved <= 540) return saved;
    } catch {
      // ignore storage errors
    }
    return 320;
  });
  const [closedTabPaths, setClosedTabPaths] = useState<string[]>([]);
  const [terminalOpen, setTerminalOpen] = useState(false);
  const [bottomDockView, setBottomDockView] = useState<"terminal" | "problems">("terminal");
  const [branch, setBranch] = useState<string>("main");
  const [cursor, setCursor] = useState<{ line: number; col: number }>({ line: 1, col: 1 });
  const [jumpToLine, setJumpToLine] = useState<{ line: number; seq: number } | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<SearchMatch[]>([]);
  const [usageSymbol, setUsageSymbol] = useState("");
  const [usageMatches, setUsageMatches] = useState<UsageMatch[]>([]);
  const [usageLoading, setUsageLoading] = useState(false);
  const [todoItems, setTodoItems] = useState<TodoItem[]>([]);
  const [todoLoading, setTodoLoading] = useState(false);
  const [bookmarks, setBookmarks] = useState<EditorBookmark[]>([]);
  const [renameDialog, setRenameDialog] = useState<{ oldName: string; usagesCount: number | null } | null>(null);
  const [renameInput, setRenameInput] = useState("");
  const [renameError, setRenameError] = useState<string | null>(null);
  const [renameBusy, setRenameBusy] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState("");
  const [paletteSelectedIndex, setPaletteSelectedIndex] = useState(0);
  const [quickFiles, setQuickFiles] = useState<FileEntry[]>([]);
  const [quickSymbols, setQuickSymbols] = useState<DocumentSymbolItem[]>([]);
  const [activeFileSymbols, setActiveFileSymbols] = useState<DocumentSymbolItem[]>([]);
  const [discoveredTasks, setDiscoveredTasks] = useState<DiscoveredTask[]>([]);
  const [launchConfigs, setLaunchConfigs] = useState<DapLaunchConfig[]>([]);
  const [selectedRunConfigId, setSelectedRunConfigId] = useState<string>("");
  const [runTrigger, setRunTrigger] = useState<{ task: DiscoveredTask; seq: number } | null>(null);
  const [problemsGroups, setProblemsGroups] = useState<FileDiagnosticsGroup[]>([]);
  const [vcsMarkersByPath, setVcsMarkersByPath] = useState<Record<string, GitLineMarker[]>>({});
  const [diagCounts, setDiagCounts] = useState<{ errors: number; warnings: number }>({
    errors: 0,
    warnings: 0,
  });
  const [breakpoints, setBreakpoints] = useState<DapBreakpoint[]>([]);
  const [activeSelection, setActiveSelection] = useState<{
    text: string;
    startLine: number;
    endLine: number;
  } | null>(null);
  const [aiWorkspaceFiles, setAiWorkspaceFiles] = useState<string[]>([]);
  const [aiExternalAction, setAiExternalAction] = useState<AiExternalAction | null>(null);
  const [visualDiff, setVisualDiff] = useState<{ title: string; unifiedDiff: string } | null>(null);
  const [pasteHistoryOpen, setPasteHistoryOpen] = useState(false);
  const [clipboardHistory, setClipboardHistory] = useState<ClipboardHistoryEntry[]>(() =>
    loadClipboardHistory(),
  );
  const [insertClipboardRequest, setInsertClipboardRequest] = useState<{
    text: string;
    seq: number;
  } | null>(null);
  const [memoryMb, setMemoryMb] = useState<number | null>(null);
  const [zenMode, setZenMode] = useState(false);
  const [statusMessage, setStatusMessage] = useState("Pronto");
  const lastShiftTapRef = useRef<number>(0);
  const preZenLayoutRef = useRef<{
    sidebarOpen: boolean;
    rightSidebarOpen: boolean;
    terminalOpen: boolean;
  } | null>(null);

  const toggleZenMode = useCallback(() => {
    if (!zenMode) {
      preZenLayoutRef.current = { sidebarOpen, rightSidebarOpen, terminalOpen };
      setZenMode(true);
      setSidebarOpen(false);
      setRightSidebarOpen(false);
      setTerminalOpen(false);
      setStatusMessage("Modo Foco / Zen ativado (Ctrl+Shift+Z para sair)");
    } else {
      const restored = preZenLayoutRef.current ?? {
        sidebarOpen: true,
        rightSidebarOpen: false,
        terminalOpen: false,
      };
      preZenLayoutRef.current = null;
      setZenMode(false);
      setSidebarOpen(restored.sidebarOpen);
      setRightSidebarOpen(restored.rightSidebarOpen);
      setTerminalOpen(restored.terminalOpen);
      setStatusMessage("Modo Foco / Zen desativado");
    }
  }, [zenMode, sidebarOpen, rightSidebarOpen, terminalOpen]);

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

  const activeTabDiagnostic = useMemo<DiagnosticItem | null>(() => {
    if (!activePath) return null;
    const group = problemsGroups.find((g) => g.path === activePath);
    if (!group || group.items.length === 0) return null;
    return group.items.find((d) => d.line === cursor.line) ?? group.items[0];
  }, [activePath, problemsGroups, cursor.line]);

  useEffect(() => {
    if (!workspace || settings?.lite_mode) return;
    if (!rightSidebarOpen || rightPanel !== "ai") return;
    ideClient
      .findFiles("", 500)
      .then((list) => {
        const fromFind = list.filter((f) => !f.is_dir).map((f) => f.path);
        const fromEntries = entries.filter((e) => !e.is_dir).map((e) => e.path);
        setAiWorkspaceFiles(Array.from(new Set([...fromFind, ...fromEntries])).sort());
      })
      .catch(() => {
        setAiWorkspaceFiles(entries.filter((e) => !e.is_dir).map((e) => e.path));
      });
  }, [workspace, entries, rightSidebarOpen, rightPanel, settings?.lite_mode]);

  const toggleSidePanel = useCallback(
    (panel: LeftPanel) => {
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
    },
    [leftPanel],
  );

  const toggleRightPanel = useCallback(
    (panel: RightPanel) => {
      setRightSidebarOpen((open) => {
        if (!open) {
          setRightPanel(panel);
          return true;
        }
        if (rightPanel === panel) {
          return false;
        }
        setRightPanel(panel);
        return true;
      });
    },
    [rightPanel],
  );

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

  const startRightSidebarResize = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      event.preventDefault();
      const startX = event.clientX;
      const initialWidth = rightSidebarWidth;

      const onMouseMove = (moveEvent: MouseEvent) => {
        const nextWidth = Math.max(240, Math.min(540, initialWidth + (startX - moveEvent.clientX)));
        setRightSidebarWidth(nextWidth);
      };

      const onMouseUp = (upEvent: MouseEvent) => {
        const finalWidth = Math.max(240, Math.min(540, initialWidth + (startX - upEvent.clientX)));
        setRightSidebarWidth(finalWidth);
        try {
          window.localStorage.setItem("grandoj:rightSidebarWidth", String(finalWidth));
        } catch {
          // ignore
        }
        window.removeEventListener("mousemove", onMouseMove);
        window.removeEventListener("mouseup", onMouseUp);
      };

      window.addEventListener("mousemove", onMouseMove);
      window.addEventListener("mouseup", onMouseUp);
    },
    [rightSidebarWidth],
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

  const selectTheme = useCallback(
    async (nextTheme: IdeTheme) => {
      if (!settings) return;
      const updated = await ideClient.updateSettings({ ...settings, theme: nextTheme });
      setSettings(updated);
    },
    [settings],
  );

  const toggleTheme = useCallback(async () => {
    if (!settings) return;
    const isLight = settings.theme === "grandoj_light" || settings.theme === "solarized_light";
    const nextTheme: IdeTheme = isLight ? "grandoj_dark" : "grandoj_light";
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
      const [ws, cfg, tree, git, tasks, launches] = await Promise.all([
        ideClient.getWorkspaceInfo(),
        ideClient.getSettings(),
        ideClient.listTree(),
        ideClient.gitStatus().catch(() => null),
        ideClient.discoverTasks().catch(() => []),
        ideClient.dapLoadLaunchConfigs().catch(() => []),
      ]);
      if (!active) return;
      setWorkspace(ws);
      setSettings(cfg);
      setEntries(tree);
      setDiscoveredTasks(tasks);
      setLaunchConfigs(launches);
      if (tasks[0]) {
        setSelectedRunConfigId(`task:${tasks[0].id}`);
      } else if (launches[0]) {
        setSelectedRunConfigId(`dap:0`);
      }
      setBookmarks(loadStoredBookmarks(`grandoj:bookmarks:${ws.root_path}`));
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
      setActiveFileSymbols([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void ideClient
        .getDocumentOutline(activeTab.path, activeTab.content)
        .then((list) => {
          if (!cancelled) setActiveFileSymbols(list);
        })
        .catch(() => {
          if (!cancelled) setActiveFileSymbols([]);
        });
    }, 320);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [activeTab, settings?.lite_mode]);

  const activeSymbolBreadcrumb = useMemo(
    () => findActiveSymbolBreadcrumb(activeFileSymbols, cursor.line),
    [activeFileSymbols, cursor.line],
  );

  useEffect(() => {
    if (tabs.length === 0 || settings?.lite_mode) {
      setProblemsGroups([]);
      setDiagCounts({ errors: 0, warnings: 0 });
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void Promise.all(
        tabs.map(async (tab) => {
          const items = await ideClient
            .getFileDiagnostics(tab.path, tab.content)
            .catch(() => []);
          return { path: tab.path, items };
        }),
      ).then((groups) => {
        if (cancelled) return;
        setProblemsGroups(groups);
        let errors = 0;
        let warnings = 0;
        for (const g of groups) {
          for (const d of g.items) {
            if (d.severity === "error") errors++;
            else if (d.severity === "warning") warnings++;
          }
        }
        setDiagCounts({ errors, warnings });
      });
    }, 450);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [tabs, settings?.lite_mode]);

  useEffect(() => {
    if (!activeTab) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void ideClient
        .gitLineMarkers(activeTab.path)
        .then((diskMarkers) => {
          if (cancelled) return;
          const unsaved = computeLineDiffMarkers(activeTab.savedContent, activeTab.content);
          const merged = mergeLineMarkers(diskMarkers, unsaved);
          setVcsMarkersByPath((prev) => ({ ...prev, [activeTab.path]: merged }));
        })
        .catch(() => {});
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [activeTab?.path, activeTab?.content, activeTab?.savedContent]);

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

  useEffect(() => {
    if (settings?.lite_mode) return;
    let active = true;
    let lastStamp = "";

    const checkStamp = async (forceRefresh = false) => {
      try {
        const nextStamp = await ideClient.getWorkspaceStamp();
        if (!active) return;
        if (lastStamp && nextStamp !== lastStamp) {
          const [tree, git] = await Promise.all([
            ideClient.listTree(),
            ideClient.gitStatus().catch(() => null),
          ]);
          if (!active) return;
          setEntries(tree);
          if (git?.is_repo && git.branch) {
            setBranch(git.branch);
          }
        } else if (forceRefresh && !lastStamp) {
          lastStamp = nextStamp;
        }
        lastStamp = nextStamp;
      } catch {
        // ignore transient watcher errors
      }
    };

    void checkStamp(true);
    const onFocus = () => void checkStamp(false);
    window.addEventListener("focus", onFocus);
    const timer = window.setInterval(() => void checkStamp(false), 4000);
    return () => {
      active = false;
      window.removeEventListener("focus", onFocus);
      window.clearInterval(timer);
    };
  }, [settings?.lite_mode, workspace?.root_path]);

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
        setZenMode(false);
        setLeftPanel("search");
        setSidebarOpen(true);
      } else if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === "o") {
        event.preventDefault();
        setPaletteQuery("@");
        setPaletteSelectedIndex(0);
        setPaletteOpen(true);
      } else if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === "z") {
        event.preventDefault();
        toggleZenMode();
      } else if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === "b") {
        event.preventDefault();
        setZenMode(false);
        setSidebarOpen((prev) => !prev);
      } else if (event.altKey && event.key === "1") {
        event.preventDefault();
        setZenMode(false);
        toggleSidePanel("project");
      } else if (event.altKey && event.key === "6") {
        event.preventDefault();
        setZenMode(false);
        if (terminalOpen && bottomDockView === "problems") {
          setTerminalOpen(false);
        } else {
          setBottomDockView("problems");
          setTerminalOpen(true);
        }
      } else if (event.altKey && event.key === "7") {
        event.preventDefault();
        setZenMode(false);
        toggleSidePanel("structure");
      } else if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === "g") {
        event.preventDefault();
        setPaletteQuery(":");
        setPaletteSelectedIndex(0);
        setPaletteOpen(true);
      } else if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === "v") {
        event.preventDefault();
        setPasteHistoryOpen((prev) => !prev);
      } else if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === "t") {
        const lastClosed = closedTabPaths[0];
        if (lastClosed) {
          event.preventDefault();
          setClosedTabPaths((prev) => prev.slice(1));
          void openFile(lastClosed);
        }
      } else if (event.altKey && !event.ctrlKey && !event.metaKey && event.key.toLowerCase() === "w") {
        if (activePath) {
          event.preventDefault();
          if (splitPath === activePath) setSplitPath(null);
          closeTab(activePath);
        }
      } else if (
        event.altKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        (event.key === "ArrowLeft" || event.key === "ArrowRight")
      ) {
        if (tabs.length > 1 && activePath) {
          event.preventDefault();
          const idx = tabs.findIndex((t) => t.path === activePath);
          if (idx >= 0) {
            const delta = event.key === "ArrowRight" ? 1 : -1;
            const nextIdx = (idx + delta + tabs.length) % tabs.length;
            setActivePath(tabs[nextIdx].path);
          }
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
        setPaletteSelectedIndex(0);
        setPaletteOpen((prev) => !prev);
      } else if (event.altKey && event.key === "F12") {
        event.preventDefault();
        setZenMode(false);
        if (terminalOpen && bottomDockView === "terminal") {
          setTerminalOpen(false);
        } else {
          setBottomDockView("terminal");
          setTerminalOpen(true);
        }
      } else if (event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey && event.key === "F11") {
        event.preventDefault();
        setZenMode(false);
        toggleSidePanel("bookmarks");
      } else if (event.key === "Escape") {
        setPaletteOpen(false);
        setSettingsOpen(false);
        setRenameDialog(null);
      }
    };

    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === "Shift" && !event.ctrlKey && !event.metaKey && !event.altKey) {
        const now = Date.now();
        if (now - lastShiftTapRef.current <= 360) {
          lastShiftTapRef.current = 0;
          setPaletteQuery("");
          setPaletteSelectedIndex(0);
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
  }, [
    activePath,
    bottomDockView,
    closedTabPaths,
    closeTab,
    openFile,
    splitPath,
    tabs,
    terminalOpen,
    toggleSidePanel,
    toggleZenMode,
  ]);

  const handleSearch = async (query: string) => {
    setSearchQuery(query);
    if (!query.trim()) {
      setSearchResults([]);
      return;
    }
    const matches = await ideClient.search(query);
    setSearchResults(matches);
  };

  const runFindUsages = useCallback(async (symbol: string) => {
    const clean = symbol.trim();
    setZenMode(false);
    setLeftPanel("usages");
    setSidebarOpen(true);
    setUsageSymbol(clean);
    if (!clean) {
      setUsageMatches([]);
      return;
    }
    setUsageLoading(true);
    try {
      const hits = await ideClient.findUsages(clean);
      setUsageMatches(hits);
      setStatusMessage(`Find Usages '${clean}': ${hits.length} ocorrência(s)`);
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setUsageLoading(false);
    }
  }, []);

  const refreshTodos = useCallback(async () => {
    setTodoLoading(true);
    try {
      const list = await ideClient.scanTodos();
      setTodoItems(list);
      setStatusMessage(`TODO / FIXME: ${list.length} item(ns) no workspace`);
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setTodoLoading(false);
    }
  }, []);

  const openRenameDialog = useCallback((symbol: string) => {
    const clean = symbol.trim();
    if (!isValidIdentifier(clean)) {
      setStatusMessage("Selecione um identificador válido para renomear (Shift+F6)");
      return;
    }
    setRenameInput(clean);
    setRenameError(null);
    setRenameDialog({ oldName: clean, usagesCount: null });
    void ideClient
      .findUsages(clean, 500)
      .then((hits) => {
        setRenameDialog((curr) =>
          curr && curr.oldName === clean ? { ...curr, usagesCount: hits.length } : curr,
        );
      })
      .catch(() => {});
  }, []);

  const confirmRenameSymbol = useCallback(async () => {
    if (!renameDialog || renameBusy) return;
    const oldName = renameDialog.oldName;
    const newName = renameInput.trim();
    if (!isValidIdentifier(newName)) {
      setRenameError("Use apenas letras, números e '_' (sem iniciar por número).");
      return;
    }
    if (newName === oldName) {
      setRenameDialog(null);
      return;
    }

    setRenameBusy(true);
    setRenameError(null);
    try {
      const diskResult = await ideClient.renameSymbol(oldName, newName);
      const updatedSet = new Set(diskResult.files_updated);
      let tabReplacements = 0;

      setTabs((prev) =>
        prev.map((tab) => {
          const { nextText, count } = replaceWholeWordInText(tab.content, oldName, newName);
          if (count === 0) return tab;
          tabReplacements += count;
          const nextSaved = updatedSet.has(tab.path)
            ? replaceWholeWordInText(tab.savedContent, oldName, newName).nextText
            : tab.savedContent;
          return { ...tab, content: nextText, savedContent: nextSaved };
        }),
      );

      const total = Math.max(diskResult.replacements, tabReplacements);
      setRenameDialog(null);
      setStatusMessage(
        `Renomeado '${oldName}' → '${newName}' (${total} ocorrência(s) em ${diskResult.files_updated.length} arquivo(s))`,
      );
    } catch (err) {
      setRenameError(err instanceof Error ? err.message : String(err));
    } finally {
      setRenameBusy(false);
    }
  }, [renameBusy, renameDialog, renameInput]);

  const toggleBookmarkAtLine = useCallback(
    (targetPath: string, line: number, preview: string) => {
      const storageKey = `grandoj:bookmarks:${workspace?.root_path ?? "default"}`;
      setBookmarks((prev) => {
        const { next, added } = toggleBookmarkEntry(prev, targetPath, line, preview);
        saveStoredBookmarks(storageKey, next);
        setStatusMessage(
          added
            ? `Bookmark adicionado em ${targetPath}:${line}`
            : `Bookmark removido de ${targetPath}:${line}`,
        );
        return next;
      });
    },
    [workspace?.root_path],
  );

  const clearAllBookmarks = useCallback(() => {
    const storageKey = `grandoj:bookmarks:${workspace?.root_path ?? "default"}`;
    setBookmarks([]);
    saveStoredBookmarks(storageKey, []);
    setStatusMessage("Todos os bookmarks removidos");
  }, [workspace?.root_path]);

  const openOrCreateLaunchJson = useCallback(async () => {
    const launchPath = ".grandoj/launch.json";
    try {
      const exists = entries.some((e) => !e.is_dir && e.path === launchPath);
      if (!exists) {
        const hasDir = entries.some((e) => e.is_dir && e.path === ".grandoj");
        if (!hasDir) {
          await ideClient.createDir(".grandoj").catch(() => {});
        }
        const template = JSON.stringify(
          {
            configurations: [
              {
                name: "Debug Projeto (codelldb)",
                adapter: "codelldb",
                program: "target/debug/app",
                args: [],
              },
            ],
          },
          null,
          2,
        );
        await ideClient.createFile(launchPath, `${template}\n`).catch(() => {});
        await refreshTree();
      }
      await openFile(launchPath);
      const updated = await ideClient.dapLoadLaunchConfigs().catch(() => []);
      setLaunchConfigs(updated);
      setStatusMessage("Configurações em .grandoj/launch.json");
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : String(err));
    }
  }, [entries, openFile, refreshTree]);

  const switchWorkspace = useCallback(async (targetPath: string) => {
    try {
      const ws = await ideClient.openWorkspaceDir(targetPath);
      const [tree, git, tasks, launches, recent] = await Promise.all([
        ideClient.listTree(),
        ideClient.gitStatus().catch(() => null),
        ideClient.discoverTasks().catch(() => []),
        ideClient.dapLoadLaunchConfigs().catch(() => []),
        ideClient.listRecentWorkspaces().catch(() => []),
      ]);
      setWorkspace(ws);
      setEntries(tree);
      setDiscoveredTasks(tasks);
      setLaunchConfigs(launches);
      setSelectedRunConfigId(
        tasks[0] ? `task:${tasks[0].id}` : launches[0] ? "dap:0" : "",
      );
      setBookmarks(loadStoredBookmarks(`grandoj:bookmarks:${ws.root_path}`));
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
    if (selectedRunConfigId.startsWith("dap:")) {
      const idx = Number(selectedRunConfigId.slice(4));
      const cfg = launchConfigs[idx];
      if (cfg) {
        setZenMode(false);
        setLeftPanel("debug");
        setSidebarOpen(true);
        void ideClient
          .dapStart(cfg.adapter, cfg.program, cfg.args)
          .then(() => {
            setStatusMessage(`Debug iniciado: ${cfg.name}`);
          })
          .catch((err) => {
            setStatusMessage(err instanceof Error ? err.message : String(err));
          });
        return;
      }
    }

    const chosenTask =
      discoveredTasks.find((t) => `task:${t.id}` === selectedRunConfigId) ?? discoveredTasks[0];
    setZenMode(false);
    setBottomDockView("terminal");
    setTerminalOpen(true);
    if (chosenTask) {
      setRunTrigger((prev) => ({ task: chosenTask, seq: (prev?.seq ?? 0) + 1 }));
    } else {
      setStatusMessage("Terminal aberto — nenhuma tarefa automática detectada neste workspace");
    }
  }, [discoveredTasks, launchConfigs, selectedRunConfigId]);

  const diagnosticsByPath = useMemo(() => {
    const map: Record<string, DiagnosticItem[]> = {};
    for (const group of problemsGroups) {
      map[group.path] = group.items;
    }
    return map;
  }, [problemsGroups]);

  const runGutterTarget = useCallback((filePath: string, target: TestGutterTarget) => {
    const lower = filePath.toLowerCase();
    let task: DiscoveredTask = {
      id: `gutter-${target.kind}-${target.line}`,
      label: `${target.kind === "main" ? "Executar" : "Testar"} ${target.name}`,
      program: "cargo",
      args: target.kind === "main" ? ["run"] : ["test", target.name],
      source: "gutter",
    };

    if (/\.(ts|tsx|js|jsx|mts|cts)$/.test(lower)) {
      task = {
        ...task,
        program: "npx",
        args: ["vitest", "run", "-t", target.name],
      };
    } else if (lower.endsWith(".py")) {
      task = {
        ...task,
        program: target.kind === "main" ? "python3" : "pytest",
        args: target.kind === "main" ? [filePath] : ["-k", target.name],
      };
    } else if (lower.endsWith(".go")) {
      task = {
        ...task,
        program: "go",
        args:
          target.kind === "main"
            ? ["run", "."]
            : ["test", "-run", `^${target.name}$`, "./..."],
      };
    } else if (lower.endsWith(".java") || lower.endsWith(".kt")) {
      task = {
        ...task,
        program: "mvn",
        args: ["test", `-Dtest=*#${target.name}`],
      };
    }

    setZenMode(false);
    setBottomDockView("terminal");
    setTerminalOpen(true);
    setRunTrigger((prev) => ({ task, seq: (prev?.seq ?? 0) + 1 }));
    setStatusMessage(`Executando ${task.program} ${task.args.join(" ")}`);
  }, []);

  const askAiFromIntention = useCallback((prompt: string) => {
    setZenMode(false);
    setRightPanel("ai");
    setRightSidebarOpen(true);
    const kind = prompt.startsWith("Corrija") ? "explain_error" : "explain";
    setAiExternalAction((prev) => ({ kind, seq: (prev?.seq ?? 0) + 1 }));
  }, []);

  const paletteQuickActions = useMemo<PaletteQuickAction[]>(() => {
    const actions: PaletteQuickAction[] = [
      {
        id: "run-primary",
        label: `Executar Configuração (${discoveredTasks[0]?.label ?? "Terminal"})`,
        keywords: "run play terminal cargo test launch",
        run: () => runPrimaryTask(),
      },
      {
        id: "toggle-terminal",
        label: "Alternar Terminal & Tarefas",
        shortcut: "Alt+F12",
        keywords: "terminal console test runner tasks",
        run: () => {
          setZenMode(false);
          setBottomDockView("terminal");
          setTerminalOpen((p) => !p);
        },
      },
      {
        id: "toggle-problems",
        label: "Abrir Painel Problemas",
        shortcut: "Alt+6",
        keywords: "problems diagnostics errors warnings lint",
        run: () => {
          setZenMode(false);
          setBottomDockView("problems");
          setTerminalOpen(true);
        },
      },
      {
        id: "open-structure",
        label: "Abrir Structure (Símbolos do Arquivo)",
        shortcut: "Alt+7",
        keywords: "structure outline symbols functions structs",
        run: () => {
          setZenMode(false);
          setLeftPanel("structure");
          setSidebarOpen(true);
        },
      },
      {
        id: "open-bookmarks",
        label: "Abrir Bookmarks",
        shortcut: "Shift+F11",
        keywords: "bookmarks marcadores linhas f11",
        run: () => {
          setZenMode(false);
          setLeftPanel("bookmarks");
          setSidebarOpen(true);
        },
      },
      {
        id: "toggle-sidebar",
        label: "Ocultar / Mostrar Barra Lateral",
        shortcut: "Ctrl+B",
        keywords: "sidebar project explorer",
        run: () => {
          setZenMode(false);
          setSidebarOpen((p) => !p);
        },
      },
      {
        id: "toggle-zen",
        label: "Alternar Modo Foco / Zen",
        shortcut: "Ctrl+Shift+Z",
        keywords: "zen focus distraction free",
        run: () => toggleZenMode(),
      },
      {
        id: "clipboard-history",
        label: "Colar do Histórico (Clipboard History)",
        shortcut: "Ctrl+Shift+V",
        keywords: "paste clipboard history copy",
        run: () => setPasteHistoryOpen(true),
      },
      {
        id: "git-visual-diff",
        label: "Comparar Alterações do Arquivo no Git (Diff Visual)",
        keywords: "diff git compare side by side visual",
        run: () => {
          if (!activeTab) {
            setStatusMessage("Abra um arquivo para visualizar o diff Git.");
            return;
          }
          void ideClient
            .gitDiff(activeTab.path, false)
            .then((diff) =>
              setVisualDiff({
                title: `${activeTab.path} (Working Tree)`,
                unifiedDiff: diff || "(sem diferenças em relação ao HEAD)",
              }),
            )
            .catch((err) =>
              setStatusMessage(err instanceof Error ? err.message : String(err)),
            );
        },
      },
      {
        id: "toggle-split",
        label: splitTab ? "Fechar Split do Editor" : "Dividir Editor (Split)",
        keywords: "split columns pane side by side",
        run: () => {
          if (splitTab) {
            setSplitPath(null);
          } else {
            const other = tabs.find((t) => t.path !== activePath) ?? activeTab;
            if (other) setSplitPath(other.path);
          }
        },
      },
      {
        id: "open-usages",
        label: "Abrir Find Usages",
        shortcut: "Alt+F7",
        keywords: "find usages references symbol",
        run: () => {
          setZenMode(false);
          setLeftPanel("usages");
          setSidebarOpen(true);
        },
      },
      {
        id: "open-todo",
        label: "Abrir TODO / FIXME Scanner",
        keywords: "todo fixme hack bug comments",
        run: () => {
          setZenMode(false);
          setLeftPanel("todo");
          setSidebarOpen(true);
          void refreshTodos();
        },
      },
      {
        id: "open-debug",
        label: "Abrir Depurador (DAP)",
        keywords: "debug breakpoints call stack",
        run: () => {
          setZenMode(false);
          setLeftPanel("debug");
          setSidebarOpen(true);
        },
      },
      {
        id: "open-ai",
        label: "Abrir CreatingJ AI",
        keywords: "ai chat assistant creatingj",
        run: () => {
          setZenMode(false);
          setRightPanel("ai");
          setRightSidebarOpen(true);
        },
      },
      {
        id: "ai-explain",
        label: "CreatingJ AI: Explicar Seleção ou Arquivo",
        keywords: "ai explain selection file creatingj",
        run: () => {
          setZenMode(false);
          setRightPanel("ai");
          setRightSidebarOpen(true);
          setAiExternalAction((prev) => ({ kind: "explain", seq: (prev?.seq ?? 0) + 1 }));
        },
      },
      {
        id: "ai-refactor",
        label: "CreatingJ AI: Refatorar Seleção (Preview por Hunk)",
        keywords: "ai refactor diff hunk creatingj",
        run: () => {
          setZenMode(false);
          setRightPanel("ai");
          setRightSidebarOpen(true);
          setAiExternalAction((prev) => ({ kind: "refactor", seq: (prev?.seq ?? 0) + 1 }));
        },
      },
      {
        id: "ai-test",
        label: "CreatingJ AI: Gerar Testes",
        keywords: "ai generate tests creatingj",
        run: () => {
          setZenMode(false);
          setRightPanel("ai");
          setRightSidebarOpen(true);
          setAiExternalAction((prev) => ({ kind: "test", seq: (prev?.seq ?? 0) + 1 }));
        },
      },
      {
        id: "ai-agent",
        label: "CreatingJ AI: Pedir Plano ao Agente",
        keywords: "ai agent plan rag creatingj",
        run: () => {
          setZenMode(false);
          setRightPanel("ai");
          setRightSidebarOpen(true);
          setAiExternalAction((prev) => ({ kind: "agent", seq: (prev?.seq ?? 0) + 1 }));
        },
      },
      {
        id: "open-lsp",
        label: "Abrir Estrutura & LSP",
        keywords: "lsp outline symbols diagnostics",
        run: () => {
          setZenMode(false);
          setRightPanel("lsp");
          setRightSidebarOpen(true);
        },
      },
      {
        id: "toggle-lite",
        label: "Alternar Modo Lite (Baixo Consumo)",
        keywords: "lite memory ram performance",
        run: () => {
          void toggleLiteMode();
        },
      },
      {
        id: "toggle-theme",
        label: "Alternar Tema (GrandoJ Dark / Light)",
        keywords: "theme dark light islands",
        run: () => {
          void toggleTheme();
        },
      },
      {
        id: "theme-hc",
        label: "Tema: OpenIDEA High Contrast",
        keywords: "theme high contrast dark-hc",
        run: () => {
          void selectTheme("grandoj_hc");
        },
      },
      {
        id: "theme-solarized-dark",
        label: "Tema: Solarized Dark",
        keywords: "theme solarized dark",
        run: () => {
          void selectTheme("solarized_dark");
        },
      },
      {
        id: "theme-solarized-light",
        label: "Tema: Solarized Light",
        keywords: "theme solarized light",
        run: () => {
          void selectTheme("solarized_light");
        },
      },
      {
        id: "save-file",
        label: "Salvar Arquivo Atual",
        shortcut: "Ctrl+S",
        keywords: "save write",
        run: () => {
          void saveActiveFile();
        },
      },
    ];
    if (closedTabPaths.length > 0) {
      actions.push({
        id: "reopen-tab",
        label: "Reabrir Última Aba Fechada",
        shortcut: "Ctrl+Shift+T",
        keywords: "reopen tab undo",
        run: () => {
          const lastClosed = closedTabPaths[0];
          if (lastClosed) {
            setClosedTabPaths((prev) => prev.slice(1));
            void openFile(lastClosed);
          }
        },
      });
    }
    if (tabs.length > 0) {
      actions.push({
        id: "close-all-tabs",
        label: "Fechar Todas as Abas",
        keywords: "close tabs clear",
        run: () => {
          setTabs([]);
          setActivePath(null);
          setSplitPath(null);
        },
      });
    }
    return actions;
  }, [
    activePath,
    activeTab,
    closedTabPaths,
    discoveredTasks,
    openFile,
    refreshTodos,
    runPrimaryTask,
    saveActiveFile,
    selectTheme,
    splitTab,
    tabs,
    toggleLiteMode,
    toggleTheme,
    toggleZenMode,
  ]);

  const filteredQuickActions = useMemo(
    () => filterQuickActions(paletteQuickActions, paletteQuery),
    [paletteQuickActions, paletteQuery],
  );

  const paletteEntries = useMemo(() => {
    const items: Array<{ id: string; run: () => void }> = [];
    if (isLineJumpQuery(paletteQuery) && activeTab) {
      const targetLine = parseLineJumpTarget(paletteQuery);
      items.push({
        id: "line-jump",
        run: () => {
          if (targetLine !== null) {
            setJumpToLine((prev) => ({ line: targetLine, seq: (prev?.seq ?? 0) + 1 }));
            setPaletteOpen(false);
          }
        },
      });
      return items;
    }
    for (const file of quickFiles) {
      items.push({
        id: `file:${file.path}`,
        run: () => {
          void openFile(file.path);
          setPaletteOpen(false);
        },
      });
    }
    for (let idx = 0; idx < quickSymbols.length; idx += 1) {
      const sym = quickSymbols[idx];
      items.push({
        id: `sym:${sym.name}:${sym.line}:${idx}`,
        run: () => {
          setJumpToLine((prev) => ({ line: sym.line, seq: (prev?.seq ?? 0) + 1 }));
          setPaletteOpen(false);
        },
      });
    }
    for (const action of filteredQuickActions) {
      items.push({
        id: `action:${action.id}`,
        run: () => {
          action.run();
          setPaletteOpen(false);
        },
      });
    }
    return items;
  }, [activeTab, filteredQuickActions, openFile, paletteQuery, quickFiles, quickSymbols]);

  useEffect(() => {
    setPaletteSelectedIndex(0);
  }, [paletteOpen, paletteQuery]);

  useEffect(() => {
    if (paletteEntries.length === 0) {
      setPaletteSelectedIndex(0);
    } else if (paletteSelectedIndex >= paletteEntries.length) {
      setPaletteSelectedIndex(paletteEntries.length - 1);
    }
  }, [paletteEntries.length, paletteSelectedIndex]);

  const themeClassMap: Record<IdeTheme, string> = {
    grandoj_dark: "theme-dark",
    grandoj_light: "theme-light",
    grandoj_hc: "theme-hc",
    solarized_dark: "theme-solarized-dark",
    solarized_light: "theme-solarized-light",
  };
  const themeClass = themeClassMap[settings?.theme ?? "grandoj_dark"] ?? "theme-dark";

  return (
    <div className={`ide-shell ${themeClass}`}>
      <header className="top-toolbar">
        <div className="brand-group">
          <button
            type="button"
            className="workspace-pill workspace-btn"
            onClick={() => {
              setWorkspacePathInput(workspace?.root_path ?? "");
              void ideClient.listRecentWorkspaces().then(setRecentWorkspaces).catch(() => {});
              setWorkspaceModalOpen(true);
            }}
            title="GrandoJ-IDEA — Abrir outra pasta / workspace"
          >
            <span
              className="brand-badge"
              style={projectAvatarStyle(workspace?.name ?? "GrandoJ-IDEA")}
            >
              {projectInitials(workspace?.name ?? "GrandoJ-IDEA")}
            </span>
            <span>{workspace?.name ?? "GrandoJ-IDEA"}</span>
            <ChevronDown size={13} />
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
            <span>{branch}</span>
            <ChevronDown size={13} />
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
          <div className="run-config-group">
            <select
              className="run-config-select"
              aria-label="Configuração de Execução"
              value={selectedRunConfigId}
              onChange={(e) => {
                if (e.target.value === "__edit_launch__") {
                  void openOrCreateLaunchJson();
                  return;
                }
                setSelectedRunConfigId(e.target.value);
              }}
            >
              {discoveredTasks.length === 0 && launchConfigs.length === 0 ? (
                <option value="">Terminal</option>
              ) : null}
              {discoveredTasks.map((t) => (
                <option key={t.id} value={`task:${t.id}`}>
                  {t.label}
                </option>
              ))}
              {launchConfigs.map((cfg, idx) => (
                <option key={`${cfg.name}:${idx}`} value={`dap:${idx}`}>
                  Debug: {cfg.name}
                </option>
              ))}
              <option value="__edit_launch__">Configurar (.grandoj/launch.json)...</option>
            </select>
            <button
              type="button"
              className="run-config-play"
              onClick={runPrimaryTask}
              title="Executar configuração selecionada"
            >
              <Play size={13} />
            </button>
          </div>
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
            {settings?.theme === "grandoj_light" || settings?.theme === "solarized_light" ? (
              <Moon size={14} />
            ) : (
              <Sun size={14} />
            )}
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
        {!zenMode ? (
          <aside className="tool-rail" aria-label="Painéis da esquerda">
            <button
              type="button"
              className={`rail-btn ${sidebarOpen && leftPanel === "project" ? "is-active" : ""}`}
              onClick={() => toggleSidePanel("project")}
              title="Projeto (Alt+1)"
            >
              <FolderTree size={16} />
              <span className="rail-label">Projeto</span>
            </button>
            <button
              type="button"
              className={`rail-btn ${sidebarOpen && leftPanel === "search" ? "is-active" : ""}`}
              onClick={() => toggleSidePanel("search")}
              title="Buscar (Ctrl+Shift+F)"
            >
              <Search size={16} />
              <span className="rail-label">Buscar</span>
            </button>
            <button
              type="button"
              className={`rail-btn ${sidebarOpen && leftPanel === "git" ? "is-active" : ""}`}
              onClick={() => toggleSidePanel("git")}
              title="Git Integrado"
            >
              <GitBranch size={16} />
              <span className="rail-label">Git</span>
            </button>
            <button
              type="button"
              className={`rail-btn ${sidebarOpen && leftPanel === "usages" ? "is-active" : ""}`}
              onClick={() => toggleSidePanel("usages")}
              title="Find Usages (Alt+F7)"
            >
              <SearchCode size={16} />
              <span className="rail-label">Usos</span>
            </button>
            <button
              type="button"
              className={`rail-btn ${sidebarOpen && leftPanel === "todo" ? "is-active" : ""}`}
              onClick={() => {
                toggleSidePanel("todo");
                void refreshTodos();
              }}
              title="TODO / FIXME Scanner"
            >
              <ListTodo size={16} />
              <span className="rail-label">TODO</span>
            </button>
            <button
              type="button"
              className={`rail-btn ${sidebarOpen && leftPanel === "structure" ? "is-active" : ""}`}
              onClick={() => toggleSidePanel("structure")}
              title="Structure (Alt+7)"
            >
              <ListTree size={16} />
              <span className="rail-label">Estrut.</span>
            </button>
            <button
              type="button"
              className={`rail-btn ${sidebarOpen && leftPanel === "bookmarks" ? "is-active" : ""}`}
              onClick={() => toggleSidePanel("bookmarks")}
              title="Bookmarks (Shift+F11)"
            >
              <Bookmark size={16} />
              <span className="rail-label">Marcad.</span>
            </button>
            <button
              type="button"
              className={`rail-btn ${sidebarOpen && leftPanel === "debug" ? "is-active" : ""}`}
              onClick={() => toggleSidePanel("debug")}
              title="Depurador (DAP)"
            >
              <Bug size={16} />
              <span className="rail-label">Debug</span>
            </button>
            <div className="rail-separator" role="separator" />
            <button
              type="button"
              className={`rail-btn ${terminalOpen && bottomDockView === "terminal" ? "is-active" : ""}`}
              onClick={() => {
                if (terminalOpen && bottomDockView === "terminal") {
                  setTerminalOpen(false);
                } else {
                  setBottomDockView("terminal");
                  setTerminalOpen(true);
                }
              }}
              title="Terminal e Tarefas (Alt+F12)"
            >
              <Terminal size={16} />
              <span className="rail-label">Terminal</span>
            </button>
            <button
              type="button"
              className={`rail-btn ${terminalOpen && bottomDockView === "problems" ? "is-active" : ""}`}
              onClick={() => {
                if (terminalOpen && bottomDockView === "problems") {
                  setTerminalOpen(false);
                } else {
                  setBottomDockView("problems");
                  setTerminalOpen(true);
                }
              }}
              title="Problemas e Diagnósticos (Alt+6)"
            >
              <AlertTriangle size={16} />
              <span className="rail-label">Alertas</span>
            </button>
          </aside>
        ) : null}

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
                  onOpenVisualDiff={(title, unifiedDiff) => setVisualDiff({ title, unifiedDiff })}
                />
              )}

              {leftPanel === "usages" && (
                <FindUsagesPanel
                  symbolQuery={usageSymbol}
                  usages={usageMatches}
                  loading={usageLoading}
                  onSearchSymbol={(sym) => void runFindUsages(sym)}
                  onOpenLocation={(p, l) => void openFile(p, l)}
                />
              )}

              {leftPanel === "todo" && (
                <TodoPanel
                  items={todoItems}
                  loading={todoLoading}
                  onRefresh={() => void refreshTodos()}
                  onOpenLocation={(p, l) => void openFile(p, l)}
                />
              )}

              {leftPanel === "structure" && (
                <StructurePanel
                  activePath={activeTab?.path ?? null}
                  activeContent={activeTab?.content ?? ""}
                  cursorLine={cursor.line}
                  onJumpToLine={(line) =>
                    setJumpToLine((prev) => ({ line, seq: (prev?.seq ?? 0) + 1 }))
                  }
                  onRenameSymbol={(sym) => openRenameDialog(sym)}
                />
              )}

              {leftPanel === "bookmarks" && (
                <BookmarksPanel
                  bookmarks={bookmarks}
                  onOpenLocation={(p, l) => void openFile(p, l)}
                  onRemoveBookmark={(p, l) => toggleBookmarkAtLine(p, l, "")}
                  onClearAll={clearAllBookmarks}
                />
              )}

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
                    <FileTypeIcon name={fileName} size={14} />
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
              <div className="breadcrumbs-bar" aria-label="Caminho de navegação">
                <button
                  type="button"
                  className="crumb-btn"
                  onClick={() => {
                    setZenMode(false);
                    setLeftPanel("project");
                    setSidebarOpen(true);
                  }}
                  title="Focar árvore do Projeto (Alt+1)"
                >
                  {workspace?.name ?? "workspace"}
                </button>
                {activeTab.path.split("/").map((segment, idx, all) => {
                  const isLast = idx === all.length - 1;
                  return (
                    <span
                      key={`${segment}-${idx}`}
                      className={`crumb-segment ${isLast ? "is-file" : ""}`}
                    >
                      <ChevronRight size={12} className="crumb-sep" />
                      {isLast ? <FileTypeIcon name={segment} size={13} /> : null}
                      <span>{segment}</span>
                    </span>
                  );
                })}
                {activeSymbolBreadcrumb ? (
                  <button
                    type="button"
                    className="crumb-btn is-symbol"
                    onClick={() => {
                      setJumpToLine((prev) => ({
                        line: activeSymbolBreadcrumb.line,
                        seq: (prev?.seq ?? 0) + 1,
                      }));
                    }}
                    title={`Ir para ${activeSymbolBreadcrumb.name} (linha ${activeSymbolBreadcrumb.line})`}
                  >
                    <ChevronRight size={12} className="crumb-sep" />
                    <Braces size={12} />
                    <span>{activeSymbolBreadcrumb.name}</span>
                  </button>
                ) : null}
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
                    showInlayHints={settings?.show_inlay_hints ?? true}
                    wordWrap={settings?.word_wrap ?? false}
                    liteMode={settings?.lite_mode ?? false}
                    breakpoints={breakpoints
                      .filter((bp) => bp.path === activeTab.path)
                      .map((bp) => bp.line)}
                    bookmarkLines={bookmarks
                      .filter((bm) => bm.path === activeTab.path)
                      .map((bm) => bm.line)}
                    vcsMarkers={vcsMarkersByPath[activeTab.path]}
                    diagnostics={diagnosticsByPath[activeTab.path]}
                    jumpToLine={jumpToLine}
                    insertClipboardRequest={insertClipboardRequest}
                    onChange={(nextValue) => {
                      setTabs((prev) =>
                        prev.map((tab) =>
                          tab.path === activeTab.path ? { ...tab, content: nextValue } : tab,
                        ),
                      );
                    }}
                    onSave={saveActiveFile}
                    onCursorChange={(line, col) => setCursor({ line, col })}
                    onSelectionChange={setActiveSelection}
                    onGotoDefinition={(targetPath, line) => void openFile(targetPath, line)}
                    onToggleBreakpoint={(line) => void toggleBreakpointAtLine(activeTab.path, line)}
                    onToggleBookmark={(line, lineText) =>
                      toggleBookmarkAtLine(activeTab.path, line, lineText)
                    }
                    onFindUsages={(sym) => void runFindUsages(sym)}
                    onRequestRenameSymbol={openRenameDialog}
                    onRunTestAtLine={(target) => runGutterTarget(activeTab.path, target)}
                    onAskAiPrompt={askAiFromIntention}
                    onCopyText={(copied) =>
                      setClipboardHistory((prev) =>
                        pushClipboardHistory(prev, copied, activeTab.path),
                      )
                    }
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
                      showInlayHints={settings?.show_inlay_hints ?? true}
                      wordWrap={settings?.word_wrap ?? false}
                      liteMode={settings?.lite_mode ?? false}
                      breakpoints={breakpoints
                        .filter((bp) => bp.path === splitTab.path)
                        .map((bp) => bp.line)}
                      bookmarkLines={bookmarks
                        .filter((bm) => bm.path === splitTab.path)
                        .map((bm) => bm.line)}
                      vcsMarkers={vcsMarkersByPath[splitTab.path]}
                      diagnostics={diagnosticsByPath[splitTab.path]}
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
                      onToggleBookmark={(line, lineText) =>
                        toggleBookmarkAtLine(splitTab.path, line, lineText)
                      }
                      onFindUsages={(sym) => void runFindUsages(sym)}
                      onRequestRenameSymbol={openRenameDialog}
                      onRunTestAtLine={(target) => runGutterTarget(splitTab.path, target)}
                      onAskAiPrompt={askAiFromIntention}
                      onCopyText={(copied) =>
                        setClipboardHistory((prev) =>
                          pushClipboardHistory(prev, copied, splitTab.path),
                        )
                      }
                    />
                  </div>
                ) : null}
              </div>
            </>
          ) : (
            <div className="empty-editor">
              <dl className="empty-hints">
                <div className="empty-hint-row">
                  <dt>
                    <button
                      type="button"
                      className="empty-hint-btn"
                      onClick={() => {
                        setPaletteQuery("");
                        setPaletteOpen(true);
                      }}
                    >
                      Search Everywhere
                    </button>
                  </dt>
                  <dd className="empty-hint-keys">Double ⇧ / Ctrl+K</dd>
                </div>
                <div className="empty-hint-row">
                  <dt>
                    <button
                      type="button"
                      className="empty-hint-btn"
                      onClick={() => toggleSidePanel("project")}
                    >
                      Projeto
                    </button>
                  </dt>
                  <dd className="empty-hint-keys">Alt+1</dd>
                </div>
                <div className="empty-hint-row">
                  <dt>
                    <button
                      type="button"
                      className="empty-hint-btn"
                      onClick={() => {
                        setZenMode(false);
                        setLeftPanel("search");
                        setSidebarOpen(true);
                      }}
                    >
                      Buscar no Workspace
                    </button>
                  </dt>
                  <dd className="empty-hint-keys">Ctrl+Shift+F</dd>
                </div>
                <div className="empty-hint-row">
                  <dt>
                    <button
                      type="button"
                      className="empty-hint-btn"
                      onClick={() => {
                        setZenMode(false);
                        setTerminalOpen((prev) => !prev);
                      }}
                    >
                      Terminal e Tarefas
                    </button>
                  </dt>
                  <dd className="empty-hint-keys">Alt+F12</dd>
                </div>
              </dl>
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
                dockView={bottomDockView}
                onDockViewChange={setBottomDockView}
                problems={problemsGroups}
                onJumpToProblem={(targetPath, line) => void openFile(targetPath, line)}
                externalRunTrigger={runTrigger}
                onClose={() => setTerminalOpen(false)}
                onStatusMessage={setStatusMessage}
              />
            </>
          ) : null}
        </main>

        {rightSidebarOpen ? (
          <>
            <div
              className="side-resizer"
              role="separator"
              aria-orientation="vertical"
              title="Arrastar para redimensionar painel direito"
              onMouseDown={startRightSidebarResize}
            />
            <aside className="side-panel is-right" style={{ width: `${rightSidebarWidth}px` }}>
              {rightPanel === "ai" && (
                <AiPanel
                  workspaceRoot={workspace?.root_path ?? ""}
                  workspaceTrusted={workspace?.trust_approved ?? false}
                  liteMode={settings?.lite_mode ?? false}
                  workspaceFiles={aiWorkspaceFiles}
                  activePath={activeTab?.path ?? null}
                  activeContent={activeTab?.content ?? ""}
                  activeSelection={activeSelection}
                  activeDiagnostic={activeTabDiagnostic}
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
                  onOpenGeneratedTab={(filename, content) => {
                    setTabs((prev) => {
                      const exists = prev.some((t) => t.path === filename);
                      if (exists) {
                        return prev.map((t) => (t.path === filename ? { ...t, content } : t));
                      }
                      return [...prev, { path: filename, content, savedContent: "" }];
                    });
                    setActivePath(filename);
                    setStatusMessage(
                      `Teste gerado aberto na aba ${filename} (não salvo em disco até Ctrl+S)`,
                    );
                  }}
                  onRequestTrustWorkspace={() => void toggleTrust()}
                  onStatusMessage={setStatusMessage}
                  externalAction={aiExternalAction}
                />
              )}

              {rightPanel === "lsp" && (
                <LspPanel
                  activePath={activeTab?.path ?? null}
                  activeContent={activeTab?.content ?? ""}
                  cursor={cursor}
                  onJumpToLine={(line) =>
                    setJumpToLine((prev) => ({ line, seq: (prev?.seq ?? 0) + 1 }))
                  }
                />
              )}

              {rightPanel === "http" && (
                <HttpClientPanel
                  activePath={activeTab?.path ?? null}
                  activeContent={activeTab?.content ?? ""}
                  onStatusMessage={setStatusMessage}
                />
              )}

              {rightPanel === "db" && <DbPanel onStatusMessage={setStatusMessage} />}
            </aside>
          </>
        ) : null}

        {!zenMode ? (
          <aside className="tool-rail is-right" aria-label="Painéis da direita">
            <button
              type="button"
              className={`rail-btn ${rightSidebarOpen && rightPanel === "ai" ? "is-active" : ""}`}
              onClick={() => toggleRightPanel("ai")}
              title="CreatingJ AI"
            >
              <Sparkles size={16} />
              <span className="rail-label">AI</span>
            </button>
            <button
              type="button"
              className={`rail-btn ${rightSidebarOpen && rightPanel === "lsp" ? "is-active" : ""}`}
              onClick={() => toggleRightPanel("lsp")}
              title="Estrutura & LSP"
            >
              <Braces size={16} />
              <span className="rail-label">LSP</span>
            </button>
            <button
              type="button"
              className={`rail-btn ${rightSidebarOpen && rightPanel === "http" ? "is-active" : ""}`}
              onClick={() => toggleRightPanel("http")}
              title="Cliente HTTP"
            >
              <Globe size={16} />
              <span className="rail-label">HTTP</span>
            </button>
            <button
              type="button"
              className={`rail-btn ${rightSidebarOpen && rightPanel === "db" ? "is-active" : ""}`}
              onClick={() => toggleRightPanel("db")}
              title="Banco SQLite"
            >
              <Database size={16} />
              <span className="rail-label">SQLite</span>
            </button>
          </aside>
        ) : null}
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
                setZenMode(false);
                setBottomDockView("problems");
                setTerminalOpen(true);
              }}
              title="Abrir painel Problemas (Alt+6)"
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
                  if (e.key === "ArrowDown") {
                    e.preventDefault();
                    setPaletteSelectedIndex((prev) =>
                      stepSelectedIndex(prev, 1, paletteEntries.length),
                    );
                  } else if (e.key === "ArrowUp") {
                    e.preventDefault();
                    setPaletteSelectedIndex((prev) =>
                      stepSelectedIndex(prev, -1, paletteEntries.length),
                    );
                  } else if (e.key === "Enter") {
                    const selected = paletteEntries[paletteSelectedIndex] ?? paletteEntries[0];
                    if (selected) {
                      e.preventDefault();
                      selected.run();
                    }
                  }
                }}
                placeholder="Arquivo, :linha (Ctrl+G), @símbolo (Ctrl+Shift+O) ou ação..."
              />
            </div>
            <div className="palette-scroll">
              {isLineJumpQuery(paletteQuery) && activeTab ? (
                <button
                  type="button"
                  className={`palette-item ${paletteSelectedIndex === 0 ? "is-selected" : ""}`}
                  onMouseEnter={() => setPaletteSelectedIndex(0)}
                  onClick={() => paletteEntries[0]?.run()}
                >
                  <span>
                    Ir para linha {parseLineJumpTarget(paletteQuery) ?? 1}
                  </span>
                  <span className="palette-sub">{activeTab.path}</span>
                </button>
              ) : (
                <>
                  {quickFiles.length > 0 ? (
                    <>
                      <div className="git-section-title">ARQUIVOS ({quickFiles.length})</div>
                      {quickFiles.map((file, idx) => (
                        <button
                          key={file.path}
                          type="button"
                          className={`palette-item ${paletteSelectedIndex === idx ? "is-selected" : ""}`}
                          onMouseEnter={() => setPaletteSelectedIndex(idx)}
                          onClick={() => {
                            void openFile(file.path);
                            setPaletteOpen(false);
                          }}
                        >
                          <span className="palette-main-label">
                            <FileTypeIcon name={file.name} size={14} />
                            <span>{file.name}</span>
                          </span>
                          <span className="palette-sub">{file.path}</span>
                        </button>
                      ))}
                    </>
                  ) : null}
                  {quickSymbols.length > 0 ? (
                    <>
                      <div className="git-section-title">SÍMBOLOS ({quickSymbols.length})</div>
                      {quickSymbols.map((sym, idx) => {
                        const flatIdx = quickFiles.length + idx;
                        return (
                          <button
                            key={`${sym.name}:${sym.line}:${idx}`}
                            type="button"
                            className={`palette-item ${paletteSelectedIndex === flatIdx ? "is-selected" : ""}`}
                            onMouseEnter={() => setPaletteSelectedIndex(flatIdx)}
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
                        );
                      })}
                    </>
                  ) : null}
                  {filteredQuickActions.length > 0 ? (
                    <>
                      <div className="git-section-title">AÇÕES RÁPIDAS</div>
                      {filteredQuickActions.map((action, idx) => {
                        const flatIdx = quickFiles.length + quickSymbols.length + idx;
                        return (
                          <button
                            key={action.id}
                            type="button"
                            className={`palette-item ${paletteSelectedIndex === flatIdx ? "is-selected" : ""}`}
                            onMouseEnter={() => setPaletteSelectedIndex(flatIdx)}
                            onClick={() => {
                              action.run();
                              setPaletteOpen(false);
                            }}
                          >
                            <span>{action.label}</span>
                            {action.shortcut ? (
                              <span className="palette-sub">{action.shortcut}</span>
                            ) : null}
                          </button>
                        );
                      })}
                    </>
                  ) : null}
                  {paletteEntries.length === 0 ? (
                    <div className="palette-item">
                      <span className="palette-sub">Nenhum arquivo, símbolo ou ação encontrado.</span>
                    </div>
                  ) : null}
                </>
              )}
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

      {renameDialog ? (
        <div className="palette-backdrop" onClick={() => setRenameDialog(null)}>
          <div
            className="rename-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Renomear Símbolo"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="panel-header git-header">
              <span>RENOMEAR SÍMBOLO (SHIFT+F6)</span>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setRenameDialog(null)}
                title="Fechar (Esc)"
              >
                <X size={14} />
              </button>
            </div>
            <div className="rename-body">
              <div className="rename-meta">
                Símbolo atual: <strong>{renameDialog.oldName}</strong>
                {renameDialog.usagesCount !== null
                  ? ` · ${renameDialog.usagesCount} uso(s) no workspace`
                  : " · verificando usos..."}
              </div>
              <input
                type="text"
                autoFocus
                className="workspace-path-input"
                value={renameInput}
                onChange={(e) => {
                  setRenameInput(e.target.value);
                  setRenameError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void confirmRenameSymbol();
                  } else if (e.key === "Escape") {
                    setRenameDialog(null);
                  }
                }}
                placeholder="Novo nome do identificador..."
              />
              {renameError ? <div className="rename-error">{renameError}</div> : null}
              <div className="rename-actions">
                <button
                  type="button"
                  className="mini-btn"
                  onClick={() => setRenameDialog(null)}
                  disabled={renameBusy}
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  className="commit-btn"
                  onClick={() => void confirmRenameSymbol()}
                  disabled={renameBusy || !renameInput.trim()}
                >
                  {renameBusy ? "Renomeando..." : "Refatorar"}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {visualDiff ? (
        <DiffViewerModal
          title={visualDiff.title}
          unifiedDiff={visualDiff.unifiedDiff}
          onClose={() => setVisualDiff(null)}
        />
      ) : null}

      {pasteHistoryOpen ? (
        <PasteHistoryModal
          entries={clipboardHistory}
          onPaste={(text) => {
            setInsertClipboardRequest((prev) => ({ text, seq: (prev?.seq ?? 0) + 1 }));
            setPasteHistoryOpen(false);
          }}
          onClear={() => {
            setClipboardHistory([]);
            try {
              window.localStorage.removeItem("grandoj_clipboard_history_v1");
            } catch {
              // ignore
            }
          }}
          onClose={() => setPasteHistoryOpen(false)}
        />
      ) : null}
    </div>
  );
}
