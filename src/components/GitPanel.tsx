import { GitBranch as GitBranchIcon, Minus, Plus, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import {
  ideClient,
  type GitBranch,
  type GitCommitEntry,
  type GitStatusSummary,
} from "../bridge/ideClient";

interface GitPanelProps {
  onOpenFile: (path: string) => void;
  onBranchChange: (branch: string) => void;
  onStatusMessage: (msg: string) => void;
}

export function GitPanel({ onOpenFile, onBranchChange, onStatusMessage }: GitPanelProps) {
  const [status, setStatus] = useState<GitStatusSummary | null>(null);
  const [branches, setBranches] = useState<GitBranch[]>([]);
  const [commits, setCommits] = useState<GitCommitEntry[]>([]);
  const [commitMsg, setCommitMsg] = useState("");
  const [diffTitle, setDiffTitle] = useState<string | null>(null);
  const [diffText, setDiffText] = useState("");
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setError(null);
      const [st, br, log] = await Promise.all([
        ideClient.gitStatus(),
        ideClient.gitBranches(),
        ideClient.gitLog(10),
      ]);
      setStatus(st);
      setBranches(br);
      setCommits(log);
      if (st.branch) {
        onBranchChange(st.branch);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [onBranchChange]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const handleStage = async (path: string) => {
    try {
      await ideClient.gitStage(path);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleUnstage = async (path: string) => {
    try {
      await ideClient.gitUnstage(path);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleViewDiff = async (path: string, staged: boolean) => {
    try {
      const diff = await ideClient.gitDiff(path, staged);
      setDiffTitle(`${path} (${staged ? "staged" : "working tree"})`);
      setDiffText(diff || "(sem diferenças visíveis)");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleCommit = async () => {
    if (!commitMsg.trim()) return;
    try {
      setError(null);
      await ideClient.gitCommit(commitMsg);
      onStatusMessage(`Commit criado: ${commitMsg.trim()}`);
      setCommitMsg("");
      setDiffTitle(null);
      setDiffText("");
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleCheckout = async (branchName: string) => {
    try {
      setError(null);
      await ideClient.gitCheckout(branchName, false);
      onStatusMessage(`Branch ativa: ${branchName}`);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  if (status && !status.is_repo) {
    return (
      <div className="panel-placeholder">
        <strong>Repositório Git não detectado</strong>
        <p>Inicialize um repositório Git no workspace para ver alterações, diff e commits.</p>
      </div>
    );
  }

  const stagedChanges = status?.changes.filter((c) => c.staged) ?? [];
  const unstagedChanges = status?.changes.filter((c) => c.unstaged) ?? [];

  return (
    <div className="git-panel">
      <div className="panel-header git-header">
        <span>GIT</span>
        <button type="button" className="icon-btn" onClick={refresh} title="Atualizar status">
          <RefreshCw size={12} />
        </button>
      </div>

      <div className="git-branch-bar">
        <GitBranchIcon size={13} />
        <select
          aria-label="Selecionar branch"
          value={status?.branch ?? ""}
          onChange={(e) => handleCheckout(e.target.value)}
        >
          {branches.map((b) => (
            <option key={b.name} value={b.name}>
              {b.name}
            </option>
          ))}
        </select>
      </div>

      <div className="git-commit-box">
        <textarea
          rows={2}
          value={commitMsg}
          onChange={(e) => setCommitMsg(e.target.value)}
          placeholder="Mensagem do commit..."
        />
        <button
          type="button"
          className="commit-btn"
          disabled={!commitMsg.trim() || stagedChanges.length === 0}
          onClick={handleCommit}
        >
          Commit ({stagedChanges.length})
        </button>
      </div>

      {error ? <div className="git-error">{error}</div> : null}

      <div className="git-scroll">
        <div className="git-section-title">STAGED ({stagedChanges.length})</div>
        {stagedChanges.map((item) => (
          <div key={`staged-${item.path}`} className="git-row">
            <button
              type="button"
              className="git-file-btn"
              onClick={() => handleViewDiff(item.path, true)}
              title="Ver diff staged"
            >
              <span className="git-badge is-staged">{item.status_code.trim() || "M"}</span>
              <span className="git-path">{item.path}</span>
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={() => handleUnstage(item.path)}
              title="Remover do stage"
            >
              <Minus size={12} />
            </button>
          </div>
        ))}

        <div className="git-section-title">ALTERAÇÕES ({unstagedChanges.length})</div>
        {unstagedChanges.map((item) => (
          <div key={`unstaged-${item.path}`} className="git-row">
            <button
              type="button"
              className="git-file-btn"
              onClick={() => handleViewDiff(item.path, false)}
              onDoubleClick={() => onOpenFile(item.path)}
              title="Clique para diff, duplo clique para abrir"
            >
              <span className="git-badge">{item.untracked ? "U" : item.status_code.trim() || "M"}</span>
              <span className="git-path">{item.path}</span>
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={() => handleStage(item.path)}
              title="Adicionar ao stage"
            >
              <Plus size={12} />
            </button>
          </div>
        ))}

        {diffTitle ? (
          <div className="git-diff-box">
            <div className="git-section-title">DIFF: {diffTitle}</div>
            <pre className="git-diff-pre">{diffText}</pre>
          </div>
        ) : null}

        <div className="git-section-title">HISTÓRICO RECENTE</div>
        {commits.map((c) => (
          <div key={c.hash} className="git-commit-row">
            <span className="git-hash">{c.short_hash}</span>
            <span className="git-subject" title={`${c.author} (${c.date})`}>
              {c.subject}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
