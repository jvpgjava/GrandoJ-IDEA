import {
  Archive,
  ArchiveRestore,
  ArrowDownToLine,
  ArrowUpFromLine,
  Columns2,
  GitBranch as GitBranchIcon,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
} from "lucide-react";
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
  onOpenVisualDiff?: (title: string, unifiedDiff: string) => void;
}

export function GitPanel({
  onOpenFile,
  onBranchChange,
  onStatusMessage,
  onOpenVisualDiff,
}: GitPanelProps) {
  const [status, setStatus] = useState<GitStatusSummary | null>(null);
  const [branches, setBranches] = useState<GitBranch[]>([]);
  const [commits, setCommits] = useState<GitCommitEntry[]>([]);
  const [commitMsg, setCommitMsg] = useState("");
  const [newBranchName, setNewBranchName] = useState("");
  const [confirmDiscard, setConfirmDiscard] = useState<string | null>(null);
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
    void refresh();
  }, [refresh]);

  const runAction = async (fn: () => Promise<unknown>, okMsg?: string) => {
    try {
      setError(null);
      await fn();
      if (okMsg) onStatusMessage(okMsg);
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
        <div className="dock-actions">
          <button
            type="button"
            className="icon-btn"
            onClick={() => void runAction(() => ideClient.gitFetch(), "Git fetch concluído")}
            title="Fetch"
          >
            <RefreshCw size={12} />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={() => void runAction(() => ideClient.gitPull(), "Git pull concluído")}
            title="Pull"
          >
            <ArrowDownToLine size={12} />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={() => void runAction(() => ideClient.gitPush(), "Git push concluído")}
            title="Push"
          >
            <ArrowUpFromLine size={12} />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={() => void runAction(() => ideClient.gitStashSave(), "Alterações em stash")}
            title="Stash Save"
          >
            <Archive size={12} />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={() => void runAction(() => ideClient.gitStashPop(), "Stash aplicado")}
            title="Stash Pop"
          >
            <ArchiveRestore size={12} />
          </button>
        </div>
      </div>

      <div className="git-branch-bar">
        <GitBranchIcon size={13} />
        <select
          aria-label="Selecionar branch"
          value={status?.branch ?? ""}
          onChange={(e) =>
            void runAction(
              () => ideClient.gitCheckout(e.target.value, false),
              `Branch ativa: ${e.target.value}`,
            )
          }
        >
          {branches.map((b) => (
            <option key={b.name} value={b.name}>
              {b.name}
            </option>
          ))}
        </select>
      </div>

      <div className="git-new-branch-row">
        <input
          type="text"
          value={newBranchName}
          onChange={(e) => setNewBranchName(e.target.value)}
          placeholder="nova-branch..."
        />
        <button
          type="button"
          className="mini-btn"
          disabled={!newBranchName.trim()}
          onClick={() => {
            const name = newBranchName.trim();
            setNewBranchName("");
            void runAction(() => ideClient.gitCheckout(name, true), `Branch criada: ${name}`);
          }}
        >
          <Plus size={11} /> Branch
        </button>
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
          onClick={() => {
            const msg = commitMsg.trim();
            void runAction(async () => {
              await ideClient.gitCommit(msg);
              setCommitMsg("");
              setDiffTitle(null);
              setDiffText("");
            }, `Commit criado: ${msg}`);
          }}
        >
          Commit ({stagedChanges.length})
        </button>
      </div>

      {confirmDiscard ? (
        <div className="tree-confirm-box">
          <span>Descartar alterações de `{confirmDiscard}`?</span>
          <div className="tree-confirm-actions">
            <button
              type="button"
              className="mini-btn is-danger"
              onClick={() => {
                const target = confirmDiscard;
                setConfirmDiscard(null);
                void runAction(() => ideClient.gitDiscard(target), `Descartado: ${target}`);
              }}
            >
              Descartar
            </button>
            <button type="button" className="mini-btn" onClick={() => setConfirmDiscard(null)}>
              Cancelar
            </button>
          </div>
        </div>
      ) : null}

      {error ? <div className="git-error">{error}</div> : null}

      <div className="git-scroll">
        <div className="git-section-title">STAGED ({stagedChanges.length})</div>
        {stagedChanges.map((item) => (
          <div key={`staged-${item.path}`} className="git-row">
            <button
              type="button"
              className="git-file-btn"
              onClick={() => void handleViewDiff(item.path, true)}
              title="Ver diff staged"
            >
              <span className="git-badge is-staged">{item.status_code.trim() || "M"}</span>
              <span className="git-path">{item.path}</span>
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={() => void runAction(() => ideClient.gitUnstage(item.path))}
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
              onClick={() => void handleViewDiff(item.path, false)}
              onDoubleClick={() => onOpenFile(item.path)}
              title="Clique para diff, duplo clique para abrir"
            >
              <span className="git-badge">{item.untracked ? "U" : item.status_code.trim() || "M"}</span>
              <span className="git-path">{item.path}</span>
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={() => setConfirmDiscard(item.path)}
              title="Descartar alterações"
            >
              <RotateCcw size={12} />
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={() => void runAction(() => ideClient.gitStage(item.path))}
              title="Adicionar ao stage"
            >
              <Plus size={12} />
            </button>
          </div>
        ))}

        {diffTitle ? (
          <div className="git-diff-box">
            <div className="git-section-title git-diff-header-row">
              <span>DIFF: {diffTitle}</span>
              {onOpenVisualDiff ? (
                <button
                  type="button"
                  className="mini-btn"
                  onClick={() => onOpenVisualDiff(diffTitle, diffText)}
                  title="Abrir comparador visual lado a lado"
                >
                  <Columns2 size={11} /> Visual
                </button>
              ) : null}
            </div>
            <div className="git-diff-pre">
              {diffText.split("\n").map((line, idx) => {
                const cls = line.startsWith("+") && !line.startsWith("+++")
                  ? "diff-add"
                  : line.startsWith("-") && !line.startsWith("---")
                    ? "diff-del"
                    : line.startsWith("@@")
                      ? "diff-hunk"
                      : "";
                return (
                  <div key={idx} className={`diff-line ${cls}`}>
                    {line || " "}
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}

        <div className="git-section-title">HISTÓRICO RECENTE</div>
        {commits.map((c) => (
          <button
            key={c.hash}
            type="button"
            className="git-commit-row git-commit-btn"
            onClick={async () => {
              try {
                const detail = await ideClient.gitShowCommit(c.hash);
                setDiffTitle(`Commit ${c.short_hash}`);
                setDiffText(detail || "(commit sem alterações visíveis)");
              } catch (err) {
                setError(err instanceof Error ? err.message : String(err));
              }
            }}
            title={`${c.author} (${c.date}) — clique para ver detalhes`}
          >
            <span className="git-hash">{c.short_hash}</span>
            <span className="git-subject">{c.subject}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
