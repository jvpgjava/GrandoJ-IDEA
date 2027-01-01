import { ChevronDown, ChevronRight, FileCode2, Folder, FolderOpen } from "lucide-react";
import { useState } from "react";
import type { FileEntry } from "../bridge/ideClient";

interface FileTreeProps {
  entries: FileEntry[];
  activePath: string | null;
  dirtyPaths: Set<string>;
  onOpenFile: (path: string) => void;
}

export function FileTree({ entries, activePath, dirtyPaths, onOpenFile }: FileTreeProps) {
  const [collapsedDirs, setCollapsedDirs] = useState<Set<string>>(() => new Set());

  const toggleDir = (path: string) => {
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

  const isHiddenByParent = (path: string): boolean => {
    for (const dir of collapsedDirs) {
      if (path.startsWith(`${dir}/`)) {
        return true;
      }
    }
    return false;
  };

  return (
    <div className="file-tree" role="tree" aria-label="Explorador de arquivos">
      {entries.map((entry) => {
        if (isHiddenByParent(entry.path)) return null;
        const isCollapsed = collapsedDirs.has(entry.path);
        const isActive = entry.path === activePath;
        const isDirty = dirtyPaths.has(entry.path);

        return (
          <button
            key={entry.path}
            type="button"
            className={`tree-row ${isActive ? "is-active" : ""}`}
            style={{ paddingLeft: `${8 + (entry.depth - 1) * 14}px` }}
            onClick={() => (entry.is_dir ? toggleDir(entry.path) : onOpenFile(entry.path))}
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
  );
}
