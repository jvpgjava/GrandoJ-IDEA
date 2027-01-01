use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{BTreeSet, HashMap};
use std::env;
use std::fs;
use std::io::{Read, Write};
use std::path::Path;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::{Arc, Mutex, mpsc};
use std::thread;
use std::time::Duration;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DapAdapterStatus {
    pub id: String,
    pub language: String,
    pub command: String,
    pub available: bool,
    pub install_hint: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DapLaunchConfig {
    pub name: String,
    pub adapter: String,
    pub program: String,
    #[serde(default)]
    pub args: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DapBreakpoint {
    pub path: String,
    pub line: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DapStackFrame {
    pub id: i64,
    pub name: String,
    pub path: String,
    pub line: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DapVariable {
    pub name: String,
    pub value: String,
    pub var_type: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct DapSnapshot {
    pub running: bool,
    pub stopped: bool,
    pub stop_reason: Option<String>,
    pub thread_id: Option<i64>,
    pub stack_frames: Vec<DapStackFrame>,
    pub variables: Vec<DapVariable>,
}

struct AdapterSpec {
    id: &'static str,
    language: &'static str,
    command: &'static str,
    install_hint: &'static str,
}

const KNOWN_ADAPTERS: &[AdapterSpec] = &[
    AdapterSpec {
        id: "codelldb",
        language: "Rust / C / C++",
        command: "codelldb",
        install_hint: "Instalar codelldb no PATH para depurar binários nativos",
    },
    AdapterSpec {
        id: "debugpy",
        language: "Python",
        command: "debugpy",
        install_hint: "pip install debugpy",
    },
    AdapterSpec {
        id: "delve",
        language: "Go",
        command: "dlv",
        install_hint: "go install github.com/go-delve/delve/cmd/dlv@latest",
    },
    AdapterSpec {
        id: "netcoredbg",
        language: "C# / .NET",
        command: "netcoredbg",
        install_hint: "Instalar netcoredbg no PATH",
    },
];

fn binary_exists_in_path(bin: &str) -> bool {
    let Some(path_var) = env::var_os("PATH") else {
        return false;
    };
    for dir in env::split_paths(&path_var) {
        if dir.join(bin).is_file() {
            return true;
        }
        #[cfg(target_os = "windows")]
        if dir.join(format!("{bin}.exe")).is_file() {
            return true;
        }
    }
    false
}

/// Descobre adaptadores DAP instalados no PATH sem baixar nada silenciosamente.
pub fn detect_dap_adapters() -> Vec<DapAdapterStatus> {
    KNOWN_ADAPTERS
        .iter()
        .map(|spec| DapAdapterStatus {
            id: spec.id.to_string(),
            language: spec.language.to_string(),
            command: spec.command.to_string(),
            available: binary_exists_in_path(spec.command),
            install_hint: spec.install_hint.to_string(),
        })
        .collect()
}

/// Lê configurações de `.grandoj/launch.json` caso existam no workspace.
pub fn load_launch_configs(root: &Path) -> Vec<DapLaunchConfig> {
    let path = root.join(".grandoj").join("launch.json");
    let Ok(raw) = fs::read_to_string(path) else {
        return Vec::new();
    };
    if let Ok(list) = serde_json::from_str::<Vec<DapLaunchConfig>>(&raw) {
        return list;
    }
    if let Ok(obj) = serde_json::from_str::<Value>(&raw)
        && let Some(configs) = obj.get("configurations")
        && let Ok(list) = serde_json::from_value::<Vec<DapLaunchConfig>>(configs.clone())
    {
        return list;
    }
    Vec::new()
}

pub fn encode_dap_message(payload: &Value) -> Vec<u8> {
    let body = serde_json::to_string(payload).unwrap_or_else(|_| "{}".to_string());
    let header = format!("Content-Length: {}\r\n\r\n", body.len());
    let mut out = header.into_bytes();
    out.extend_from_slice(body.as_bytes());
    out
}

pub fn decode_dap_messages(buffer: &mut Vec<u8>) -> Vec<Value> {
    let mut messages = Vec::new();
    loop {
        let Some(header_end) = buffer.windows(4).position(|w| w == b"\r\n\r\n") else {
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
        if let Ok(val) = serde_json::from_slice::<Value>(&buffer[body_start..total_len]) {
            messages.push(val);
        }
        buffer.drain(..total_len);
    }
    messages
}

struct LiveDapSession {
    child: Mutex<Child>,
    stdin: Mutex<ChildStdin>,
    next_seq: AtomicI64,
    pending: Arc<Mutex<HashMap<i64, mpsc::Sender<Value>>>>,
    snapshot: Arc<Mutex<DapSnapshot>>,
}

impl LiveDapSession {
    fn start(
        command: &str,
        args: &[&str],
        cwd: &Path,
        program_to_debug: &str,
        program_args: &[String],
        breakpoints: &[DapBreakpoint],
    ) -> Result<Arc<Self>, String> {
        let mut child = Command::new(command)
            .args(args)
            .current_dir(cwd)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| format!("falha ao iniciar adaptador DAP '{command}': {e}"))?;

        let stdin = child.stdin.take().ok_or("sem stdin DAP")?;
        let mut stdout = child.stdout.take().ok_or("sem stdout DAP")?;

        let pending: Arc<Mutex<HashMap<i64, mpsc::Sender<Value>>>> =
            Arc::new(Mutex::new(HashMap::new()));
        let snapshot: Arc<Mutex<DapSnapshot>> = Arc::new(Mutex::new(DapSnapshot {
            running: true,
            ..Default::default()
        }));

        let pending_clone = Arc::clone(&pending);
        let snapshot_clone = Arc::clone(&snapshot);

        thread::spawn(move || {
            let mut buffer = Vec::new();
            let mut chunk = [0u8; 8192];
            loop {
                match stdout.read(&mut chunk) {
                    Ok(0) | Err(_) => {
                        if let Ok(mut sg) = snapshot_clone.lock() {
                            sg.running = false;
                            sg.stopped = false;
                        }
                        break;
                    }
                    Ok(n) => {
                        buffer.extend_from_slice(&chunk[..n]);
                        for msg in decode_dap_messages(&mut buffer) {
                            let msg_type = msg.get("type").and_then(|v| v.as_str()).unwrap_or("");
                            if msg_type == "response" {
                                if let Some(req_seq) = msg.get("request_seq").and_then(|v| v.as_i64())
                                    && let Ok(mut guard) = pending_clone.lock()
                                    && let Some(tx) = guard.remove(&req_seq)
                                {
                                    let _ = tx.send(msg);
                                }
                            } else if msg_type == "event" {
                                let evt = msg.get("event").and_then(|v| v.as_str()).unwrap_or("");
                                if evt == "stopped" {
                                    if let Ok(mut sg) = snapshot_clone.lock() {
                                        sg.stopped = true;
                                        sg.stop_reason = msg
                                            .pointer("/body/reason")
                                            .and_then(|v| v.as_str())
                                            .map(ToString::to_string);
                                        sg.thread_id = msg
                                            .pointer("/body/threadId")
                                            .and_then(|v| v.as_i64())
                                            .or(Some(1));
                                    }
                                } else if evt == "terminated" || evt == "exited" {
                                    if let Ok(mut sg) = snapshot_clone.lock() {
                                        sg.running = false;
                                        sg.stopped = false;
                                    }
                                }
                            }
                        }
                    }
                }
            }
        });

        let session = Arc::new(Self {
            child: Mutex::new(child),
            stdin: Mutex::new(stdin),
            next_seq: AtomicI64::new(1),
            pending,
            snapshot,
        });

        session.request(
            "initialize",
            json!({
                "clientID": "grandoj-idea",
                "adapterID": command,
                "linesStartAt1": true,
                "columnsStartAt1": true,
                "pathFormat": "path"
            }),
            Duration::from_secs(3),
        )?;

        session.request(
            "launch",
            json!({
                "program": program_to_debug,
                "args": program_args,
                "cwd": cwd.to_string_lossy(),
                "stopOnEntry": false
            }),
            Duration::from_secs(3),
        )?;

        // Agrupa breakpoints por arquivo
        let mut by_file: HashMap<&str, Vec<usize>> = HashMap::new();
        for bp in breakpoints {
            by_file.entry(&bp.path).or_default().push(bp.line);
        }
        for (file, lines) in by_file {
            let full = cwd.join(file);
            let bps: Vec<Value> = lines.into_iter().map(|line| json!({ "line": line })).collect();
            let _ = session.request(
                "setBreakpoints",
                json!({
                    "source": { "path": full.to_string_lossy() },
                    "breakpoints": bps
                }),
                Duration::from_secs(2),
            );
        }

        let _ = session.request("configurationDone", json!({}), Duration::from_secs(2));
        session.refresh_stack_and_vars();
        Ok(session)
    }

    fn request(&self, command: &str, arguments: Value, timeout: Duration) -> Result<Value, String> {
        let seq = self.next_seq.fetch_add(1, Ordering::SeqCst);
        let payload = json!({
            "seq": seq,
            "type": "request",
            "command": command,
            "arguments": arguments
        });

        let (tx, rx) = mpsc::channel();
        {
            let mut guard = self.pending.lock().map_err(|e| e.to_string())?;
            guard.insert(seq, tx);
        }

        let bytes = encode_dap_message(&payload);
        {
            let mut stdin = self.stdin.lock().map_err(|e| e.to_string())?;
            stdin.write_all(&bytes).map_err(|e| e.to_string())?;
            stdin.flush().map_err(|e| e.to_string())?;
        }

        match rx.recv_timeout(timeout) {
            Ok(resp) => Ok(resp),
            Err(_) => {
                if let Ok(mut guard) = self.pending.lock() {
                    guard.remove(&seq);
                }
                Err(format!("timeout DAP em '{command}'"))
            }
        }
    }

    fn refresh_stack_and_vars(&self) {
        let thread_id = self
            .snapshot
            .lock()
            .ok()
            .and_then(|s| s.thread_id)
            .unwrap_or(1);

        let Ok(stack_resp) = self.request(
            "stackTrace",
            json!({ "threadId": thread_id, "startFrame": 0, "levels": 20 }),
            Duration::from_secs(2),
        ) else {
            return;
        };

        let frames: Vec<DapStackFrame> = stack_resp
            .pointer("/body/stackFrames")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|f| {
                        Some(DapStackFrame {
                            id: f.get("id")?.as_i64()?,
                            name: f.get("name")?.as_str()?.to_string(),
                            path: f
                                .pointer("/source/path")
                                .and_then(|p| p.as_str())
                                .unwrap_or("")
                                .to_string(),
                            line: f.get("line").and_then(|l| l.as_u64()).unwrap_or(1) as usize,
                        })
                    })
                    .collect()
            })
            .unwrap_or_default();

        let mut vars = Vec::new();
        if let Some(top) = frames.first()
            && let Ok(scopes_resp) = self.request(
                "scopes",
                json!({ "frameId": top.id }),
                Duration::from_secs(2),
            )
            && let Some(var_ref) = scopes_resp
                .pointer("/body/scopes/0/variablesReference")
                .and_then(|v| v.as_i64())
            && let Ok(vars_resp) = self.request(
                "variables",
                json!({ "variablesReference": var_ref }),
                Duration::from_secs(2),
            )
            && let Some(arr) = vars_resp.pointer("/body/variables").and_then(|v| v.as_array())
        {
            for v in arr.iter().take(40) {
                if let (Some(name), Some(value)) = (
                    v.get("name").and_then(|s| s.as_str()),
                    v.get("value").and_then(|s| s.as_str()),
                ) {
                    vars.push(DapVariable {
                        name: name.to_string(),
                        value: value.to_string(),
                        var_type: v
                            .get("type")
                            .and_then(|s| s.as_str())
                            .unwrap_or("")
                            .to_string(),
                    });
                }
            }
        }

        if let Ok(mut sg) = self.snapshot.lock() {
            sg.stack_frames = frames;
            sg.variables = vars;
        }
    }

    fn step_command(&self, command: &str) -> Result<DapSnapshot, String> {
        let thread_id = self
            .snapshot
            .lock()
            .ok()
            .and_then(|s| s.thread_id)
            .unwrap_or(1);

        if command == "disconnect" {
            let _ = self.request("disconnect", json!({ "terminateDebuggee": true }), Duration::from_secs(1));
            if let Ok(mut child) = self.child.lock() {
                let _ = child.kill();
                let _ = child.wait();
            }
            if let Ok(mut sg) = self.snapshot.lock() {
                sg.running = false;
                sg.stopped = false;
            }
            return Ok(self.snapshot.lock().map(|s| s.clone()).unwrap_or_default());
        }

        if let Ok(mut sg) = self.snapshot.lock() {
            sg.stopped = false;
        }
        self.request(command, json!({ "threadId": thread_id }), Duration::from_secs(2))?;
        thread::sleep(Duration::from_millis(40));
        self.refresh_stack_and_vars();
        Ok(self.snapshot.lock().map(|s| s.clone()).unwrap_or_default())
    }
}

/// Gerenciador de breakpoints persistidos em memória e sessão DAP ativa.
#[derive(Default)]
pub struct DapSessionManager {
    breakpoints: Mutex<BTreeSet<(String, usize)>>,
    active: Mutex<Option<Arc<LiveDapSession>>>,
}

impl DapSessionManager {
    pub fn toggle_breakpoint(&self, path: &str, line: usize) -> Vec<DapBreakpoint> {
        let mut guard = self.breakpoints.lock().expect("bp lock");
        let key = (path.to_string(), line);
        if !guard.remove(&key) {
            guard.insert(key);
        }
        guard
            .iter()
            .map(|(p, l)| DapBreakpoint {
                path: p.clone(),
                line: *l,
            })
            .collect()
    }

    pub fn list_breakpoints(&self) -> Vec<DapBreakpoint> {
        let guard = self.breakpoints.lock().expect("bp lock");
        guard
            .iter()
            .map(|(p, l)| DapBreakpoint {
                path: p.clone(),
                line: *l,
            })
            .collect()
    }

    pub fn start_session(
        &self,
        adapter_command: &str,
        cwd: &Path,
        program: &str,
        args: &[String],
    ) -> Result<DapSnapshot, String> {
        let bps = self.list_breakpoints();
        let session = LiveDapSession::start(adapter_command, &[], cwd, program, args, &bps)?;
        let snap = session.snapshot.lock().map(|s| s.clone()).unwrap_or_default();
        let mut active = self.active.lock().map_err(|e| e.to_string())?;
        *active = Some(session);
        Ok(snap)
    }

    pub fn run_command(&self, command: &str) -> Result<DapSnapshot, String> {
        let session = {
            let guard = self.active.lock().map_err(|e| e.to_string())?;
            guard
                .as_ref()
                .cloned()
                .ok_or_else(|| "nenhuma sessão DAP ativa".to_string())?
        };
        let snap = session.step_command(command)?;
        if command == "disconnect"
            && let Ok(mut guard) = self.active.lock()
        {
            *guard = None;
        }
        Ok(snap)
    }

    pub fn snapshot(&self) -> DapSnapshot {
        let guard = self.active.lock().ok();
        if let Some(Some(sess)) = guard.as_deref()
            && let Ok(sg) = sess.snapshot.lock()
        {
            return sg.clone();
        }
        DapSnapshot::default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn loads_launch_configs_and_toggles_breakpoints() {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("time")
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("grandoj_dap_cfg_{nanos}"));
        fs::create_dir_all(dir.join(".grandoj")).expect("mkdir");
        fs::write(
            dir.join(".grandoj/launch.json"),
            r#"[{"name":"Run App","adapter":"codelldb","program":"target/debug/app","args":["--help"]}]"#,
        )
        .expect("write");

        let cfgs = load_launch_configs(&dir);
        assert_eq!(cfgs.len(), 1);
        assert_eq!(cfgs[0].name, "Run App");

        let mgr = DapSessionManager::default();
        let bps = mgr.toggle_breakpoint("src/main.rs", 12);
        assert_eq!(bps.len(), 1);
        let bps_after = mgr.toggle_breakpoint("src/main.rs", 12);
        assert!(bps_after.is_empty());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn runs_full_dap_session_against_mock_adapter() {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("time")
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("grandoj_dap_e2e_{nanos}"));
        fs::create_dir_all(&dir).expect("mkdir");

        let script = r#"
import json, sys
def send(obj):
    raw = json.dumps(obj).encode()
    sys.stdout.buffer.write(f"Content-Length: {len(raw)}\r\n\r\n".encode() + raw)
    sys.stdout.buffer.flush()

buf = b""
seq = 1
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
        cmd = msg.get("command")
        send({"seq": seq, "type": "response", "request_seq": msg["seq"], "success": True, "command": cmd, "body": (
            {"stackFrames": [{"id": 1, "name": "main", "source": {"path": "src/main.rs"}, "line": 7}]} if cmd == "stackTrace"
            else {"scopes": [{"name": "Locals", "variablesReference": 10}]} if cmd == "scopes"
            else {"variables": [{"name": "counter", "value": "42", "type": "i32"}]} if cmd == "variables"
            else {}
        )})
        seq += 1
        if cmd == "configurationDone":
            send({"seq": seq, "type": "event", "event": "stopped", "body": {"reason": "breakpoint", "threadId": 1}})
            seq += 1
        elif cmd == "disconnect":
            sys.exit(0)
"#;

        let session = LiveDapSession::start(
            "python3",
            &["-c", script],
            &dir,
            "target/debug/demo",
            &[],
            &[DapBreakpoint {
                path: "src/main.rs".into(),
                line: 7,
            }],
        )
        .expect("start dap");

        let snap = session.snapshot.lock().expect("snap").clone();
        assert!(snap.running);
        assert!(snap.stopped);
        assert_eq!(snap.stack_frames.len(), 1);
        assert_eq!(snap.variables[0].name, "counter");
        assert_eq!(snap.variables[0].value, "42");

        let end = session.step_command("disconnect").expect("disconnect");
        assert!(!end.running);

        let _ = fs::remove_dir_all(&dir);
    }
}
