import { Bookmark, Trash2 } from "lucide-react";
import type { EditorBookmark } from "../utils/bookmarks";

interface BookmarksPanelProps {
  bookmarks: EditorBookmark[];
  onOpenLocation: (path: string, line: number) => void;
  onRemoveBookmark: (path: string, line: number) => void;
  onClearAll: () => void;
}

export function BookmarksPanel({
  bookmarks,
  onOpenLocation,
  onRemoveBookmark,
  onClearAll,
}: BookmarksPanelProps) {
  return (
    <div className="structure-panel">
      <div className="panel-header git-header">
        <span>BOOKMARKS (SHIFT+F11)</span>
        <button
          type="button"
          className="icon-btn"
          onClick={onClearAll}
          disabled={bookmarks.length === 0}
          title="Limpar todos os bookmarks"
        >
          <Trash2 size={12} />
        </button>
      </div>

      <div className="search-results">
        {bookmarks.length === 0 ? (
          <div className="panel-placeholder">
            Nenhum bookmark salvo. Pressione <strong>F11</strong> no editor para marcar ou remover a
            linha atual.
          </div>
        ) : (
          bookmarks.map((bm) => (
            <div key={`${bm.path}:${bm.line}`} className="structure-row">
              <button
                type="button"
                className="structure-jump-btn"
                onClick={() => onOpenLocation(bm.path, bm.line)}
                title={`${bm.path}:${bm.line}`}
              >
                <Bookmark size={12} className="bookmark-icon" />
                <span className="hit-path">
                  {bm.path.split("/").pop()}:{bm.line}
                </span>
                <span className="hit-preview">{bm.preview}</span>
              </button>
              <button
                type="button"
                className="icon-btn structure-rename-btn"
                onClick={() => onRemoveBookmark(bm.path, bm.line)}
                title="Remover bookmark"
              >
                <Trash2 size={11} />
              </button>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
