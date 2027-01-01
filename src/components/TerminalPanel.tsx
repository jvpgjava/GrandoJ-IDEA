import { Play, Plus, Trash2, X } from "lucide-react";
import { useEffect, useState, type KeyboardEvent } from "react";
import { ideClient, type CommandOutput, type DiscoveredTask } from "../bridge/ideClient";

interface TerminalEntry {
  command: string;
  output: CommandOutput;
}

interface TerminalSession {
  id: string;
  name: string;
  history: string[];
  entries: TerminalEntry[];
}

interface TerminalDockProps {
  onClose: () => void;
  onStatusMessage: (msg: string) => void;
}

export function TerminalDock({ onClose, onStatusMessage }: TerminalDockProps) {
  const [sessions, setSessions] = useState<TerminalSession[]>([
    { id: "term-1", name: "Terminal 1", history: [], entries: [] },
  ]);
  const [activeId, setActiveId] = useState("term-1");
  const [tasks, setTasks] = useState<DiscoveredTask[]>([]);
  const [input, setInput] = useState("");
  const [historyIdx, setHistoryIdx] = useState<number | null>(null);
  const [running, setRunning] = useState(false);

  const activeSession = sessions.find((s) => s.id === activeId) ?? sessions[0];

  useEffect(() => {
    ideClient
      .discoverTasks()
      .then(setTasks)
      .catch(() => setTasks([]));
  }, []);

  const appendEntry = (sessionId: string, command: string, output: CommandOutput) => {
    setSessions((prev) =>
      prev.map((s) =>
        s.id === sessionId
          ? {
              ...s,
              history: [...s.history, command],
              entries: [...s.entries, { command, output }],
            }
          : s,
      ),
    );
  };

  const executeLine = async (line: string) => {
    const trimmed = line.trim();
    if (!trimmed || running) return;
    setRunning(true);
    setInput("");
    setHistoryIdx(null);
    onStatusMessage(`Executando: ${trimmed}`);
    try {
      const output = await ideClient.runTerminalCommand(trimmed);
      appendEntry(activeSession.id, trimmed, output);
      onStatusMessage(
        output.exit_code === 0
          ? `Concluído (${output.duration_ms}ms)`
          : `Falhou (código ${output.exit_code})`,
      );
    } finally {
      setRunning(false);
    }
  };

  const executeTask = async (task: DiscoveredTask) => {
    if (running) return;
    setRunning(true);
    onStatusMessage(`Tarefa: ${task.label}`);
    try {
      const output = await ideClient.runTask(task.program, task.args);
      appendEntry(activeSession.id, task.label, output);
      onStatusMessage(
        output.exit_code === 0
          ? `${task.label} concluído (${output.duration_ms}ms)`
          : `${task.label} falhou (código ${output.exit_code})`,
      );
    } finally {
      setRunning(false);
    }
  };

  const addSession = () => {
    const nextNum = sessions.length + 1;
    const id = `term-${Date.now()}`;
    setSessions((prev) => [...prev, { id, name: `Terminal ${nextNum}`, history: [], entries: [] }]);
    setActiveId(id);
  };

  const clearCurrent = () => {
    setSessions((prev) =>
      prev.map((s) => (s.id === activeSession.id ? { ...s, entries: [] } : s)),
    );
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      executeLine(input);
    } else if (e.key === "ArrowUp" && activeSession.history.length > 0) {
      e.preventDefault();
      const nextIdx =
        historyIdx === null ? activeSession.history.length - 1 : Math.max(0, historyIdx - 1);
      setHistoryIdx(nextIdx);
      setInput(activeSession.history[nextIdx]);
    } else if (e.key === "ArrowDown" && historyIdx !== null) {
      e.preventDefault();
      if (historyIdx >= activeSession.history.length - 1) {
        setHistoryIdx(null);
        setInput("");
      } else {
        const nextIdx = historyIdx + 1;
        setHistoryIdx(nextIdx);
        setInput(activeSession.history[nextIdx]);
      }
    }
  };

  return (
    <section className="bottom-dock" aria-label="Terminal e Tarefas">
      <div className="dock-header">
        <div className="dock-tabs">
          {sessions.map((s) => (
            <button
              key={s.id}
              type="button"
              className={`dock-tab ${s.id === activeSession.id ? "is-active" : ""}`}
              onClick={() => setActiveId(s.id)}
            >
              {s.name}
            </button>
          ))}
          <button type="button" className="icon-btn" onClick={addSession} title="Nova sessão">
            <Plus size={13} />
          </button>
        </div>

        <div className="dock-actions">
          <button type="button" className="icon-btn" onClick={clearCurrent} title="Limpar saída">
            <Trash2 size={13} />
          </button>
          <button type="button" className="icon-btn" onClick={onClose} title="Fechar terminal">
            <X size={13} />
          </button>
        </div>
      </div>

      <div className="dock-body">
        <div className="tasks-sidebar">
          <div className="git-section-title">TAREFAS DO PROJETO</div>
          <div className="tasks-list">
            {tasks.length === 0 ? (
              <div className="task-empty">Nenhuma tarefa detectada</div>
            ) : (
              tasks.map((task) => (
                <button
                  key={task.id}
                  type="button"
                  className="task-btn"
                  disabled={running}
                  onClick={() => executeTask(task)}
                  title={`${task.source}: ${task.label}`}
                >
                  <Play size={11} />
                  <span>{task.label}</span>
                </button>
              ))
            )}
          </div>
        </div>

        <div className="terminal-pane">
          <div className="terminal-output">
            {activeSession.entries.length === 0 ? (
              <div className="terminal-hint">
                Digite um comando abaixo ou clique em uma tarefa ao lado.
              </div>
            ) : (
              activeSession.entries.map((entry, idx) => (
                <div key={idx} className="terminal-block">
                  <div className="terminal-cmd-line">
                    <span>$ {entry.command}</span>
                    <span
                      className={`exit-badge ${entry.output.exit_code === 0 ? "is-ok" : "is-err"}`}
                    >
                      exit {entry.output.exit_code} · {entry.output.duration_ms}ms
                    </span>
                  </div>
                  {entry.output.stdout ? (
                    <pre className="terminal-pre">{entry.output.stdout}</pre>
                  ) : null}
                  {entry.output.stderr ? (
                    <pre className="terminal-pre is-stderr">{entry.output.stderr}</pre>
                  ) : null}
                </div>
              ))
            )}
          </div>

          <div className="terminal-input-row">
            <span className="terminal-prompt">$</span>
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              disabled={running}
              placeholder={running ? "Executando comando..." : "Digite um comando (Enter para rodar)..."}
            />
          </div>
        </div>
      </div>
    </section>
  );
}
