import {
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  FileCode2,
  FilePlus2,
  Folder,
  FolderOpen,
  FolderPlus,
  Pencil,
  Trash2,
} from "lucide-react";
import { useMemo, useState } from "react";
import type { FileEntry } from "../bridge/ideClient";

interface FileTreeProps {
  entries: FileEntry[];
  activePath: string | null;
  dirtyPaths: Set<string>;
  onOpenFile: (path: string) => void;
  onCreateFile: (path: string) => Promise<void>;
  onCreateDir: (path: string) => Promise<void>;
  onRenamePath: (fromPath: string, toPath: string) => Promise<void>;
  onDeletePath: (path: string) => Promise<void>;
}

function fileBadge(name: string): { label: string; tone: string } | null {
  const lower = name.toLowerCase();
  if (lower.endsWith(".rs")) return { label: "RS", tone: "rust" };
  if (lower.endsWith(".tsx") || lower.endsWith(".ts")) return { label: "TS", tone: "ts" };
  if (lower.endsWith(".jsx") || lower.endsWith(".js")) return { label: "JS", tone: "js" };
  if (lower.endsWith(".py")) return { label: "PY", tone: "py" };
  if (lower.endsWith(".java")) return { label: "JV", tone: "java" };
  if (lower.endsWith(".go")) return { label: "GO", tone: "go" };
  if (lower.endsWith(".sql") || lower.endsWith(".sqlite")) return { label: "SQL", tone: "sql" };
  if (lower.endsWith(".http")) return { label: "HTTP", tone: "http" };
  if (lower.endsWith(".json") || lower.endsWith(".toml") || lower.endsWith(".yaml") || lower.endsWith(".yml")) {
    return { label: "CFG", tone: "cfg" };
  }
  if (lower.endsWith(".md")) return { label: "MD", tone: "md" };
  return null;
}

