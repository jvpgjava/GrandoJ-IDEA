import { AlertTriangle, FileCode2, Info, XCircle } from "lucide-react";
import { useMemo, useState } from "react";
import type { DiagnosticItem } from "../bridge/ideClient";

export interface FileDiagnosticsGroup {
  path: string;
  items: DiagnosticItem[];
}

interface ProblemsPanelProps {
  groups: FileDiagnosticsGroup[];
  onJumpToProblem: (path: string, line: number) => void;
}

type SeverityFilter = "all" | "error" | "warning";

export function ProblemsPanel({ groups, onJumpToProblem }: ProblemsPanelProps) {
  const [filter, setFilter] = useState<SeverityFilter>("all");

  const counts = useMemo(() => {
    let total = 0;
    let errors = 0;
    let warnings = 0;
    for (const g of groups) {
      for (const item of g.items) {
        total++;
        if (item.severity === "error") errors++;
        else if (item.severity === "warning") warnings++;
      }
    }
    return { total, errors, warnings };
  }, [groups]);

  const filteredGroups = useMemo(() => {
    if (filter === "all") return groups.filter((g) => g.items.length > 0);
    return groups
      .map((g) => ({
        path: g.path,
        items: g.items.filter((item) => item.severity === filter),
      }))
      .filter((g) => g.items.length > 0);
  }, [groups, filter]);

  return (
    <div className="problems-panel">
      <div className="problems-toolbar">
        <button
          type="button"
          className={`dock-tab ${filter === "all" ? "is-active" : ""}`}
          onClick={() => setFilter("all")}
        >
          Todos ({counts.total})
        </button>
        <button
          type="button"
          className={`dock-tab ${filter === "error" ? "is-active" : ""}`}
          onClick={() => setFilter("error")}
        >
          Erros ({counts.errors})
        </button>
        <button
          type="button"
          className={`dock-tab ${filter === "warning" ? "is-active" : ""}`}
          onClick={() => setFilter("warning")}
        >
          Avisos ({counts.warnings})
        </button>
      </div>

      <div className="problems-scroll">
        {filteredGroups.length === 0 ? (
          <div className="panel-placeholder">
            Nenhum problema encontrado nos arquivos abertos.
          </div>
        ) : (
          filteredGroups.map((group) => (
            <div key={group.path} className="usage-group">
              <div className="usage-file-header">
                <FileCode2 size={12} />
                <span className="usage-file-name">{group.path}</span>
                <span className="usage-count">{group.items.length}</span>
              </div>
              {group.items.map((item, idx) => (
                <button
                  key={`${group.path}:${item.line}:${item.col}:${idx}`}
                  type="button"
                  className="search-hit problem-row"
                  onClick={() => onJumpToProblem(group.path, item.line)}
                >
                  {item.severity === "error" ? (
                    <XCircle size={13} className="diag-err" />
                  ) : item.severity === "warning" ? (
                    <AlertTriangle size={13} className="problem-warn" />
                  ) : (
                    <Info size={13} className="problem-info" />
                  )}
                  <span className="problem-msg">{item.message}</span>
                  <span className="problem-meta">
                    [{item.source}] :{item.line}:{item.col}
                  </span>
                </button>
              ))}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
