import { listen } from "@tauri-apps/api/event";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal as XTerm } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { AlertTriangle, CheckCircle2, FlaskConical, Play, Plus, Trash2, X, XCircle } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import {
  ideClient,
  type CommandOutput,
  type DiagnosticItem,
  type DiscoveredTask,
  type TestCaseSpec,
} from "../bridge/ideClient";
import { ProblemsPanel, type FileDiagnosticsGroup } from "./ProblemsPanel";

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
  height?: number;
  dockView?: "terminal" | "problems";
  onDockViewChange?: (view: "terminal" | "problems") => void;
  problems?: FileDiagnosticsGroup[];
  onJumpToProblem?: (path: string, line: number) => void;
  externalRunTrigger?: { task: DiscoveredTask; seq: number } | null;
  onClose: () => void;
  onStatusMessage: (msg: string) => void;
}

export function TerminalDock({
  height,
  dockView = "terminal",
  onDockViewChange,
  problems = [],
  onJumpToProblem,
  externalRunTrigger,
  onClose,
  onStatusMessage,
}: TerminalDockProps) {
  const [sessions, setSessions] = useState<TerminalSession[]>([
    { id: "term-1", name: "Terminal 1", history: [], entries: [] },
  ]);
  const [activeId, setActiveId] = useState("term-1");
  const [sidebarMode, setSidebarMode] = useState<"tasks" | "tests">("tasks");
  const totalProblems = problems.reduce((acc, g) => acc + g.items.length, 0);
  const totalErrors = problems.reduce(
    (acc, g) => acc + g.items.filter((i: DiagnosticItem) => i.severity === "error").length,
    0,
  );
  const [tasks, setTasks] = useState<DiscoveredTask[]>([]);
  const [tests, setTests] = useState<TestCaseSpec[]>([]);
  const [testResults, setTestResults] = useState<Record<string, { ok: boolean; ms: number }>>({});
  const [input, setInput] = useState("");
  const [historyIdx, setHistoryIdx] = useState<number | null>(null);
  const [running, setRunning] = useState(false);

  const xtermHostRef = useRef<HTMLDivElement | null>(null);
  const lastRunSeqRef = useRef<number>(0);
  const isDesktop = ideClient.isDesktopRuntime();
  const activeSession = sessions.find((s) => s.id === activeId) ?? sessions[0];

  useEffect(() => {
    ideClient
      .discoverTasks()
      .then(setTasks)
      .catch(() => setTasks([]));
    ideClient
      .discoverTests()
      .then(setTests)
      .catch(() => setTests([]));
  }, []);

  useEffect(() => {
    if (!isDesktop || !xtermHostRef.current) return;

    const term = new XTerm({
      cursorBlink: true,
      fontSize: 12,
      fontFamily: "'JetBrains Mono', Consolas, monospace",
      theme: {
        background: "#212326",
        foreground: "#dfe1e5",
        cursor: "#3871e1",
      },
    });
    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(xtermHostRef.current);
    fitAddon.fit();

    const sessionId = activeSession.id;
    let unlisten: (() => void) | null = null;
    let disposed = false;

    void (async () => {
      try {
        unlisten = await listen<{ session_id: string; data: string }>("pty-output", (event) => {
          if (!disposed && event.payload.session_id === sessionId) {
            term.write(event.payload.data);
          }
        });
        await ideClient.ptySpawn(sessionId, term.cols, term.rows);
      } catch (err) {
        term.writeln(`\r\n[PTY indisponível: ${err instanceof Error ? err.message : String(err)}]`);
      }
    })();

    const onData = term.onData((data) => {
      void ideClient.ptyWrite(sessionId, data);
    });

    const onResize = () => {
      fitAddon.fit();
      void ideClient.ptyResize(sessionId, term.cols, term.rows);
    };
    window.addEventListener("resize", onResize);

    return () => {
      disposed = true;
      window.removeEventListener("resize", onResize);
      onData.dispose();
      if (unlisten) unlisten();
      void ideClient.ptyClose(sessionId);
      term.dispose();
    };
  }, [isDesktop, activeSession.id]);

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

  useEffect(() => {
    if (!externalRunTrigger || externalRunTrigger.seq <= lastRunSeqRef.current) return;
    lastRunSeqRef.current = externalRunTrigger.seq;
    void executeTask(externalRunTrigger.task);
  }, [externalRunTrigger]);

  const runTestCase = async (tc: TestCaseSpec) => {
    if (running) return;
    setRunning(true);
    onStatusMessage(`Teste: ${tc.name}`);
    try {
      const output = await ideClient.runTask(tc.program, tc.args);
      const ok = output.exit_code === 0;
      setTestResults((prev) => ({
        ...prev,
        [tc.id]: { ok, ms: output.duration_ms },
      }));
      appendEntry(activeSession.id, `${tc.program} ${tc.args.join(" ")}`, output);
      onStatusMessage(
        ok ? `Teste OK: ${tc.name} (${output.duration_ms}ms)` : `Teste falhou: ${tc.name}`,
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
      void executeLine(input);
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
    <section
      className="bottom-dock"
      style={height ? { height: `${height}px` } : undefined}
      aria-label="Terminal, Tarefas e Problemas"
    >
      <div className="dock-header">
        <div className="dock-tabs">
          {sessions.map((s) => (
            <button
              key={s.id}
              type="button"
              className={`dock-tab ${dockView === "terminal" && s.id === activeSession.id ? "is-active" : ""}`}
              onClick={() => {
                setActiveId(s.id);
                onDockViewChange?.("terminal");
              }}
            >
              {s.name}
            </button>
          ))}
          <button
            type="button"
            className="icon-btn"
            onClick={() => {
              addSession();
              onDockViewChange?.("terminal");
            }}
            title="Nova sessão"
          >
            <Plus size={13} />
          </button>
          <span className="dock-tab-divider" />
          <button
            type="button"
            className={`dock-tab ${dockView === "problems" ? "is-active" : ""}`}
            onClick={() => onDockViewChange?.("problems")}
            title="Painel de Problemas (Alt+6)"
          >
            <AlertTriangle size={11} /> Problemas
            <span className={`dock-tab-badge ${totalErrors > 0 ? "has-errors" : ""}`}>
              {totalProblems}
            </span>
          </button>
        </div>

        <div className="dock-actions">
          {dockView === "terminal" ? (
            <>
              <button
                type="button"
                className={`dock-tab ${sidebarMode === "tasks" ? "is-active" : ""}`}
                onClick={() => setSidebarMode("tasks")}
              >
                Tarefas
              </button>
              <button
                type="button"
                className={`dock-tab ${sidebarMode === "tests" ? "is-active" : ""}`}
                onClick={() => setSidebarMode("tests")}
              >
                <FlaskConical size={11} /> Testes ({tests.length})
              </button>
              <button
                type="button"
                className="icon-btn"
                onClick={clearCurrent}
                title="Limpar saída"
              >
                <Trash2 size={13} />
              </button>
            </>
          ) : null}
          <button type="button" className="icon-btn" onClick={onClose} title="Fechar painel inferior">
            <X size={13} />
          </button>
        </div>
      </div>

      {dockView === "problems" ? (
        <div className="dock-body">
          <ProblemsPanel
            groups={problems}
            onJumpToProblem={(targetPath, line) => onJumpToProblem?.(targetPath, line)}
          />
        </div>
      ) : (
        <div className="dock-body">
          <div className="tasks-sidebar">
            <div className="git-section-title">
              {sidebarMode === "tasks" ? "TAREFAS DO PROJETO" : "CASOS DE TESTE"}
            </div>
            <div className="tasks-list">
              {sidebarMode === "tasks" ? (
                tasks.length === 0 ? (
                  <div className="task-empty">Nenhuma tarefa detectada</div>
                ) : (
                  tasks.map((task) => (
                    <button
                      key={task.id}
                      type="button"
                      className="task-btn"
                      disabled={running}
                      onClick={() => void executeTask(task)}
                      title={`${task.source}: ${task.label}`}
                    >
                      <Play size={11} />
                      <span>{task.label}</span>
                    </button>
                  ))
                )
              ) : tests.length === 0 ? (
                <div className="task-empty">Nenhum teste descoberto</div>
              ) : (
                tests.map((tc) => {
                  const res = testResults[tc.id];
                  return (
                    <button
                      key={tc.id}
                      type="button"
                      className="task-btn"
                      disabled={running}
                      onClick={() => void runTestCase(tc)}
                      title={`${tc.framework} · ${tc.file_path}:${tc.line}`}
                    >
                      {res ? (
                        res.ok ? (
                          <CheckCircle2 size={11} className="lsp-ok" />
                        ) : (
                          <XCircle size={11} className="diag-err" />
                        )
                      ) : (
                        <Play size={11} />
                      )}
                      <span className="tree-label">{tc.name}</span>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {isDesktop ? (
            <div ref={xtermHostRef} className="xterm-host" />
          ) : (
            <div className="terminal-pane">
              <div className="terminal-output">
                {activeSession.entries.length === 0 ? (
                  <div className="terminal-hint">
                    Digite um comando abaixo ou clique em uma tarefa/teste ao lado.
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
                  placeholder={
                    running ? "Executando comando..." : "Digite um comando (Enter para rodar)..."
                  }
                />
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
