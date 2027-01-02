import { ListTodo, RefreshCw } from "lucide-react";
import { useMemo, useState } from "react";
import type { TodoItem } from "../bridge/ideClient";

interface TodoPanelProps {
  items: TodoItem[];
  loading: boolean;
  onRefresh: () => void;
  onOpenLocation: (path: string, line: number) => void;
}

const TAG_FILTERS = ["ALL", "TODO", "FIXME", "HACK", "BUG"] as const;

export function TodoPanel({ items, loading, onRefresh, onOpenLocation }: TodoPanelProps) {
  const [filter, setFilter] = useState<(typeof TAG_FILTERS)[number]>("ALL");

  const filtered = useMemo(
    () => (filter === "ALL" ? items : items.filter((item) => item.tag === filter)),
    [filter, items],
  );

  return (
    <div className="todo-panel">
      <div className="panel-header git-header">
        <span>
          <ListTodo size={13} /> TODO / FIXME ({filtered.length})
        </span>
        <button type="button" className="icon-btn" onClick={onRefresh} title="Reescanear TODOs">
          <RefreshCw size={13} />
        </button>
      </div>

      <div className="todo-filters">
        {TAG_FILTERS.map((tag) => (
          <button
            key={tag}
            type="button"
            className={`dock-tab ${filter === tag ? "is-active" : ""}`}
            onClick={() => setFilter(tag)}
          >
            {tag === "ALL" ? "Todos" : tag}
          </button>
        ))}
      </div>

      <div className="git-scroll">
        {loading ? (
          <div className="panel-placeholder">Escaneando comentários no workspace...</div>
        ) : filtered.length === 0 ? (
          <div className="panel-placeholder">Nenhum item {filter === "ALL" ? "TODO/FIXME" : filter} encontrado.</div>
        ) : (
          filtered.map((item, idx) => (
            <button
              key={`${item.path}:${item.line}:${idx}`}
              type="button"
              className="search-hit todo-hit"
              onClick={() => onOpenLocation(item.path, item.line)}
            >
              <div className="todo-hit-top">
                <span className={`todo-tag is-${item.tag.toLowerCase()}`}>{item.tag}</span>
                <span className="hit-path">
                  {item.path}:{item.line}
                </span>
              </div>
              <span className="hit-preview">{item.text}</span>
            </button>
          ))
        )}
      </div>
    </div>
  );
}
