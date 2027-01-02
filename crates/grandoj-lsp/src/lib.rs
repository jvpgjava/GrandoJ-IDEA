use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::env;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::{Arc, Mutex, mpsc};
use std::thread;
use std::time::Duration;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LspServerStatus {
    pub id: String,
    pub language: String,
    pub command: String,
    pub available: bool,
    pub install_hint: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DocumentSymbolItem {
    pub name: String,
    pub kind: String,
    pub line: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DiagnosticItem {
    pub path: String,
    pub line: usize,
    pub col: usize,
    pub severity: String,
    pub message: String,
    pub source: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LspHoverResult {
    pub contents: String,
    pub source: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LspCompletionItem {
    pub label: String,
    pub detail: Option<String>,
    pub kind: Option<String>,
    pub insert_text: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LspLocation {
    pub path: String,
    pub line: usize,
    pub col: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LspInlayHint {
    pub line: usize,
    pub col: usize,
    pub label: String,
    pub kind: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LspCodeAction {
    pub title: String,
    pub kind: Option<String>,
    pub edit_text: Option<String>,
    pub start_line: Option<usize>,
    pub start_col: Option<usize>,
    pub end_line: Option<usize>,
    pub end_col: Option<usize>,
}

struct ServerSpec {
    id: &'static str,
    language: &'static str,
    command: &'static str,
    args: &'static [&'static str],
    extensions: &'static [&'static str],
    language_id: &'static str,
    install_hint: &'static str,
}

const KNOWN_SERVERS: &[ServerSpec] = &[
    ServerSpec {
        id: "rust-analyzer",
        language: "Rust",
        command: "rust-analyzer",
        args: &[],
        extensions: &["rs"],
        language_id: "rust",
        install_hint: "rustup component add rust-analyzer",
    },
    ServerSpec {
        id: "typescript-language-server",
        language: "TypeScript / JavaScript",
        command: "typescript-language-server",
        args: &["--stdio"],
        extensions: &["ts", "tsx", "js", "jsx", "mts", "cts", "mjs", "cjs"],
        language_id: "typescript",
        install_hint: "npm i -g typescript-language-server typescript",
    },
    ServerSpec {
        id: "pyright",
        language: "Python",
        command: "pyright-langserver",
        args: &["--stdio"],
        extensions: &["py", "pyi"],
        language_id: "python",
        install_hint: "npm i -g pyright",
    },
    ServerSpec {
        id: "gopls",
        language: "Go",
        command: "gopls",
        args: &[],
        extensions: &["go"],
        language_id: "go",
        install_hint: "go install golang.org/x/tools/gopls@latest",
    },
    ServerSpec {
        id: "jdtls",
        language: "Java",
        command: "jdtls",
        args: &[],
        extensions: &["java"],
        language_id: "java",
        install_hint: "Instalar Eclipse JDT Language Server no PATH",
    },
    ServerSpec {
        id: "kotlin-language-server",
        language: "Kotlin",
        command: "kotlin-language-server",
        args: &[],
        extensions: &["kt", "kts"],
        language_id: "kotlin",
        install_hint: "Instalar kotlin-language-server no PATH",
    },
    ServerSpec {
        id: "csharp-ls",
        language: "C#",
        command: "csharp-ls",
        args: &[],
        extensions: &["cs", "csx"],
        language_id: "csharp",
        install_hint: "dotnet tool install --global csharp-ls",
    },
    ServerSpec {
        id: "clangd",
        language: "C / C++",
        command: "clangd",
        args: &[],
        extensions: &["c", "cpp", "h", "hpp", "cc", "cxx"],
        language_id: "cpp",
        install_hint: "sudo apt install clangd",
    },
    ServerSpec {
        id: "intelephense",
        language: "PHP",
        command: "intelephense",
        args: &["--stdio"],
        extensions: &["php"],
        language_id: "php",
        install_hint: "npm i -g intelephense",
    },
    ServerSpec {
        id: "ruby-lsp",
        language: "Ruby",
        command: "ruby-lsp",
        args: &[],
        extensions: &["rb", "erb"],
        language_id: "ruby",
        install_hint: "gem install ruby-lsp",
    },
    ServerSpec {
        id: "sourcekit-lsp",
        language: "Swift",
        command: "sourcekit-lsp",
        args: &[],
        extensions: &["swift"],
        language_id: "swift",
        install_hint: "Incluído na toolchain Swift (sourcekit-lsp)",
    },
    ServerSpec {
        id: "dart-language-server",
        language: "Dart / Flutter",
        command: "dart",
        args: &["language-server", "--protocol=lsp"],
        extensions: &["dart"],
        language_id: "dart",
        install_hint: "Incluído no Dart SDK (dart language-server)",
    },
    ServerSpec {
        id: "zls",
        language: "Zig",
        command: "zls",
        args: &[],
        extensions: &["zig"],
        language_id: "zig",
        install_hint: "Instalar Zig Language Server (zls) no PATH",
    },
    ServerSpec {
        id: "lua-language-server",
        language: "Lua",
        command: "lua-language-server",
        args: &[],
        extensions: &["lua"],
        language_id: "lua",
        install_hint: "Instalar lua-language-server no PATH",
    },
    ServerSpec {
        id: "bash-language-server",
        language: "Shell / Bash",
        command: "bash-language-server",
        args: &["start"],
        extensions: &["sh", "bash", "zsh"],
        language_id: "shellscript",
        install_hint: "npm i -g bash-language-server",
    },
    ServerSpec {
        id: "docker-langserver",
        language: "Dockerfile",
        command: "docker-langserver",
        args: &["--stdio"],
        extensions: &["dockerfile"],
        language_id: "dockerfile",
        install_hint: "npm i -g dockerfile-language-server-nodejs",
    },
    ServerSpec {
        id: "yaml-language-server",
        language: "YAML",
        command: "yaml-language-server",
        args: &["--stdio"],
        extensions: &["yaml", "yml"],
        language_id: "yaml",
        install_hint: "npm i -g yaml-language-server",
    },
    ServerSpec {
        id: "taplo",
        language: "TOML",
        command: "taplo",
        args: &["lsp", "stdio"],
        extensions: &["toml"],
        language_id: "toml",
        install_hint: "cargo install taplo-cli --lsp",
    },
    ServerSpec {
        id: "vscode-html-language-server",
        language: "HTML",
        command: "vscode-html-language-server",
        args: &["--stdio"],
        extensions: &["html", "htm"],
        language_id: "html",
        install_hint: "npm i -g vscode-langservers-extracted",
    },
    ServerSpec {
        id: "vscode-css-language-server",
        language: "CSS / SCSS / Less",
        command: "vscode-css-language-server",
        args: &["--stdio"],
        extensions: &["css", "scss", "less"],
        language_id: "css",
        install_hint: "npm i -g vscode-langservers-extracted",
    },
    ServerSpec {
        id: "vscode-json-language-server",
        language: "JSON / JSONC",
        command: "vscode-json-language-server",
        args: &["--stdio"],
        extensions: &["json", "jsonc"],
        language_id: "json",
        install_hint: "npm i -g vscode-langservers-extracted",
    },
];

fn binary_exists_in_path(bin: &str) -> bool {
    let Some(path_var) = env::var_os("PATH") else {
        return false;
    };
    for dir in env::split_paths(&path_var) {
        let candidate = dir.join(bin);
        if candidate.is_file() {
            return true;
        }
        #[cfg(target_os = "windows")]
        if dir.join(format!("{bin}.exe")).is_file() {
            return true;
        }
    }
    false
}

/// Detecta servidores LSP já instalados na máquina sem baixar nada automaticamente.
pub fn detect_installed_servers() -> Vec<LspServerStatus> {
    KNOWN_SERVERS
        .iter()
        .map(|spec| LspServerStatus {
            id: spec.id.to_string(),
            language: spec.language.to_string(),
            command: spec.command.to_string(),
            available: binary_exists_in_path(spec.command),
            install_hint: spec.install_hint.to_string(),
        })
        .collect()
}

pub fn find_server_for_path(path: &str) -> Option<(&'static str, &'static [&'static str], &'static str)> {
    let file_name = Path::new(path)
        .file_name()
        .and_then(|n| n.to_str())
        .map(str::to_ascii_lowercase)
        .unwrap_or_default();

    if file_name == "dockerfile" || file_name.starts_with("dockerfile.") {
        return KNOWN_SERVERS
            .iter()
            .find(|s| s.id == "docker-langserver")
            .map(|s| (s.command, s.args, s.language_id));
    }

    let ext = Path::new(path)
        .extension()
        .and_then(|e| e.to_str())?
        .to_ascii_lowercase();

    KNOWN_SERVERS.iter().find_map(|spec| {
        if spec.extensions.contains(&ext.as_str()) {
            Some((spec.command, spec.args, spec.language_id))
        } else {
            None
        }
    })
}

/// Codifica uma mensagem JSON-RPC no framing padrão LSP (`Content-Length`).
pub fn encode_lsp_message(payload: &Value) -> Vec<u8> {
    let body = serde_json::to_string(payload).unwrap_or_else(|_| "{}".to_string());
    let header = format!("Content-Length: {}\r\n\r\n", body.len());
    let mut out = header.into_bytes();
    out.extend_from_slice(body.as_bytes());
    out
}

/// Decodifica mensagens LSP completas de um buffer incremental.
pub fn decode_lsp_messages(buffer: &mut Vec<u8>) -> Vec<Value> {
    let mut messages = Vec::new();
    while let Some(header_end) = buffer.windows(4).position(|w| w == b"\r\n\r\n") {
        let header_str = String::from_utf8_lossy(&buffer[..header_end]);
        let content_len = header_str
            .lines()
            .find_map(|line| {
                let (k, v) = line.split_once(':')?;
                if k.trim().eq_ignore_ascii_case("content-length") {
                    v.trim().parse::<usize>().ok()
                } else {
                    None
                }
            })
            .unwrap_or(0);

        let body_start = header_end + 4;
        let total_len = body_start + content_len;
        if buffer.len() < total_len {
            break;
        }

        let body_bytes = &buffer[body_start..total_len];
        if let Ok(val) = serde_json::from_slice::<Value>(body_bytes) {
            messages.push(val);
        }
        buffer.drain(..total_len);
    }
    messages
}

pub fn build_initialize_request(id: i64, root_uri: &str) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "method": "initialize",
        "params": {
            "processId": std::process::id(),
            "rootUri": root_uri,
            "capabilities": {
                "textDocument": {
                    "documentSymbol": { "hierarchicalDocumentSymbolSupport": true },
                    "hover": { "contentFormat": ["markdown", "plaintext"] },
                    "completion": { "completionItem": { "snippetSupport": false } },
                    "definition": { "linkSupport": false },
                    "publishDiagnostics": { "relatedInformation": true },
                    "inlayHint": { "dynamicRegistration": false },
                    "codeAction": {
                        "codeActionLiteralSupport": {
                            "codeActionKind": {
                                "valueSet": ["quickfix", "refactor", "source"]
                            }
                        }
                    }
                }
            }
        }
    })
}

pub fn build_did_open_notification(uri: &str, language_id: &str, text: &str) -> Value {
    json!({
        "jsonrpc": "2.0",
        "method": "textDocument/didOpen",
        "params": {
            "textDocument": {
                "uri": uri,
                "languageId": language_id,
                "version": 1,
                "text": text
            }
        }
    })
}

pub fn build_did_change_notification(uri: &str, version: i64, text: &str) -> Value {
    json!({
        "jsonrpc": "2.0",
        "method": "textDocument/didChange",
        "params": {
            "textDocument": {
                "uri": uri,
                "version": version
            },
            "contentChanges": [{ "text": text }]
        }
    })
}

pub fn build_hover_request(id: i64, uri: &str, line_zero_based: u32, character: u32) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "method": "textDocument/hover",
        "params": {
            "textDocument": { "uri": uri },
            "position": { "line": line_zero_based, "character": character }
        }
    })
}

