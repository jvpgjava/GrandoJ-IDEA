use grandoj_core::CoreError;
use ignore::WalkBuilder;
use portable_pty::{CommandBuilder, MasterPty, PtySize, native_pty_system};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::io::{Read, Write};
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};
use tokio::process::Command;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DiscoveredTask {
    pub id: String,
    pub label: String,
    pub source: String,
    pub program: String,
    pub args: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TestCaseSpec {
    pub id: String,
    pub name: String,
    pub file_path: String,
    pub line: usize,
    pub framework: String,
    pub program: String,
    pub args: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CommandOutput {
    pub program: String,
    pub args: Vec<String>,
    pub exit_code: i32,
    pub stdout: String,
    pub stderr: String,
    pub duration_ms: u64,
    pub timed_out: bool,
}

struct PtySessionHandle {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    child: Box<dyn portable_pty::Child + Send + Sync>,
}

/// Gerenciador de sessões PTY interativas reais (shell completo com ANSI e resize).
#[derive(Default)]
pub struct PtyManager {
    sessions: Arc<Mutex<HashMap<String, PtySessionHandle>>>,
}

impl PtyManager {
    pub fn spawn<F>(
        &self,
        session_id: String,
        cwd: &Path,
        cols: u16,
        rows: u16,
        on_output: F,
    ) -> Result<(), CoreError>
    where
        F: Fn(String) + Send + 'static,
    {
        let pty_system = native_pty_system();
        let pair = pty_system
            .openpty(PtySize {
                rows: rows.max(8),
                cols: cols.max(20),
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| CoreError::InvalidPath(format!("erro ao abrir PTY: {e}")))?;

        #[cfg(target_os = "windows")]
        let shell = std::env::var("COMSPEC").unwrap_or_else(|_| "cmd.exe".to_string());
        #[cfg(not(target_os = "windows"))]
        let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/sh".to_string());

        let mut cmd = CommandBuilder::new(shell);
        cmd.cwd(cwd);
        cmd.env("TERM", "xterm-256color");

        let child = pair
            .slave
            .spawn_command(cmd)
            .map_err(|e| CoreError::InvalidPath(format!("erro ao iniciar shell no PTY: {e}")))?;
        drop(pair.slave);

        let mut reader = pair
            .master
            .try_clone_reader()
            .map_err(|e| CoreError::InvalidPath(format!("erro ao clonar leitor PTY: {e}")))?;
        let writer = pair
            .master
            .take_writer()
            .map_err(|e| CoreError::InvalidPath(format!("erro ao abrir escritor PTY: {e}")))?;

        {
            let mut guard = self
                .sessions
                .lock()
                .map_err(|e| CoreError::InvalidPath(format!("lock PTY: {e}")))?;
            guard.insert(
                session_id,
                PtySessionHandle {
                    master: pair.master,
                    writer,
                    child,
                },
            );
        }

        thread::spawn(move || {
            let mut buf = [0u8; 4096];
            loop {
                match reader.read(&mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => {
                        let text = String::from_utf8_lossy(&buf[..n]).into_owned();
                        on_output(text);
                    }
                }
            }
        });

        Ok(())
    }

    pub fn write(&self, session_id: &str, data: &str) -> Result<(), CoreError> {
        let mut guard = self
            .sessions
            .lock()
            .map_err(|e| CoreError::InvalidPath(format!("lock PTY: {e}")))?;
        let handle = guard
            .get_mut(session_id)
            .ok_or_else(|| CoreError::InvalidPath(format!("sessão PTY não encontrada: {session_id}")))?;
        handle.writer.write_all(data.as_bytes())?;
        handle.writer.flush()?;
        Ok(())
    }

    pub fn resize(&self, session_id: &str, cols: u16, rows: u16) -> Result<(), CoreError> {
        let guard = self
            .sessions
            .lock()
            .map_err(|e| CoreError::InvalidPath(format!("lock PTY: {e}")))?;
        if let Some(handle) = guard.get(session_id) {
            handle
                .master
                .resize(PtySize {
                    rows: rows.max(8),
                    cols: cols.max(20),
                    pixel_width: 0,
                    pixel_height: 0,
                })
                .map_err(|e| CoreError::InvalidPath(format!("erro ao redimensionar PTY: {e}")))?;
        }
        Ok(())
    }

    pub fn close(&self, session_id: &str) -> Result<(), CoreError> {
        let mut guard = self
            .sessions
            .lock()
            .map_err(|e| CoreError::InvalidPath(format!("lock PTY: {e}")))?;
        if let Some(mut handle) = guard.remove(session_id) {
            let _ = handle.child.kill();
            let _ = handle.child.wait();
        }
        Ok(())
    }
}

/// Descobre casos de teste individuais no workspace (Rust, Vitest/Jest, Pytest, Go).
pub fn discover_test_cases(root: &Path, limit: usize) -> Vec<TestCaseSpec> {
    let mut cases = Vec::new();
    let max_cases = limit.clamp(1, 300);

    let walker = WalkBuilder::new(root)
        .hidden(false)
        .git_ignore(true)
        .filter_entry(|e| e.file_name() != ".git" && e.file_name() != "node_modules" && e.file_name() != "target")
        .build();

    for result in walker {
        if cases.len() >= max_cases {
            break;
        }
        let Ok(entry) = result else {
            continue;
        };
        if !entry.file_type().map(|f| f.is_file()).unwrap_or(false) {
            continue;
        }
        let Ok(rel) = entry.path().strip_prefix(root) else {
            continue;
        };
        let rel_str = rel.to_string_lossy().replace('\\', "/");
        let Ok(text) = fs::read_to_string(entry.path()) else {
            continue;
        };

        if rel_str.ends_with(".rs") {
            let lines: Vec<&str> = text.lines().collect();
            for i in 0..lines.len() {
                let t = lines[i].trim();
                if t == "#[test]" || t == "#[tokio::test]" {
                    for (offset, next_line) in lines.iter().enumerate().skip(i + 1).take(4) {
                        let clean = next_line.trim().strip_prefix("async ").unwrap_or(next_line.trim());
                        if let Some(rest) = clean.strip_prefix("fn ") {
                            let name: String = rest
                                .chars()
                                .take_while(|c| c.is_ascii_alphanumeric() || *c == '_')
                                .collect();
                            if !name.is_empty() {
                                cases.push(TestCaseSpec {
                                    id: format!("rs:{rel_str}:{name}"),
                                    name: name.clone(),
                                    file_path: rel_str.clone(),
                                    line: i + offset + 1,
                                    framework: "Cargo".into(),
                                    program: "cargo".into(),
                                    args: vec!["test".into(), name],
                                });
                            }
                            break;
                        }
                    }
                }
            }
        } else if rel_str.ends_with(".test.ts")
            || rel_str.ends_with(".test.tsx")
            || rel_str.ends_with(".spec.ts")
        {
            for (idx, line) in text.lines().enumerate() {
                let t = line.trim();
                if let Some(after) = t.strip_prefix("it(").or_else(|| t.strip_prefix("test(")) {
                    let quote = after.chars().next().unwrap_or('"');
                    if (quote == '"' || quote == '\'' || quote == '`')
                        && let Some(end) = after[1..].find(quote)
                    {
                        let name = after[1..1 + end].to_string();
                        cases.push(TestCaseSpec {
                            id: format!("js:{rel_str}:{}", idx + 1),
                            name: name.clone(),
                            file_path: rel_str.clone(),
                            line: idx + 1,
                            framework: "Vitest".into(),
                            program: "pnpm".into(),
                            args: vec!["test".into(), rel_str.clone(), "-t".into(), name],
                        });
                    }
                }
            }
        } else if rel_str.ends_with(".py") {
            for (idx, line) in text.lines().enumerate() {
                let t = line.trim();
                if let Some(rest) = t.strip_prefix("def test_") {
                    let suffix: String = rest
                        .chars()
                        .take_while(|c| c.is_ascii_alphanumeric() || *c == '_')
                        .collect();
                    let name = format!("test_{suffix}");
                    cases.push(TestCaseSpec {
                        id: format!("py:{rel_str}:{name}"),
                        name: name.clone(),
                        file_path: rel_str.clone(),
                        line: idx + 1,
                        framework: "Pytest".into(),
                        program: "pytest".into(),
                        args: vec![format!("{rel_str}::{name}")],
                    });
                }
            }
        } else if rel_str.ends_with("_test.go") {
            for (idx, line) in text.lines().enumerate() {
                let t = line.trim();
                if let Some(rest) = t.strip_prefix("func Test") {
                    let suffix: String = rest
                        .chars()
                        .take_while(|c| c.is_ascii_alphanumeric() || *c == '_')
                        .collect();
                    let name = format!("Test{suffix}");
                    cases.push(TestCaseSpec {
                        id: format!("go:{rel_str}:{name}"),
                        name: name.clone(),
                        file_path: rel_str.clone(),
                        line: idx + 1,
                        framework: "Go".into(),
                        program: "go".into(),
                        args: vec!["test".into(), "-run".into(), format!("^{name}$"), "./...".into()],
                    });
                }
            }
        }
    }

    cases
}

/// Descobre tarefas executáveis do projeto sem rodar código do repositório.
pub fn discover_tasks(root: &Path) -> Vec<DiscoveredTask> {
    let mut tasks = Vec::new();

    if root.join("Cargo.toml").is_file() {
        tasks.push(DiscoveredTask {
            id: "cargo:test".into(),
            label: "cargo test".into(),
            source: "Cargo".into(),
            program: "cargo".into(),
            args: vec!["test".into()],
        });
        tasks.push(DiscoveredTask {
            id: "cargo:check".into(),
            label: "cargo check".into(),
            source: "Cargo".into(),
            program: "cargo".into(),
            args: vec!["check".into()],
        });
        tasks.push(DiscoveredTask {
            id: "cargo:build".into(),
            label: "cargo build".into(),
            source: "Cargo".into(),
            program: "cargo".into(),
            args: vec!["build".into()],
        });
    }

    if let Ok(raw_pkg) = fs::read_to_string(root.join("package.json"))
        && let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw_pkg)
        && let Some(scripts) = val.get("scripts").and_then(|s| s.as_object())
    {
        let runner = if root.join("pnpm-lock.yaml").is_file() || root.join("pnpm-workspace.yaml").is_file() {
            "pnpm"
        } else if root.join("yarn.lock").is_file() {
            "yarn"
        } else {
            "npm"
        };

        for name in scripts.keys() {
            let args = if runner == "npm" {
                vec!["run".into(), name.clone()]
            } else {
                vec![name.clone()]
            };
            tasks.push(DiscoveredTask {
                id: format!("js:{name}"),
                label: format!("{runner} {name}"),
                source: "package.json".into(),
                program: runner.into(),
                args,
            });
        }
    }

    if root.join("pom.xml").is_file() {
        let mvn = if root.join("mvnw").is_file() { "./mvnw" } else { "mvn" };
        tasks.push(DiscoveredTask {
            id: "maven:test".into(),
            label: format!("{mvn} test"),
            source: "Maven".into(),
            program: mvn.into(),
            args: vec!["test".into()],
        });
    }

    if root.join("build.gradle").is_file() || root.join("build.gradle.kts").is_file() {
        let gradle = if root.join("gradlew").is_file() { "./gradlew" } else { "gradle" };
        tasks.push(DiscoveredTask {
            id: "gradle:test".into(),
            label: format!("{gradle} test"),
            source: "Gradle".into(),
            program: gradle.into(),
            args: vec!["test".into()],
        });
    }

    if root.join("go.mod").is_file() {
        tasks.push(DiscoveredTask {
            id: "go:test".into(),
            label: "go test ./...".into(),
            source: "Go".into(),
            program: "go".into(),
            args: vec!["test".into(), "./...".into()],
        });
    }

    if root.join("pyproject.toml").is_file() || root.join("requirements.txt").is_file() {
        tasks.push(DiscoveredTask {
            id: "python:pytest".into(),
            label: "pytest".into(),
            source: "Python".into(),
            program: "pytest".into(),
            args: Vec::new(),
        });
    }

    if let Ok(makefile) = fs::read_to_string(root.join("Makefile")) {
        for line in makefile.lines() {
            let trimmed = line.trim_end();
            if trimmed.starts_with('.') || trimmed.starts_with('\t') || trimmed.starts_with('#') {
                continue;
            }
            if let Some((target, _)) = trimmed.split_once(':') {
                let target = target.trim();
                if !target.is_empty()
                    && target
                        .chars()
                        .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
                {
                    tasks.push(DiscoveredTask {
                        id: format!("make:{target}"),
                        label: format!("make {target}"),
                        source: "Makefile".into(),
                        program: "make".into(),
                        args: vec![target.to_string()],
                    });
                }
            }
        }
    }

    tasks
}

/// Executa um programa com lista explícita de argumentos dentro do workspace (com timeout).
pub async fn run_program(
    root: &Path,
    program: &str,
    args: &[String],
    timeout_secs: u64,
) -> Result<CommandOutput, CoreError> {
    let program_clean = program.trim();
    if program_clean.is_empty() {
        return Err(CoreError::InvalidPath("comando vazio".to_string()));
    }

    let started = Instant::now();
    let mut cmd = Command::new(program_clean);
    cmd.args(args).current_dir(root);

    let dur = Duration::from_secs(timeout_secs.clamp(1, 300));
    match tokio::time::timeout(dur, cmd.output()).await {
        Ok(Ok(out)) => Ok(CommandOutput {
            program: program_clean.to_string(),
            args: args.to_vec(),
            exit_code: out.status.code().unwrap_or(-1),
            stdout: String::from_utf8_lossy(&out.stdout).into_owned(),
            stderr: String::from_utf8_lossy(&out.stderr).into_owned(),
            duration_ms: started.elapsed().as_millis() as u64,
            timed_out: false,
        }),
        Ok(Err(err)) => Err(CoreError::Io(err)),
        Err(_) => Ok(CommandOutput {
            program: program_clean.to_string(),
            args: args.to_vec(),
            exit_code: -1,
            stdout: String::new(),
            stderr: format!("tempo limite excedido ({timeout_secs}s)"),
            duration_ms: started.elapsed().as_millis() as u64,
            timed_out: true,
        }),
    }
}

/// Executa uma linha de comando no shell do sistema dentro do workspace.
pub async fn run_shell_line(
    root: &Path,
    command_line: &str,
    timeout_secs: u64,
) -> Result<CommandOutput, CoreError> {
    let trimmed = command_line.trim();
    if trimmed.is_empty() {
        return Err(CoreError::InvalidPath("linha de comando vazia".to_string()));
    }

    #[cfg(target_os = "windows")]
    let (shell, flag) = ("cmd", "/C");
    #[cfg(not(target_os = "windows"))]
    let (shell, flag) = ("sh", "-lc");

    let args = vec![flag.to_string(), trimmed.to_string()];
    run_program(root, shell, &args, timeout_secs).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn make_temp_dir(name: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("time")
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("grandoj_term_{name}_{nanos}"));
        fs::create_dir_all(&dir).expect("create temp dir");
        dir
    }

    #[test]
    fn discovers_cargo_npm_and_makefile_tasks() {
        let dir = make_temp_dir("discover");
        fs::write(dir.join("Cargo.toml"), "[package]\nname = \"demo\"\n").expect("cargo");
        fs::write(
            dir.join("package.json"),
            r#"{"scripts":{"dev":"vite","test":"vitest"}}"#,
        )
        .expect("pkg");
        fs::write(dir.join("Makefile"), "build:\n\techo building\n").expect("make");

        let tasks = discover_tasks(&dir);
        assert!(tasks.iter().any(|t| t.id == "cargo:test"));
        assert!(tasks.iter().any(|t| t.id == "js:dev"));
        assert!(tasks.iter().any(|t| t.id == "make:build"));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn discovers_rust_ts_and_python_test_cases() {
        let dir = make_temp_dir("test_cases");
        fs::write(
            dir.join("lib.rs"),
            "#[test]\nfn verifies_core_logic() {}\n",
        )
        .expect("rs");
        fs::write(
            dir.join("app.test.ts"),
            "it('renders editor', () => {});\n",
        )
        .expect("ts");
        fs::write(dir.join("test_app.py"), "def test_smoke():\n    pass\n").expect("py");

        let cases = discover_test_cases(&dir, 50);
        assert!(cases.iter().any(|c| c.name == "verifies_core_logic"));
        assert!(cases.iter().any(|c| c.name == "renders editor"));
        assert!(cases.iter().any(|c| c.name == "test_smoke"));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn spawns_real_pty_and_receives_output() {
        let dir = make_temp_dir("pty");
        let mgr = PtyManager::default();
        let captured = Arc::new(Mutex::new(String::new()));
        let captured_clone = Arc::clone(&captured);

        mgr.spawn("s1".into(), &dir, 80, 24, move |chunk| {
            if let Ok(mut g) = captured_clone.lock() {
                g.push_str(&chunk);
            }
        })
        .expect("spawn pty");

        mgr.write("s1", "echo pty_grandoj_ok\n").expect("write pty");
        thread::sleep(Duration::from_millis(300));
        mgr.resize("s1", 100, 30).expect("resize");
        mgr.close("s1").expect("close");

        let text = captured.lock().expect("lock").clone();
        assert!(text.contains("pty_grandoj_ok"), "unexpected PTY output: {text}");

        let _ = fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn executes_shell_line_inside_workspace() {
        let dir = make_temp_dir("exec");
        let out = run_shell_line(&dir, "echo grandoj_ok", 10)
            .await
            .expect("run shell");
        assert_eq!(out.exit_code, 0);
        assert!(out.stdout.contains("grandoj_ok"));

        let _ = fs::remove_dir_all(&dir);
    }
}