export function FileTree({
  entries,
  activePath,
  dirtyPaths,
  onOpenFile,
  onCreateFile,
  onCreateDir,
  onRenamePath,
  onDeletePath,
}: FileTreeProps) {
  const [collapsedDirs, setCollapsedDirs] = useState<Set<string>>(() => new Set());
  const [filterText, setFilterText] = useState("");
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [inlineAction, setInlineAction] = useState<"new_file" | "new_dir" | "rename" | null>(null);
  const [inlineInput, setInlineInput] = useState("");
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  const allDirPaths = useMemo(
    () => entries.filter((e) => e.is_dir).map((e) => e.path),
    [entries],
  );

  const toggleDir = (path: string) => {
    setSelectedPath(path);
    setCollapsedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(path)) {
        next.delete(path);
      } else {
        next.add(path);
      }
      return next;
    });
  };

  const normalizedFilter = filterText.trim().toLowerCase();

  const visibleEntries = useMemo(() => {
    if (!normalizedFilter) return entries;
    const matchedFiles = entries.filter((e) => e.path.toLowerCase().includes(normalizedFilter));
    const allowedDirs = new Set<string>();
    for (const item of matchedFiles) {
      const parts = item.path.split("/");
      for (let i = 1; i < parts.length; i++) {
        allowedDirs.add(parts.slice(0, i).join("/"));
      }
    }
    return entries.filter(
      (e) => e.path.toLowerCase().includes(normalizedFilter) || (e.is_dir && allowedDirs.has(e.path)),
    );
  }, [entries, normalizedFilter]);

  const isHiddenByParent = (path: string): boolean => {
    if (normalizedFilter) return false;
    for (const dir of collapsedDirs) {
      if (path.startsWith(`${dir}/`)) {
        return true;
      }
    }
    return false;
  };

  const targetForActions = selectedPath ?? activePath;

  const startInline = (mode: "new_file" | "new_dir" | "rename") => {
    setConfirmDelete(null);
    setInlineAction(mode);
    if (mode === "rename" && targetForActions) {
      setInlineInput(targetForActions);
    } else if (targetForActions) {
      const selectedEntry = entries.find((e) => e.path === targetForActions);
      const baseDir = selectedEntry?.is_dir
        ? selectedEntry.path
        : targetForActions.includes("/")
          ? targetForActions.slice(0, targetForActions.lastIndexOf("/"))
          : "";
      setInlineInput(baseDir ? `${baseDir}/` : "");
    } else {
      setInlineInput("");
    }
  };

  const submitInline = async () => {
    const clean = inlineInput.trim();
    if (!clean) {
      setInlineAction(null);
      return;
    }
    if (inlineAction === "new_file") {
      await onCreateFile(clean);
    } else if (inlineAction === "new_dir") {
      await onCreateDir(clean);
    } else if (inlineAction === "rename" && targetForActions) {
      await onRenamePath(targetForActions, clean);
      setSelectedPath(clean);
    }
    setInlineAction(null);
    setInlineInput("");
  };

  const allCollapsed = allDirPaths.length > 0 && collapsedDirs.size >= allDirPaths.length;

  return (
    <div className="file-tree-wrapper">
      <div className="tree-actions-bar">
        <button
          type="button"
          className="icon-btn"
          onClick={() => startInline("new_file")}
          title="Novo arquivo"
        >
          <FilePlus2 size={13} />
        </button>
        <button
          type="button"
          className="icon-btn"
          onClick={() => startInline("new_dir")}
          title="Nova pasta"
        >
          <FolderPlus size={13} />
        </button>
        <button
          type="button"
          className="icon-btn"
          disabled={!targetForActions}
          onClick={() => startInline("rename")}
          title="Renomear selecionado"
        >
          <Pencil size={13} />
        </button>
        <button
          type="button"
          className="icon-btn"
          disabled={!targetForActions}
          onClick={() => targetForActions && setConfirmDelete(targetForActions)}
          title="Excluir selecionado"
        >
          <Trash2 size={13} />
        </button>
        <button
          type="button"
          className="icon-btn tree-collapse-btn"
          onClick={() => setCollapsedDirs(allCollapsed ? new Set() : new Set(allDirPaths))}
          title={allCollapsed ? "Expandir todas as pastas" : "Recolher todas as pastas"}
        >
          {allCollapsed ? <ChevronsUpDown size={13} /> : <ChevronsDownUp size={13} />}
        </button>
      </div>

      <div className="tree-filter-box">
        <input
          type="text"
          value={filterText}
          onChange={(e) => setFilterText(e.target.value)}
          placeholder="Filtrar na árvore..."
          aria-label="Filtrar arquivos na árvore"
        />
      </div>

      {inlineAction ? (
        <div className="tree-inline-box">
          <input
            type="text"
            autoFocus
            value={inlineInput}
            onChange={(e) => setInlineInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void submitInline();
              if (e.key === "Escape") setInlineAction(null);
            }}
            placeholder={
              inlineAction === "new_file"
                ? "caminho/arquivo.ts"
                : inlineAction === "new_dir"
                  ? "caminho/pasta"
                  : "novo/caminho"
            }
          />
          <button type="button" className="mini-btn" onClick={() => void submitInline()}>
            OK
          </button>
        </div>
      ) : null}

      {confirmDelete ? (
        <div className="tree-confirm-box">
          <span>Excluir `{confirmDelete}`?</span>
          <div className="tree-confirm-actions">
            <button
              type="button"
              className="mini-btn is-danger"
              onClick={async () => {
                await onDeletePath(confirmDelete);
                if (selectedPath === confirmDelete) setSelectedPath(null);
                setConfirmDelete(null);
              }}
            >
              Confirmar
            </button>
            <button type="button" className="mini-btn" onClick={() => setConfirmDelete(null)}>
              Cancelar
            </button>
          </div>
        </div>
      ) : null}

      <div className="file-tree" role="tree" aria-label="Explorador de arquivos">
        {visibleEntries.map((entry) => {
          if (isHiddenByParent(entry.path)) return null;
          const isCollapsed = collapsedDirs.has(entry.path);
          const isActive = entry.path === activePath || entry.path === selectedPath;
          const isDirty = dirtyPaths.has(entry.path);
          const badge = entry.is_dir ? null : fileBadge(entry.name);

          return (
            <button
              key={entry.path}
              type="button"
              className={`tree-row ${isActive ? "is-active" : ""}`}
              style={{ paddingLeft: `${8 + (entry.depth - 1) * 14}px` }}
              onClick={() => {
                setSelectedPath(entry.path);
                if (entry.is_dir) {
                  toggleDir(entry.path);
                } else {
                  onOpenFile(entry.path);
                }
              }}
            >
              <span className="tree-chevron">
                {entry.is_dir ? (
                  isCollapsed ? (
                    <ChevronRight size={14} />
                  ) : (
                    <ChevronDown size={14} />
                  )
                ) : null}
              </span>
              <span className="tree-icon">
                {entry.is_dir ? (
                  isCollapsed ? (
                    <Folder size={14} />
                  ) : (
                    <FolderOpen size={14} />
                  )
                ) : badge ? (
                  <span className={`file-ext-badge is-${badge.tone}`}>{badge.label}</span>
                ) : (
                  <FileCode2 size={14} />
                )}
              </span>
              <span className="tree-label">{entry.name}</span>
              {isDirty ? <span className="dirty-dot" title="Alterações não salvas" /> : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}