fn path_to_uri(path: &Path) -> String {
    let s = path.to_string_lossy().replace('\\', "/");
    if s.starts_with('/') {
        format!("file://{s}")
    } else {
        format!("file:///{s}")
    }
}

fn uri_to_relative_path(root: &Path, uri: &str) -> String {
    let stripped = uri.strip_prefix("file://").unwrap_or(uri);
    let root_str = root.to_string_lossy().replace('\\', "/");
    stripped
        .strip_prefix(&root_str)
        .unwrap_or(stripped)
        .trim_start_matches('/')
        .to_string()
}

struct LiveLspClient {
    child: Mutex<Child>,
    stdin: Mutex<ChildStdin>,
    next_id: AtomicI64,
    pending: Arc<Mutex<HashMap<i64, mpsc::Sender<Value>>>>,
    diagnostics: Arc<Mutex<HashMap<String, Vec<DiagnosticItem>>>>,
    opened_versions: Mutex<HashMap<String, i64>>,
    root: PathBuf,
}

impl LiveLspClient {
    fn start(program: &str, args: &[&str], root: &Path) -> Result<Arc<Self>, String> {
        let mut child = Command::new(program)
            .args(args)
            .current_dir(root)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| format!("falha ao iniciar {program}: {e}"))?;

        let stdin = child.stdin.take().ok_or("sem stdin no LSP")?;
        let mut stdout = child.stdout.take().ok_or("sem stdout no LSP")?;

