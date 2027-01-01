import { Play, RefreshCw, Table2 } from "lucide-react";
import { useState } from "react";
import { ideClient, type DbQueryResult, type DbTableInfo } from "../bridge/ideClient";

interface DbPanelProps {
  onStatusMessage: (msg: string) => void;
}

export function DbPanel({ onStatusMessage }: DbPanelProps) {
  const [dbPath, setDbPath] = useState("data.sqlite");
  const [sql, setSql] = useState("SELECT name, type FROM sqlite_master WHERE type='table';");
  const [tables, setTables] = useState<DbTableInfo[]>([]);
  const [result, setResult] = useState<DbQueryResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadSchema = async () => {
    setError(null);
    try {
      const list = await ideClient.dbListTables(dbPath);
      setTables(list);
      onStatusMessage(`SQLite: ${list.length} tabela(s) carregada(s)`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const runSql = async () => {
    setError(null);
    try {
      const res = await ideClient.dbExecuteQuery(dbPath, sql, 200);
      setResult(res);
      onStatusMessage(`SQL executado (${res.duration_ms}ms)`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="db-panel">
      <div className="panel-header git-header">
        <span>BANCO SQLITE</span>
        <button type="button" className="icon-btn" onClick={() => void loadSchema()} title="Listar tabelas">
          <RefreshCw size={12} />
        </button>
      </div>

      <div className="http-form">
        <div className="http-url-row">
          <input
            type="text"
            value={dbPath}
            onChange={(e) => setDbPath(e.target.value)}
            placeholder="caminho/do/banco.sqlite"
          />
          <button type="button" className="mini-btn" onClick={() => void loadSchema()}>
            Abrir
          </button>
        </div>

        <textarea
          rows={3}
          value={sql}
          onChange={(e) => setSql(e.target.value)}
          placeholder="SELECT * FROM tabela LIMIT 50;"
        />
        <button
          type="button"
          className="mini-btn is-accent"
          disabled={!sql.trim() || !dbPath.trim()}
          onClick={() => void runSql()}
        >
          <Play size={11} /> Executar SQL
        </button>
      </div>

      {error ? <div className="git-error">{error}</div> : null}

      <div className="git-scroll">
        <div className="git-section-title">TABELAS ({tables.length})</div>
        {tables.map((t) => (
          <button
            key={t.name}
            type="button"
            className="lsp-symbol-row lsp-symbol-btn"
            onClick={() => setSql(`SELECT * FROM "${t.name}" LIMIT 50;`)}
          >
            <Table2 size={12} />
            <span className="lsp-name">{t.name}</span>
            <span className="lsp-line">{t.columns.length} col(s)</span>
          </button>
        ))}

        {result ? (
          <>
            <div className="git-section-title">
              RESULTADO ({result.rows.length} linha(s) · {result.duration_ms}ms)
            </div>
            <div className="db-table-wrap">
              <table className="db-table">
                <thead>
                  <tr>
                    {result.columns.map((c, idx) => (
                      <th key={`${c}-${idx}`}>{c}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {result.rows.map((row, rIdx) => (
                    <tr key={rIdx}>
                      {row.map((cell, cIdx) => (
                        <td key={cIdx}>{cell}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
