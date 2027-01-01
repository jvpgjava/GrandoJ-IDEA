use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::env;
use std::path::Path;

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

struct ServerSpec {
    id: &'static str,
    language: &'static str,
    command: &'static str,
    install_hint: &'static str,
}

const KNOWN_SERVERS: &[ServerSpec] = &[
    ServerSpec {
        id: "rust-analyzer",
        language: "Rust",
        command: "rust-analyzer",
        install_hint: "rustup component add rust-analyzer",
    },
    ServerSpec {
        id: "typescript-language-server",
        language: "TypeScript / JavaScript",
        command: "typescript-language-server",
        install_hint: "npm i -g typescript-language-server typescript",
    },
    ServerSpec {
        id: "pyright",
        language: "Python",
        command: "pyright-langserver",
        install_hint: "npm i -g pyright",
    },
    ServerSpec {
        id: "gopls",
        language: "Go",
        command: "gopls",
        install_hint: "go install golang.org/x/tools/gopls@latest",
    },
    ServerSpec {
        id: "jdtls",
        language: "Java",
        command: "jdtls",
        install_hint: "Instalar Eclipse JDT Language Server no PATH",
    },
    ServerSpec {
        id: "clangd",
        language: "C / C++",
        command: "clangd",
        install_hint: "sudo apt install clangd",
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
    loop {
        let Some(header_end) = buffer
            .windows(4)
            .position(|w| w == b"\r\n\r\n")
        else {
            break;
        };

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
                    "hover": { "contentFormat": ["markdown", "plaintext"] }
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

    #[test]
    fn encodes_and_decodes_lsp_content_length_frames() {
        let req = build_initialize_request(1, "file:///workspace");
        let notif = build_did_open_notification("file:///workspace/main.rs", "rust", "fn main() {}");

        let mut buf = encode_lsp_message(&req);
        let mut second = encode_lsp_message(&notif);
        // Simula recepção parcial primeiro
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
}