        let pending: Arc<Mutex<HashMap<i64, mpsc::Sender<Value>>>> =
            Arc::new(Mutex::new(HashMap::new()));
        let diagnostics: Arc<Mutex<HashMap<String, Vec<DiagnosticItem>>>> =
            Arc::new(Mutex::new(HashMap::new()));

        let pending_clone = Arc::clone(&pending);
        let diag_clone = Arc::clone(&diagnostics);
        let root_clone = root.to_path_buf();

        thread::spawn(move || {
            let mut buffer = Vec::new();
            let mut chunk = [0u8; 8192];
            loop {
                match stdout.read(&mut chunk) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => {
                        buffer.extend_from_slice(&chunk[..n]);
                        for msg in decode_lsp_messages(&mut buffer) {
                            if let Some(id) = msg.get("id").and_then(|v| v.as_i64())
                                && let Ok(mut guard) = pending_clone.lock()
                                && let Some(tx) = guard.remove(&id)
                            {
                                let _ = tx.send(msg);
                                continue;
                            }

                            if msg.get("method").and_then(|m| m.as_str())
                                == Some("textDocument/publishDiagnostics")
                                && let Some(params) = msg.get("params")
                                && let Some(uri) = params.get("uri").and_then(|u| u.as_str())
                            {
                                let rel = uri_to_relative_path(&root_clone, uri);
                                let parsed = parse_publish_diagnostics(&rel, params);
                                if let Ok(mut dguard) = diag_clone.lock() {
                                    dguard.insert(rel, parsed);
                                }
                            }
                        }
                    }
                }
            }
        });

        let client = Arc::new(Self {
            child: Mutex::new(child),
            stdin: Mutex::new(stdin),
            next_id: AtomicI64::new(1),
            pending,
            diagnostics,
            opened_versions: Mutex::new(HashMap::new()),
            root: root.to_path_buf(),
        });

        let root_uri = path_to_uri(root);
        let init_req = build_initialize_request(client.next_id.fetch_add(1, Ordering::SeqCst), &root_uri);
        let _ = client.request_raw(init_req, Duration::from_secs(4));
        let _ = client.send_raw(&json!({
            "jsonrpc": "2.0",
            "method": "initialized",
            "params": {}
        }));

        Ok(client)
    }

    fn send_raw(&self, payload: &Value) -> Result<(), String> {
        let bytes = encode_lsp_message(payload);
        let mut guard = self.stdin.lock().map_err(|e| e.to_string())?;
        guard.write_all(&bytes).map_err(|e| e.to_string())?;
        guard.flush().map_err(|e| e.to_string())?;
        Ok(())
    }

    fn request_raw(&self, mut payload: Value, timeout: Duration) -> Result<Value, String> {
        let id = payload
            .get("id")
            .and_then(|v| v.as_i64())
            .unwrap_or_else(|| self.next_id.fetch_add(1, Ordering::SeqCst));
        payload["id"] = json!(id);

        let (tx, rx) = mpsc::channel();
        {
            let mut guard = self.pending.lock().map_err(|e| e.to_string())?;
            guard.insert(id, tx);
        }
        self.send_raw(&payload)?;

        match rx.recv_timeout(timeout) {
            Ok(val) => Ok(val),
            Err(_) => {
                if let Ok(mut guard) = self.pending.lock() {
                    guard.remove(&id);
                }
                Err("timeout aguardando resposta LSP".into())
            }
        }
    }

    fn sync_document(&self, relative_path: &str, language_id: &str, content: &str) -> Result<(), String> {
        let uri = path_to_uri(&self.root.join(relative_path));
        let mut versions = self.opened_versions.lock().map_err(|e| e.to_string())?;
        if let Some(ver) = versions.get_mut(relative_path) {
            *ver += 1;
            let notif = build_did_change_notification(&uri, *ver, content);
            self.send_raw(&notif)
        } else {
            versions.insert(relative_path.to_string(), 1);
            let notif = build_did_open_notification(&uri, language_id, content);
            self.send_raw(&notif)
        }
    }

    fn complete(
        &self,
        relative_path: &str,
        line_zero: u32,
        col_zero: u32,
    ) -> Vec<LspCompletionItem> {
        let uri = path_to_uri(&self.root.join(relative_path));
        let id = self.next_id.fetch_add(1, Ordering::SeqCst);
        let req = json!({
            "jsonrpc": "2.0",
            "id": id,
            "method": "textDocument/completion",
            "params": {
                "textDocument": { "uri": uri },
                "position": { "line": line_zero, "character": col_zero }
            }
        });
        let Ok(resp) = self.request_raw(req, Duration::from_secs(2)) else {
            return Vec::new();
        };
        parse_completion_response(&resp)
    }

    fn goto_definition(
        &self,
        relative_path: &str,
        line_zero: u32,
        col_zero: u32,
    ) -> Option<LspLocation> {
        let uri = path_to_uri(&self.root.join(relative_path));
        let id = self.next_id.fetch_add(1, Ordering::SeqCst);
        let req = json!({
            "jsonrpc": "2.0",
            "id": id,
            "method": "textDocument/definition",
            "params": {
                "textDocument": { "uri": uri },
                "position": { "line": line_zero, "character": col_zero }
            }
        });
        let resp = self.request_raw(req, Duration::from_secs(2)).ok()?;
        parse_definition_response(&self.root, &resp)
    }

    fn inlay_hints(
        &self,
        relative_path: &str,
        start_line_zero: u32,
        end_line_zero: u32,
    ) -> Vec<LspInlayHint> {
        let uri = path_to_uri(&self.root.join(relative_path));
        let id = self.next_id.fetch_add(1, Ordering::SeqCst);
        let req = json!({
            "jsonrpc": "2.0",
            "id": id,
            "method": "textDocument/inlayHint",
            "params": {
                "textDocument": { "uri": uri },
                "range": {
                    "start": { "line": start_line_zero, "character": 0 },
                    "end": { "line": end_line_zero, "character": 250 }
                }
            }
        });
        let Ok(resp) = self.request_raw(req, Duration::from_secs(2)) else {
            return Vec::new();
        };
        parse_inlay_hints_response(&resp)
    }

    fn code_actions(
        &self,
        relative_path: &str,
        line_zero: u32,
        col_zero: u32,
    ) -> Vec<LspCodeAction> {
        let uri = path_to_uri(&self.root.join(relative_path));
        let id = self.next_id.fetch_add(1, Ordering::SeqCst);
        let req = json!({
            "jsonrpc": "2.0",
            "id": id,
            "method": "textDocument/codeAction",
            "params": {
                "textDocument": { "uri": uri },
                "range": {
                    "start": { "line": line_zero, "character": col_zero },
                    "end": { "line": line_zero, "character": col_zero }
                },
                "context": {
                    "diagnostics": []
                }
            }
        });
        let Ok(resp) = self.request_raw(req, Duration::from_secs(2)) else {
            return Vec::new();
        };
        parse_code_actions_response(&uri, &resp)
    }

    fn shutdown(&self) {
        let id = self.next_id.fetch_add(1, Ordering::SeqCst);
        let _ = self.request_raw(
            json!({ "jsonrpc": "2.0", "id": id, "method": "shutdown", "params": null }),
            Duration::from_millis(400),
        );
        let _ = self.send_raw(&json!({ "jsonrpc": "2.0", "method": "exit", "params": null }));
        if let Ok(mut child) = self.child.lock() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

/// Gerencia sessões LSP persistentes por workspace e linguagem.
#[derive(Default)]
pub struct LspSessionManager {
    sessions: Mutex<HashMap<(PathBuf, String), Arc<LiveLspClient>>>,
}

impl LspSessionManager {
    fn get_or_start_with_spec(
        &self,
        root: &Path,
        program: &str,
        args: &[&str],
    ) -> Result<Arc<LiveLspClient>, String> {
        let key = (root.to_path_buf(), program.to_string());
        let mut guard = self.sessions.lock().map_err(|e| e.to_string())?;
        if let Some(existing) = guard.get(&key) {
            return Ok(Arc::clone(existing));
        }
        let client = LiveLspClient::start(program, args, root)?;
        guard.insert(key, Arc::clone(&client));
        Ok(client)
    }

    pub fn sync_document(&self, root: &Path, relative_path: &str, content: &str) -> Result<(), String> {
        let Some((cmd, args, lang_id)) = find_server_for_path(relative_path) else {
            return Ok(());
        };
        if !binary_exists_in_path(cmd) {
            return Ok(());
        }
        let client = self.get_or_start_with_spec(root, cmd, args)?;
        client.sync_document(relative_path, lang_id, content)
    }

    pub fn complete(
        &self,
        root: &Path,
        relative_path: &str,
        content: &str,
        line_one_based: u32,
        col_one_based: u32,
    ) -> Vec<LspCompletionItem> {
        let Some((cmd, args, lang_id)) = find_server_for_path(relative_path) else {
            return Vec::new();
        };
        if !binary_exists_in_path(cmd) {
            return Vec::new();
        }
        let Ok(client) = self.get_or_start_with_spec(root, cmd, args) else {
            return Vec::new();
        };
        let _ = client.sync_document(relative_path, lang_id, content);
        client.complete(
            relative_path,
            line_one_based.saturating_sub(1),
            col_one_based.saturating_sub(1),
        )
    }

    pub fn goto_definition(
        &self,
        root: &Path,
        relative_path: &str,
        content: &str,
        line_one_based: u32,
        col_one_based: u32,
    ) -> Option<LspLocation> {
        let (cmd, args, lang_id) = find_server_for_path(relative_path)?;
        if !binary_exists_in_path(cmd) {
            return None;
        }
        let client = self.get_or_start_with_spec(root, cmd, args).ok()?;
        let _ = client.sync_document(relative_path, lang_id, content);
        client.goto_definition(
            relative_path,
            line_one_based.saturating_sub(1),
            col_one_based.saturating_sub(1),
        )
    }

    pub fn inlay_hints(
        &self,
        root: &Path,
        relative_path: &str,
        content: &str,
        start_line_one_based: u32,
        end_line_one_based: u32,
    ) -> Vec<LspInlayHint> {
        let Some((cmd, args, lang_id)) = find_server_for_path(relative_path) else {
            return Vec::new();
        };
        if !binary_exists_in_path(cmd) {
            return Vec::new();
        }
        let Ok(client) = self.get_or_start_with_spec(root, cmd, args) else {
            return Vec::new();
        };
        let _ = client.sync_document(relative_path, lang_id, content);
        client.inlay_hints(
            relative_path,
            start_line_one_based.saturating_sub(1),
            end_line_one_based.saturating_sub(1),
        )
    }

    pub fn code_actions(
        &self,
        root: &Path,
        relative_path: &str,
        content: &str,
        line_one_based: u32,
        col_one_based: u32,
    ) -> Vec<LspCodeAction> {
        let Some((cmd, args, lang_id)) = find_server_for_path(relative_path) else {
            return Vec::new();
        };
        if !binary_exists_in_path(cmd) {
            return Vec::new();
        }
        let Ok(client) = self.get_or_start_with_spec(root, cmd, args) else {
            return Vec::new();
        };
        let _ = client.sync_document(relative_path, lang_id, content);
        client.code_actions(
            relative_path,
            line_one_based.saturating_sub(1),
            col_one_based.saturating_sub(1),
        )
    }

    pub fn merged_diagnostics(&self, root: &Path, relative_path: &str, content: &str) -> Vec<DiagnosticItem> {
        let mut all = check_quick_diagnostics(relative_path, content);
        if let Some((cmd, _, _)) = find_server_for_path(relative_path)
            && let Ok(guard) = self.sessions.lock()
            && let Some(client) = guard.get(&(root.to_path_buf(), cmd.to_string()))
            && let Ok(dguard) = client.diagnostics.lock()
            && let Some(live) = dguard.get(relative_path)
        {
            all.extend(live.iter().cloned());
        }
        all
    }

    pub fn shutdown_all(&self) {
        if let Ok(mut guard) = self.sessions.lock() {
            for (_, client) in guard.drain() {
                client.shutdown();
            }
        }
    }
}

fn parse_publish_diagnostics(relative_path: &str, params: &Value) -> Vec<DiagnosticItem> {
    params
        .get("diagnostics")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|item| {
                    let msg = item.get("message").and_then(|m| m.as_str())?.to_string();
                    let start = item.get("range")?.get("start")?;
                    let line = start.get("line").and_then(|v| v.as_u64()).unwrap_or(0) as usize + 1;
                    let col =
                        start.get("character").and_then(|v| v.as_u64()).unwrap_or(0) as usize + 1;
                    let severity = match item.get("severity").and_then(|v| v.as_u64()) {
                        Some(1) => "error",
                        Some(2) => "warning",
                        _ => "info",
                    }
                    .to_string();
                    let source = item
                        .get("source")
                        .and_then(|v| v.as_str())
                        .unwrap_or("lsp")
                        .to_string();
                    Some(DiagnosticItem {
                        path: relative_path.to_string(),
                        line,
                        col,
                        severity,
                        message: msg,
                        source,
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

fn parse_completion_response(resp: &Value) -> Vec<LspCompletionItem> {
    let Some(result) = resp.get("result") else {
        return Vec::new();
    };
    let items = if let Some(arr) = result.as_array() {
        arr
    } else if let Some(arr) = result.get("items").and_then(|v| v.as_array()) {
        arr
    } else {
        return Vec::new();
    };

    items
        .iter()
        .take(50)
        .filter_map(|item| {
            let label = item.get("label").and_then(|l| l.as_str())?.to_string();
            let detail = item
                .get("detail")
                .and_then(|d| d.as_str())
                .map(ToString::to_string);
            let insert_text = item
                .get("insertText")
                .and_then(|t| t.as_str())
                .map(ToString::to_string);
            let kind = match item.get("kind").and_then(|k| k.as_u64()) {
                Some(2 | 3) => Some("function".into()),
                Some(5 | 6) => Some("variable".into()),
                Some(7 | 8 | 22) => Some("type".into()),
                Some(14) => Some("keyword".into()),
                _ => None,
            };
            Some(LspCompletionItem {
                label,
                detail,
                kind,
                insert_text,
            })
        })
        .collect()
}

fn parse_definition_response(root: &Path, resp: &Value) -> Option<LspLocation> {
    let result = resp.get("result")?;
    let target = if let Some(arr) = result.as_array() {
        arr.first()?
    } else {
        result
    };
    let uri = target
        .get("uri")
        .or_else(|| target.get("targetUri"))
        .and_then(|v| v.as_str())?;
    let range = target
        .get("range")
        .or_else(|| target.get("targetSelectionRange"))?;
    let start = range.get("start")?;
    let line = start.get("line").and_then(|v| v.as_u64()).unwrap_or(0) as usize + 1;
    let col = start.get("character").and_then(|v| v.as_u64()).unwrap_or(0) as usize + 1;
    Some(LspLocation {
        path: uri_to_relative_path(root, uri),
        line,
        col,
    })
}

fn parse_inlay_hints_response(resp: &Value) -> Vec<LspInlayHint> {
    let Some(arr) = resp.get("result").and_then(|v| v.as_array()) else {
        return Vec::new();
    };
    arr.iter()
        .take(120)
        .filter_map(|item| {
            let pos = item.get("position")?;
            let line = pos.get("line").and_then(|v| v.as_u64()).unwrap_or(0) as usize + 1;
            let col = pos.get("character").and_then(|v| v.as_u64()).unwrap_or(0) as usize + 1;
            let label = match item.get("label") {
                Some(Value::String(s)) => s.clone(),
                Some(Value::Array(parts)) => parts
                    .iter()
                    .filter_map(|p| p.get("value").and_then(|v| v.as_str()))
                    .collect::<String>(),
                _ => return None,
            };
            if label.trim().is_empty() {
                return None;
            }
            let kind = match item.get("kind").and_then(|k| k.as_u64()) {
                Some(1) => "type",
                Some(2) => "parameter",
                _ => "other",
            }
            .to_string();
            Some(LspInlayHint {
                line,
                col,
                label,
                kind,
            })
        })
        .collect()
}

fn parse_code_actions_response(doc_uri: &str, resp: &Value) -> Vec<LspCodeAction> {
    let Some(arr) = resp.get("result").and_then(|v| v.as_array()) else {
        return Vec::new();
    };
    arr.iter()
        .take(25)
        .filter_map(|item| {
            let title = item.get("title").and_then(|v| v.as_str())?.to_string();
            let kind = item
                .get("kind")
                .and_then(|v| v.as_str())
                .map(ToString::to_string);
            let mut edit_text = None;
            let mut start_line = None;
            let mut start_col = None;
            let mut end_line = None;
            let mut end_col = None;

            if let Some(changes) = item
                .get("edit")
                .and_then(|e| e.get("changes"))
                .and_then(|c| c.as_object())
            {
                let edits = changes
                    .get(doc_uri)
                    .or_else(|| changes.values().next())
                    .and_then(|v| v.as_array());
                if let Some(first) = edits.and_then(|list| list.first()) {
                    edit_text = first
                        .get("newText")
                        .and_then(|v| v.as_str())
                        .map(ToString::to_string);
                    if let Some(range) = first.get("range") {
                        start_line = range
                            .get("start")
                            .and_then(|s| s.get("line"))
                            .and_then(|v| v.as_u64())
                            .map(|v| v as usize + 1);
                        start_col = range
                            .get("start")
                            .and_then(|s| s.get("character"))
                            .and_then(|v| v.as_u64())
                            .map(|v| v as usize + 1);
                        end_line = range
                            .get("end")
                            .and_then(|s| s.get("line"))
                            .and_then(|v| v.as_u64())
                            .map(|v| v as usize + 1);
                        end_col = range
                            .get("end")
                            .and_then(|s| s.get("character"))
                            .and_then(|v| v.as_u64())
                            .map(|v| v as usize + 1);
                    }
                }
            }

            Some(LspCodeAction {
                title,
                kind,
                edit_text,
                start_line,
                start_col,
                end_line,
                end_col,
            })
        })
        .collect()
}

/// Consulta `textDocument/hover` via stdio contra um comando LSP compatível.
#[allow(clippy::too_many_arguments)]
pub fn query_stdio_hover(
    program: &str,
    args: &[&str],
    root: &Path,
    file_uri: &str,
    language_id: &str,
    content: &str,
    line_zero_based: u32,
    character: u32,
    timeout: Duration,
) -> Option<LspHoverResult> {
    let mut child = Command::new(program)
        .args(args)
        .current_dir(root)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;

    let mut stdin = child.stdin.take()?;
    let mut stdout = child.stdout.take()?;

    let root_uri = path_to_uri(root);
    let init = build_initialize_request(1, &root_uri);
    let initialized = json!({ "jsonrpc": "2.0", "method": "initialized", "params": {} });
    let did_open = build_did_open_notification(file_uri, language_id, content);
    let hover = build_hover_request(2, file_uri, line_zero_based, character);
    let shutdown = json!({ "jsonrpc": "2.0", "id": 3, "method": "shutdown", "params": null });
    let exit = json!({ "jsonrpc": "2.0", "method": "exit", "params": null });

    let payload = [
        encode_lsp_message(&init),
        encode_lsp_message(&initialized),
        encode_lsp_message(&did_open),
        encode_lsp_message(&hover),
        encode_lsp_message(&shutdown),
        encode_lsp_message(&exit),
    ]
    .concat();

    let _ = stdin.write_all(&payload);
    let _ = stdin.flush();
    drop(stdin);

    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        let mut raw = Vec::new();
        let _ = stdout.read_to_end(&mut raw);
        let _ = tx.send(raw);
    });

    let mut buf = rx.recv_timeout(timeout).unwrap_or_default();
    let _ = child.kill();
    let _ = child.wait();

    for msg in decode_lsp_messages(&mut buf) {
        if msg.get("id").and_then(|v| v.as_i64()) == Some(2)
            && let Some(result) = msg.get("result")
            && !result.is_null()
        {
            let text = extract_hover_text(result);
            if !text.is_empty() {
                return Some(LspHoverResult {
                    contents: text,
                    source: program.to_string(),
                });
            }
        }
    }

    None
}

fn extract_hover_text(result: &Value) -> String {
    match result.get("contents") {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Object(obj)) => obj
            .get("value")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        Some(Value::Array(arr)) => arr
            .iter()
            .filter_map(|item| match item {
                Value::String(s) => Some(s.as_str()),
                Value::Object(o) => o.get("value").and_then(|v| v.as_str()),
                _ => None,
            })
            .collect::<Vec<_>>()
            .join("\n"),
        _ => String::new(),
    }
}

/// Diagnósticos leves instantâneos (sem subir servidor externo).
pub fn check_quick_diagnostics(path: &str, content: &str) -> Vec<DiagnosticItem> {
    let mut diags = Vec::new();
    let ext = Path::new(path)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();

    if ext == "json"
        && let Err(err) = serde_json::from_str::<Value>(content)
    {
        diags.push(DiagnosticItem {
            path: path.to_string(),
            line: err.line().max(1),
            col: err.column().max(1),
            severity: "error".into(),
            message: format!("JSON inválido: {err}"),
            source: "grandoj-quick".into(),
        });
    }

    if matches!(ext.as_str(), "rs" | "ts" | "tsx" | "js" | "jsx" | "java" | "go") {
        let mut depth: i32 = 0;
        let mut last_open_line = 1usize;
        for (idx, line) in content.lines().enumerate() {
            for ch in line.chars() {
                if ch == '{' {
                    if depth == 0 {
                        last_open_line = idx + 1;
                    }
                    depth += 1;
                } else if ch == '}' {
                    depth -= 1;
                    if depth < 0 {
                        diags.push(DiagnosticItem {
                            path: path.to_string(),
                            line: idx + 1,
                            col: 1,
                            severity: "warning".into(),
                            message: "Chave de fechamento '}' sem abertura correspondente".into(),
                            source: "grandoj-quick".into(),
                        });
                        depth = 0;
                    }
                }
            }
        }
        if depth > 0 {
            diags.push(DiagnosticItem {
                path: path.to_string(),
                line: last_open_line,
                col: 1,
                severity: "warning".into(),
                message: format!("{depth} chave(s) '{{' possivelmente sem fechamento"),
                source: "grandoj-quick".into(),
            });
        }
    }

    diags
}

/// Extrai símbolos estruturais leves localmente (fallback instantâneo sem subir servidor pesado).
pub fn extract_outline_symbols(path: &str, content: &str) -> Vec<DocumentSymbolItem> {
    let ext = Path::new(path)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();

    let mut symbols = Vec::new();
    for (idx, raw_line) in content.lines().enumerate() {
        let line = raw_line.trim();
        let line_num = idx + 1;

        match ext.as_str() {
            "rs" => {
                let clean = line.strip_prefix("pub ").unwrap_or(line);
                if let Some(name) = extract_ident_after(clean, "fn ")
                    .or_else(|| extract_ident_after(clean, "async fn "))
                {
                    symbols.push(DocumentSymbolItem { name, kind: "fn".into(), line: line_num });
                } else if let Some(name) = extract_ident_after(clean, "struct ") {
                    symbols.push(DocumentSymbolItem { name, kind: "struct".into(), line: line_num });
                } else if let Some(name) = extract_ident_after(clean, "enum ") {
                    symbols.push(DocumentSymbolItem { name, kind: "enum".into(), line: line_num });
                } else if let Some(name) = extract_ident_after(clean, "trait ") {
                    symbols.push(DocumentSymbolItem { name, kind: "trait".into(), line: line_num });
                }
            }
            "ts" | "tsx" | "js" | "jsx" => {
                let clean = line.strip_prefix("export ").unwrap_or(line);
                let clean = clean.strip_prefix("default ").unwrap_or(clean);
                if let Some(name) = extract_ident_after(clean, "function ")
                    .or_else(|| extract_ident_after(clean, "async function "))
                {
                    symbols.push(DocumentSymbolItem { name, kind: "function".into(), line: line_num });
                } else if let Some(name) = extract_ident_after(clean, "interface ") {
                    symbols.push(DocumentSymbolItem { name, kind: "interface".into(), line: line_num });
                } else if let Some(name) = extract_ident_after(clean, "class ") {
                    symbols.push(DocumentSymbolItem { name, kind: "class".into(), line: line_num });
                } else if let Some(name) = extract_ident_after(clean, "type ") {
                    symbols.push(DocumentSymbolItem { name, kind: "type".into(), line: line_num });
                }
            }
            "py" => {
                if let Some(name) = extract_ident_after(line, "def ")
                    .or_else(|| extract_ident_after(line, "async def "))
                {
                    symbols.push(DocumentSymbolItem { name, kind: "def".into(), line: line_num });
                } else if let Some(name) = extract_ident_after(line, "class ") {
                    symbols.push(DocumentSymbolItem { name, kind: "class".into(), line: line_num });
                }
            }
            "go" => {
                if let Some(name) = extract_ident_after(line, "func ") {
                    symbols.push(DocumentSymbolItem { name, kind: "func".into(), line: line_num });
                } else if let Some(name) = extract_ident_after(line, "type ") {
                    symbols.push(DocumentSymbolItem { name, kind: "type".into(), line: line_num });
                }
            }
            "md" => {
                if let Some(heading) = line.strip_prefix("# ")
                    .or_else(|| line.strip_prefix("## "))
                    .or_else(|| line.strip_prefix("### "))
                {
                    let name = heading.trim().to_string();
                    if !name.is_empty() {
                        symbols.push(DocumentSymbolItem { name, kind: "heading".into(), line: line_num });
                    }
                }
            }
            _ => {}
        }
    }
    symbols
}

fn extract_ident_after(line: &str, prefix: &str) -> Option<String> {
    let rest = line.strip_prefix(prefix)?;
    let ident: String = rest
        .chars()
        .take_while(|c| c.is_ascii_alphanumeric() || *c == '_')
        .collect();
    if ident.is_empty() { None } else { Some(ident) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn encodes_and_decodes_lsp_content_length_frames() {
        let req = build_initialize_request(1, "file:///workspace");
        let notif = build_did_open_notification("file:///workspace/main.rs", "rust", "fn main() {}");

        let mut buf = encode_lsp_message(&req);
        let mut second = encode_lsp_message(&notif);
        buf.extend_from_slice(&second[..6]);
        let first_batch = decode_lsp_messages(&mut buf);
        assert_eq!(first_batch.len(), 1);
        assert_eq!(first_batch[0]["method"], "initialize");

        buf.extend_from_slice(&second.drain(6..).collect::<Vec<u8>>());
        let second_batch = decode_lsp_messages(&mut buf);
        assert_eq!(second_batch.len(), 1);
        assert_eq!(second_batch[0]["method"], "textDocument/didOpen");
        assert!(buf.is_empty());
    }

    #[test]
    fn extracts_rust_and_typescript_outline_symbols() {
        let rs_code = "pub struct Config {}\npub fn start_ide() {}\n";
        let rs_syms = extract_outline_symbols("src/lib.rs", rs_code);
        assert_eq!(rs_syms.len(), 2);
        assert_eq!(rs_syms[0].name, "Config");
        assert_eq!(rs_syms[1].name, "start_ide");

        let ts_code = "export interface Tab {}\nexport function App() {}\n";
        let ts_syms = extract_outline_symbols("src/App.tsx", ts_code);
        assert_eq!(ts_syms.len(), 2);
        assert_eq!(ts_syms[0].kind, "interface");
        assert_eq!(ts_syms[1].name, "App");
    }

    #[test]
    fn detects_known_lsp_servers_list() {
        let servers = detect_installed_servers();
        assert!(servers.iter().any(|s| s.id == "rust-analyzer"));
        assert!(servers.iter().any(|s| s.id == "typescript-language-server"));
    }

    #[test]
    fn checks_quick_json_and_brace_diagnostics() {
        let bad_json = "{\n  \"name\": \n}";
        let json_diags = check_quick_diagnostics("package.json", bad_json);
        assert_eq!(json_diags.len(), 1);
        assert_eq!(json_diags[0].severity, "error");
        assert!(json_diags[0].line >= 2);

        let unclosed_rs = "fn demo() {\n  let x = 1;\n";
        let rs_diags = check_quick_diagnostics("src/main.rs", unclosed_rs);
        assert_eq!(rs_diags.len(), 1);
        assert_eq!(rs_diags[0].severity, "warning");
    }

    #[test]
    fn queries_mock_stdio_lsp_hover() {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("time")
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("grandoj_lsp_{nanos}"));
        fs::create_dir_all(&dir).expect("create temp dir");

        let script = r#"
import json, sys
body = json.dumps({"jsonrpc": "2.0", "id": 2, "result": {"contents": {"kind": "markdown", "value": "fn demo()"}}}).encode()
sys.stdout.buffer.write(f"Content-Length: {len(body)}\r\n\r\n".encode() + body)
sys.stdout.buffer.flush()
"#;
        let res = query_stdio_hover(
            "python3",
            &["-c", script],
            &dir,
            "file:///main.rs",
            "rust",
            "fn demo() {}",
            0,
            3,
            Duration::from_secs(3),
        );
        assert_eq!(
            res,
            Some(LspHoverResult {
                contents: "fn demo()".into(),
                source: "python3".into(),
            })
        );

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn persistent_lsp_session_handles_completion_definition_and_diagnostics() {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("time")
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("grandoj_lsp_live_{nanos}"));
        fs::create_dir_all(&dir).expect("create temp dir");

        let script = r#"
import json, sys
def send(obj):
    raw = json.dumps(obj).encode()
    sys.stdout.buffer.write(f"Content-Length: {len(raw)}\r\n\r\n".encode() + raw)
    sys.stdout.buffer.flush()

buf = b""
while True:
    chunk = sys.stdin.buffer.read1(4096)
    if not chunk:
        break
    buf += chunk
    while b"\r\n\r\n" in buf:
        idx = buf.index(b"\r\n\r\n")
        hdr = buf[:idx].decode()
        length = 0
        for line in hdr.splitlines():
            if line.lower().startswith("content-length:"):
                length = int(line.split(":")[1].strip())
        if len(buf) < idx + 4 + length:
            break
        msg = json.loads(buf[idx+4:idx+4+length].decode())
        buf = buf[idx+4+length:]
        m = msg.get("method")
        if m == "initialize":
            send({"jsonrpc": "2.0", "id": msg["id"], "result": {"capabilities": {}}})
        elif m == "textDocument/didOpen":
            send({"jsonrpc": "2.0", "method": "textDocument/publishDiagnostics", "params": {
                "uri": msg["params"]["textDocument"]["uri"],
                "diagnostics": [{"range": {"start": {"line": 0, "character": 0}}, "severity": 2, "message": "unused var", "source": "mock-lsp"}]
            }})
        elif m == "textDocument/completion":
            send({"jsonrpc": "2.0", "id": msg["id"], "result": [{"label": "println!", "kind": 3, "detail": "macro"}]})
        elif m == "textDocument/definition":
            send({"jsonrpc": "2.0", "id": msg["id"], "result": {"uri": msg["params"]["textDocument"]["uri"], "range": {"start": {"line": 4, "character": 2}}}})
        elif m == "textDocument/inlayHint":
            send({"jsonrpc": "2.0", "id": msg["id"], "result": [{"position": {"line": 0, "character": 9}, "label": ": i32", "kind": 1}]})
        elif m == "textDocument/codeAction":
            uri = msg["params"]["textDocument"]["uri"]
            send({"jsonrpc": "2.0", "id": msg["id"], "result": [{"title": "Remover variável não usada", "kind": "quickfix", "edit": {"changes": {uri: [{"range": {"start": {"line": 0, "character": 0}, "end": {"line": 0, "character": 5}}, "newText": "// unused"}]}}}]})
        elif m == "shutdown":
            send({"jsonrpc": "2.0", "id": msg["id"], "result": None})
            sys.exit(0)
"#;

        let client = LiveLspClient::start("python3", &["-c", script], &dir).expect("start");
        client
            .sync_document("src/main.rs", "rust", "fn main() {}")
            .expect("didOpen");

        thread::sleep(Duration::from_millis(80));
        let completions = client.complete("src/main.rs", 0, 5);
        assert_eq!(completions.len(), 1);
        assert_eq!(completions[0].label, "println!");

        let def = client.goto_definition("src/main.rs", 0, 5).expect("def");
        assert_eq!(def.path, "src/main.rs");
        assert_eq!(def.line, 5);
        assert_eq!(def.col, 3);

        let hints = client.inlay_hints("src/main.rs", 0, 10);
        assert_eq!(hints.len(), 1);
        assert_eq!(hints[0].label, ": i32");
        assert_eq!(hints[0].kind, "type");

        let actions = client.code_actions("src/main.rs", 0, 1);
        assert_eq!(actions.len(), 1);
        assert_eq!(actions[0].title, "Remover variável não usada");
        assert_eq!(actions[0].edit_text.as_deref(), Some("// unused"));

        let dguard = client.diagnostics.lock().expect("diag");
        assert_eq!(dguard.get("src/main.rs").map(|v| v.len()), Some(1));
        drop(dguard);

        client.shutdown();
        let _ = fs::remove_dir_all(&dir);
    }
}
