import {
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  CircleDot,
  Play,
  Square,
  Trash2,
} from "lucide-react";
import { useEffect, useState } from "react";
import {
  ideClient,
  type DapAdapterStatus,
  type DapBreakpoint,
  type DapLaunchConfig,
  type DapSnapshot,
} from "../bridge/ideClient";

interface DebugPanelProps {
  activePath: string | null;
  cursorLine: number;
  externalBreakpoints?: DapBreakpoint[];
  onBreakpointsUpdated?: (bps: DapBreakpoint[]) => void;
  onOpenFileLine: (path: string, line: number) => void;
  onStatusMessage: (msg: string) => void;
}

export function DebugPanel({
  activePath,
  cursorLine,
  externalBreakpoints,
  onBreakpointsUpdated,
  onOpenFileLine,
  onStatusMessage,
}: DebugPanelProps) {
  const [adapters, setAdapters] = useState<DapAdapterStatus[]>([]);
  const [configs, setConfigs] = useState<DapLaunchConfig[]>([]);
  const [breakpoints, setBreakpoints] = useState<DapBreakpoint[]>(externalBreakpoints ?? []);
  const [adapterCmd, setAdapterCmd] = useState("codelldb");
  const [program, setProgram] = useState("target/debug/app");
  const [snapshot, setSnapshot] = useState<DapSnapshot>({
    running: false,
    stopped: false,
    stack_frames: [],
    variables: [],
  });
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    ideClient.dapListAdapters().then(setAdapters).catch(() => {});
    ideClient.dapLoadLaunchConfigs().then(setConfigs).catch(() => {});
    ideClient
      .dapListBreakpoints()
      .then((list) => {
        setBreakpoints(list);
        onBreakpointsUpdated?.(list);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (externalBreakpoints) {
      setBreakpoints(externalBreakpoints);
    }
  }, [externalBreakpoints]);

  const toggleCurrentLineBp = async () => {
    if (!activePath) return;
    const list = await ideClient.dapToggleBreakpoint(activePath, cursorLine);
    setBreakpoints(list);
    onBreakpointsUpdated?.(list);
    onStatusMessage(`Breakpoint alternado em ${activePath}:${cursorLine}`);
  };

  const startDebug = async () => {
    setError(null);
    try {
      const snap = await ideClient.dapStart(adapterCmd, program, []);
      setSnapshot(snap);
      onStatusMessage(`Depuração iniciada (${adapterCmd})`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const sendDapCmd = async (cmd: string) => {
    setError(null);
    try {
      const snap = await ideClient.dapCommand(cmd);
      setSnapshot(snap);
      onStatusMessage(`DAP: ${cmd}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="dap-panel">
      <div className="panel-header git-header">
        <span>DEPURADOR (DAP)</span>
        <button
          type="button"
          className="mini-btn"
          disabled={!activePath}
          onClick={() => void toggleCurrentLineBp()}
          title="Alternar breakpoint na linha atual do editor"
        >
          <CircleDot size={11} /> BP :{cursorLine}
        </button>
      </div>

      <div className="http-form">
        {configs.length > 0 ? (
          <select
            aria-label="Configuração launch.json"
            onChange={(e) => {
              const cfg = configs.find((c) => c.name === e.target.value);
              if (cfg) {
                setAdapterCmd(cfg.adapter);
                setProgram(cfg.program);
              }
            }}
          >
            <option value="">Selecionar .grandoj/launch.json...</option>
            {configs.map((c) => (
              <option key={c.name} value={c.name}>
                {c.name}
              </option>
            ))}
          </select>
        ) : null}

        <div className="http-url-row">
          <input
            type="text"
            value={adapterCmd}
            onChange={(e) => setAdapterCmd(e.target.value)}
            placeholder="adaptador (codelldb, debugpy, dlv)"
          />
        </div>
        <div className="http-url-row">
          <input
            type="text"
            value={program}
            onChange={(e) => setProgram(e.target.value)}
            placeholder="binário ou script alvo"
          />
          {!snapshot.running ? (
            <button
              type="button"
              className="mini-btn is-accent"
              onClick={() => void startDebug()}
              title="Iniciar depuração"
            >
              <Play size={11} />
            </button>
          ) : (
            <button
              type="button"
              className="mini-btn is-danger"
              onClick={() => void sendDapCmd("disconnect")}
              title="Parar depuração"
            >
              <Square size={11} />
            </button>
          )}
        </div>

        {snapshot.running ? (
          <div className="ai-config-actions">
            <button
              type="button"
              className="mini-btn"
              onClick={() => void sendDapCmd("continue")}
              title="Continue"
            >
              <Play size={11} />
            </button>
            <button
              type="button"
              className="mini-btn"
              onClick={() => void sendDapCmd("next")}
              title="Step Over"
            >
              <ArrowRight size={11} />
            </button>
            <button
              type="button"
              className="mini-btn"
              onClick={() => void sendDapCmd("stepIn")}
              title="Step Into"
            >
              <ArrowDownRight size={11} />
            </button>
            <button
              type="button"
              className="mini-btn"
              onClick={() => void sendDapCmd("stepOut")}
              title="Step Out"
            >
              <ArrowUpRight size={11} />
            </button>
          </div>
        ) : null}
      </div>

      {error ? <div className="git-error">{error}</div> : null}

      <div className="git-scroll">
        <div className="git-section-title">BREAKPOINTS ({breakpoints.length})</div>
        {breakpoints.length === 0 ? (
          <div className="task-empty">Nenhum breakpoint marcado.</div>
        ) : (
          breakpoints.map((bp) => (
            <div key={`${bp.path}:${bp.line}`} className="git-row">
              <button
                type="button"
                className="git-file-btn"
                onClick={() => onOpenFileLine(bp.path, bp.line)}
              >
                <CircleDot size={11} className="diag-err" />
                <span className="git-path">
                  {bp.path}:{bp.line}
                </span>
              </button>
              <button
                type="button"
                className="icon-btn"
                onClick={() =>
                  void ideClient.dapToggleBreakpoint(bp.path, bp.line).then(setBreakpoints)
                }
                title="Remover breakpoint"
              >
                <Trash2 size={11} />
              </button>
            </div>
          ))
        )}

        <div className="git-section-title">CALL STACK ({snapshot.stack_frames.length})</div>
        {snapshot.stack_frames.map((frame) => (
          <button
            key={frame.id}
            type="button"
            className="lsp-symbol-row lsp-symbol-btn"
            onClick={() => frame.path && onOpenFileLine(frame.path, frame.line)}
          >
            <span className="lsp-name">{frame.name}</span>
            <span className="lsp-line">:{frame.line}</span>
          </button>
        ))}

        <div className="git-section-title">VARIÁVEIS ({snapshot.variables.length})</div>
        {snapshot.variables.map((v, idx) => (
          <div key={`${v.name}-${idx}`} className="lsp-symbol-row">
            <span className="lsp-kind">{v.var_type || "val"}</span>
            <span className="lsp-name">
              {v.name} = {v.value}
            </span>
          </div>
        ))}

        <div className="git-section-title">ADAPTADORES DAP</div>
        {adapters.map((a) => (
          <div key={a.id} className="lsp-server-row">
            <div className="lsp-server-top">
              <strong>{a.language}</strong>
              <span className="lsp-cmd">{a.available ? `${a.command} (ok)` : a.command}</span>
            </div>
            {!a.available ? <div className="lsp-hint">{a.install_hint}</div> : null}
          </div>
        ))}
      </div>
    </div>
  );
}
