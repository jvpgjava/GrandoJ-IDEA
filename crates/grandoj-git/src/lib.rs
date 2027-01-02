use grandoj_core::CoreError;
use grandoj_vfs::resolve_workspace_path;
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::process::Command;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GitChange {
    pub path: String,
    pub status_code: String,
    pub staged: bool,
    pub unstaged: bool,
    pub untracked: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GitBranch {
    pub name: String,
    pub is_current: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GitCommitEntry {
    pub hash: String,
    pub short_hash: String,
    pub author: String,
    pub date: String,
    pub subject: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GitStatusSummary {
    pub is_repo: bool,
    pub branch: String,
    pub ahead: u32,
    pub behind: u32,
    pub changes: Vec<GitChange>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GitLineMarker {
    pub line: u32,
    pub kind: String,
}

fn run_git(root: &Path, args: &[&str]) -> Result<String, CoreError> {
    let output = Command::new("git").args(args).current_dir(root).output()?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        let detail = if !stderr.is_empty() { stderr } else { stdout };
        return Err(CoreError::InvalidPath(format!("git falhou: {detail}")));
    }
    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

fn parse_branch_header(header: &str) -> (String, u32, u32) {
    let trimmed = header.trim_start_matches("## ").trim();
    if trimmed.starts_with("No commits yet on ") {
        let branch = trimmed.trim_start_matches("No commits yet on ").to_string();
        return (branch, 0, 0);
    }
    if trimmed.starts_with("HEAD (no branch)") {
        return ("HEAD (detached)".to_string(), 0, 0);
    }

    let (branch_part, tracking_part) = match trimmed.split_once("...") {
        Some((b, rest)) => (b.trim().to_string(), Some(rest)),
        None => match trimmed.split_once(" [") {
            Some((b, rest)) => (b.trim().to_string(), Some(rest)),
            None => (trimmed.to_string(), None),
        },
    };

    let mut ahead = 0u32;
    let mut behind = 0u32;
    if let Some(rest) = tracking_part
        && let Some(start) = rest.find('[')
        && let Some(end) = rest[start..].find(']')
    {
        let inside = &rest[start + 1..start + end];
        for item in inside.split(',') {
            let item = item.trim();
            if let Some(num) = item.strip_prefix("ahead ") {
                ahead = num.trim().parse().unwrap_or(0);
            } else if let Some(num) = item.strip_prefix("behind ") {
                behind = num.trim().parse().unwrap_or(0);
            }
        }
    }

    (branch_part, ahead, behind)
}

/// Retorna status do repositório Git do workspace.
pub fn get_status(root: &Path) -> Result<GitStatusSummary, CoreError> {
    let check = Command::new("git")
        .args(["rev-parse", "--is-inside-work-tree"])
        .current_dir(root)
        .output();

    match check {
        Ok(out) if out.status.success() => {}
        _ => {
            return Ok(GitStatusSummary {
                is_repo: false,
                branch: String::new(),
                ahead: 0,
                behind: 0,
                changes: Vec::new(),
            });
        }
    }

    let raw = run_git(root, &["status", "--porcelain=v1", "-b", "-uall"])?;
    let mut branch = "main".to_string();
    let mut ahead = 0u32;
    let mut behind = 0u32;
    let mut changes = Vec::new();

    for line in raw.lines() {
        if line.starts_with("## ") {
            let (b, a, bh) = parse_branch_header(line);
            branch = b;
            ahead = a;
            behind = bh;
            continue;
        }
        if line.len() < 4 {
            continue;
        }
        let code = &line[..2];
        let mut path_part = line[3..].trim();
        if let Some((_, new_path)) = path_part.split_once(" -> ") {
            path_part = new_path;
        }
        let path_clean = path_part.trim_matches('"').replace('\\', "/");

        let mut chars = code.chars();
        let x = chars.next().unwrap_or(' ');
        let y = chars.next().unwrap_or(' ');
        let untracked = code == "??";
        let staged = !untracked && x != ' ';
        let unstaged = untracked || y != ' ';

        changes.push(GitChange {
            path: path_clean,
            status_code: code.to_string(),
            staged,
            unstaged,
            untracked,
        });
    }

    Ok(GitStatusSummary {
        is_repo: true,
        branch,
        ahead,
        behind,
        changes,
    })
}

/// Retorna o diff de um arquivo específico (staged ou working tree).
pub fn get_diff(root: &Path, relative_path: &str, staged: bool) -> Result<String, CoreError> {
    let resolved = resolve_workspace_path(root, relative_path)?;
    let rel_norm = relative_path.replace('\\', "/");
    let args: Vec<&str> = if staged {
        vec!["diff", "--cached", "--", &rel_norm]
    } else {
        vec!["diff", "--", &rel_norm]
    };
    let diff = run_git(root, &args)?;
    if !diff.trim().is_empty() {
        return Ok(diff);
    }

    // Se for arquivo untracked e não staged, exibe preview estilo diff
    if !staged && resolved.is_file() {
        let status = get_status(root)?;
        if status.changes.iter().any(|c| c.path == rel_norm && c.untracked) {
            let content = std::fs::read_to_string(&resolved).unwrap_or_default();
            let mut preview = format!("--- /dev/null\n+++ b/{rel_norm}\n@@ -0,0 +1,{} @@\n", content.lines().count());
            for line in content.lines().take(200) {
                preview.push('+');
                preview.push_str(line);
                preview.push('\n');
            }
            return Ok(preview);
        }
    }

    Ok(String::new())
}

fn parse_hunk_range(part: &str) -> Option<(u32, u32)> {
    let clean = part.trim_start_matches(['-', '+']);
    if let Some((start_str, count_str)) = clean.split_once(',') {
        let start = start_str.parse::<u32>().ok()?;
        let count = count_str.parse::<u32>().ok()?;
        Some((start, count))
    } else {
        let start = clean.parse::<u32>().ok()?;
        Some((start, 1))
    }
}

/// Extrai marcadores por linha (`added`, `modified`, `deleted`) a partir de saída `git diff -U0`.
pub fn parse_unified_diff_line_markers(diff: &str) -> Vec<GitLineMarker> {
    let mut markers = Vec::new();
    for line in diff.lines() {
        if !line.starts_with("@@ ") {
            continue;
        }
        let Some(rest) = line.strip_prefix("@@ ") else {
            continue;
        };
        let Some((header, _)) = rest.split_once(" @@") else {
            continue;
        };
        let mut parts = header.split_whitespace();
        let Some(old_part) = parts.next() else {
            continue;
        };
        let Some(new_part) = parts.next() else {
            continue;
        };
        let Some((_, old_count)) = parse_hunk_range(old_part) else {
            continue;
        };
        let Some((new_start, new_count)) = parse_hunk_range(new_part) else {
            continue;
        };

        if old_count == 0 && new_count > 0 {
            for offset in 0..new_count {
                markers.push(GitLineMarker {
                    line: new_start + offset,
                    kind: "added".to_string(),
                });
            }
        } else if old_count > 0 && new_count == 0 {
            markers.push(GitLineMarker {
                line: new_start.max(1),
                kind: "deleted".to_string(),
            });
        } else if old_count > 0 && new_count > 0 {
            for offset in 0..new_count {
                markers.push(GitLineMarker {
                    line: new_start + offset,
                    kind: "modified".to_string(),
                });
            }
        }
    }
    markers
}

/// Retorna marcadores de alteração Git por linha para a calha do editor (estilo OpenIDEA VCS lane).
pub fn get_file_line_markers(root: &Path, relative_path: &str) -> Result<Vec<GitLineMarker>, CoreError> {
    let resolved = resolve_workspace_path(root, relative_path)?;
    let status = get_status(root)?;
    if !status.is_repo {
        return Ok(Vec::new());
    }
    let rel_norm = relative_path.replace('\\', "/");
    if status.changes.iter().any(|c| c.path == rel_norm && c.untracked) && resolved.is_file() {
        let count = std::fs::read_to_string(&resolved)
            .map(|c| c.lines().count().min(2000))
            .unwrap_or(0);
        return Ok((1..=count as u32)
            .map(|line| GitLineMarker {
                line,
                kind: "added".to_string(),
            })
            .collect());
    }

    let has_head = Command::new("git")
        .args(["rev-parse", "--verify", "HEAD"])
        .current_dir(root)
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false);

    let diff = if has_head {
        run_git(root, &["diff", "-U0", "HEAD", "--", &rel_norm])?
    } else {
        run_git(root, &["diff", "-U0", "--", &rel_norm])?
    };
    Ok(parse_unified_diff_line_markers(&diff))
}

/// Adiciona um arquivo à staging area.
pub fn stage_file(root: &Path, relative_path: &str) -> Result<(), CoreError> {
    let _ = resolve_workspace_path(root, relative_path)?;
    let rel_norm = relative_path.replace('\\', "/");
    run_git(root, &["add", "--", &rel_norm])?;
    Ok(())
}

/// Remove um arquivo da staging area mantendo as alterações no working tree.
pub fn unstage_file(root: &Path, relative_path: &str) -> Result<(), CoreError> {
    let _ = resolve_workspace_path(root, relative_path)?;
    let rel_norm = relative_path.replace('\\', "/");
    let has_head = Command::new("git")
        .args(["rev-parse", "--verify", "HEAD"])
        .current_dir(root)
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false);

    if has_head {
        run_git(root, &["restore", "--staged", "--", &rel_norm])?;
    } else {
        run_git(root, &["rm", "--cached", "--", &rel_norm])?;
    }
    Ok(())
}

/// Realiza commit dos arquivos em stage.
pub fn commit(root: &Path, message: &str) -> Result<String, CoreError> {
    let msg = message.trim();
    if msg.is_empty() {
        return Err(CoreError::InvalidPath(
            "mensagem de commit não pode ficar vazia".to_string(),
        ));
    }
    run_git(root, &["commit", "-m", msg])
}

/// Lista branches locais do repositório.
pub fn list_branches(root: &Path) -> Result<Vec<GitBranch>, CoreError> {
    let raw = run_git(root, &["branch", "--format=%(HEAD)|%(refname:short)"])?;
    let branches = raw
        .lines()
        .filter_map(|line| {
            let (head, name) = line.split_once('|')?;
            let name = name.trim();
            if name.is_empty() {
                return None;
            }
            Some(GitBranch {
                name: name.to_string(),
                is_current: head.trim() == "*",
            })
        })
        .collect();
    Ok(branches)
}

/// Troca para uma branch existente (ou cria nova se `create` for true).
pub fn checkout_branch(root: &Path, branch: &str, create: bool) -> Result<(), CoreError> {
    let name = branch.trim();
    if name.is_empty() || name.starts_with('-') || name.contains("..") {
        return Err(CoreError::InvalidPath(format!("nome de branch inválido: {branch}")));
    }
    if create {
        run_git(root, &["checkout", "-b", name])?;
    } else {
        run_git(root, &["checkout", name])?;
    }
    Ok(())
}

/// Retorna histórico recente de commits.
pub fn recent_commits(root: &Path, limit: usize) -> Result<Vec<GitCommitEntry>, CoreError> {
    let has_head = Command::new("git")
        .args(["rev-parse", "--verify", "HEAD"])
        .current_dir(root)
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false);
    if !has_head {
        return Ok(Vec::new());
    }

    let max_count = limit.clamp(1, 200).to_string();
    let raw = run_git(
        root,
        &[
            "log",
            "-n",
            &max_count,
            "--date=short",
            "--pretty=format:%H\t%h\t%an\t%ad\t%s",
        ],
    )?;

    let entries = raw
        .lines()
        .filter_map(|line| {
            let mut parts = line.splitn(5, '\t');
            Some(GitCommitEntry {
                hash: parts.next()?.to_string(),
                short_hash: parts.next()?.to_string(),
                author: parts.next()?.to_string(),
                date: parts.next()?.to_string(),
                subject: parts.next()?.to_string(),
            })
        })
        .collect();

    Ok(entries)
}

/// Descarta alterações no working tree (ou remove arquivo untracked dentro do workspace).
pub fn discard_file(root: &Path, relative_path: &str) -> Result<(), CoreError> {
    let full = resolve_workspace_path(root, relative_path)?;
    let rel_norm = relative_path.replace('\\', "/");
    let status = get_status(root)?;
    if status.changes.iter().any(|c| c.path == rel_norm && c.untracked) {
        if full.is_file() {
            std::fs::remove_file(full)?;
        }
        return Ok(());
    }
    run_git(root, &["checkout", "--", &rel_norm])?;
    Ok(())
}

/// Salva alterações atuais no stash.
pub fn stash_save(root: &Path, message: Option<&str>) -> Result<String, CoreError> {
    match message.map(str::trim).filter(|m| !m.is_empty()) {
        Some(msg) => run_git(root, &["stash", "push", "-u", "-m", msg]),
        None => run_git(root, &["stash", "push", "-u"]),
    }
}

/// Reaplica e remove o último stash.
pub fn stash_pop(root: &Path) -> Result<String, CoreError> {
    run_git(root, &["stash", "pop"])
}

/// Executa git fetch explícito.
pub fn fetch_remote(root: &Path) -> Result<String, CoreError> {
    run_git(root, &["fetch", "--prune"])
}

/// Executa git pull explícito.
pub fn pull_remote(root: &Path) -> Result<String, CoreError> {
    run_git(root, &["pull"])
}

/// Executa git push explícito para a branch atual.
pub fn push_remote(root: &Path) -> Result<String, CoreError> {
    run_git(root, &["push"])
}

/// Retorna estatísticas e patch de um commit específico (`git show --stat --patch`).
pub fn show_commit(root: &Path, hash: &str) -> Result<String, CoreError> {
    let clean = hash.trim();
    if clean.is_empty()
        || clean.len() > 64
        || !clean.chars().all(|c| c.is_ascii_hexdigit())
    {
        return Err(CoreError::InvalidPath("hash de commit inválido".into()));
    }
    let output = run_git(root, &["show", "--stat", "--patch", clean])?;
    if output.len() > 32_768 {
        let truncated: String = output.chars().take(32_768).collect();
        Ok(format!("{truncated}\n... [diff truncado em 32KB]"))
    } else {
        Ok(output)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn make_temp_repo(name: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("time")
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("grandoj_git_{name}_{nanos}"));
        fs::create_dir_all(&dir).expect("create temp dir");
        run_git(&dir, &["init", "-b", "main"]).expect("git init");
        run_git(&dir, &["config", "user.name", "Test User"]).expect("git name");
        run_git(&dir, &["config", "user.email", "test@example.com"]).expect("git email");
        dir
    }

    #[test]
    fn non_repo_reports_is_repo_false() {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("time")
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("grandoj_non_git_{nanos}"));
        fs::create_dir_all(&dir).expect("create dir");

        let status = get_status(&dir).expect("status");
        assert!(!status.is_repo);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn stage_diff_commit_log_and_branches_work_end_to_end() {
        let dir = make_temp_repo("e2e");
        fs::write(dir.join("hello.txt"), "linha 1\n").expect("write");

        let s1 = get_status(&dir).expect("status 1");
        assert!(s1.is_repo);
        assert_eq!(s1.branch, "main");
        assert_eq!(s1.changes.len(), 1);
        assert!(s1.changes[0].untracked);

        let untracked_diff = get_diff(&dir, "hello.txt", false).expect("untracked diff");
        assert!(untracked_diff.contains("+linha 1"));

        stage_file(&dir, "hello.txt").expect("stage");
        let s2 = get_status(&dir).expect("status 2");
        assert!(s2.changes[0].staged);

        unstage_file(&dir, "hello.txt").expect("unstage");
        let s3 = get_status(&dir).expect("status 3");
        assert!(!s3.changes[0].staged);

        stage_file(&dir, "hello.txt").expect("stage again");
        commit(&dir, "feat: add hello").expect("commit");

        let log = recent_commits(&dir, 10).expect("log");
        assert_eq!(log.len(), 1);
        assert_eq!(log[0].subject, "feat: add hello");

        let commit_detail = show_commit(&dir, &log[0].short_hash).expect("show commit");
        assert!(commit_detail.contains("feat: add hello"));
        assert!(commit_detail.contains("+linha 1"));
        assert!(show_commit(&dir, "--malicious-flag").is_err());

        checkout_branch(&dir, "feature/test", true).expect("checkout -b");
        let branches = list_branches(&dir).expect("branches");
        assert!(branches.iter().any(|b| b.name == "feature/test" && b.is_current));

        fs::write(dir.join("hello.txt"), "linha 1\nlinha 2\n").expect("modify");
        let worktree_diff = get_diff(&dir, "hello.txt", false).expect("worktree diff");
        assert!(worktree_diff.contains("+linha 2"));

        // Testa stash e discard
        stash_save(&dir, Some("wip")).expect("stash save");
        assert_eq!(get_status(&dir).expect("clean").changes.len(), 0);
        stash_pop(&dir).expect("stash pop");
        assert_eq!(get_status(&dir).expect("dirty").changes.len(), 1);

        discard_file(&dir, "hello.txt").expect("discard");
        assert_eq!(get_status(&dir).expect("after discard").changes.len(), 0);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn parses_diff_hunks_and_extracts_vcs_gutter_markers() {
        let parsed = parse_unified_diff_line_markers(
            "@@ -1,0 +2,2 @@\n+a\n+b\n@@ -5 +7 @@\n-old\n+new\n@@ -9,2 +10,0 @@\n-gone\n",
        );
        assert_eq!(
            parsed,
            vec![
                GitLineMarker { line: 2, kind: "added".to_string() },
                GitLineMarker { line: 3, kind: "added".to_string() },
                GitLineMarker { line: 7, kind: "modified".to_string() },
                GitLineMarker { line: 10, kind: "deleted".to_string() },
            ]
        );

        let dir = make_temp_repo("markers");
        fs::write(dir.join("main.rs"), "fn a() {}\nfn b() {}\nfn c() {}\n").expect("write");
        stage_file(&dir, "main.rs").expect("stage");
        commit(&dir, "init").expect("commit");

        fs::write(
            dir.join("main.rs"),
            "fn a() {}\nfn b_updated() {}\nfn c() {}\nfn d_added() {}\n",
        )
        .expect("modify");

        let markers = get_file_line_markers(&dir, "main.rs").expect("markers");
        assert!(markers.contains(&GitLineMarker { line: 2, kind: "modified".to_string() }));
        assert!(markers.contains(&GitLineMarker { line: 4, kind: "added".to_string() }));

        let _ = fs::remove_dir_all(&dir);
    }
}
