use grandoj_core::CoreError;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;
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
pub struct CommandOutput {
    pub program: String,
    pub args: Vec<String>,
    pub exit_code: i32,
    pub stdout: String,
    pub stderr: String,
    pub duration_ms: u64,
    pub timed_out: bool,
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
