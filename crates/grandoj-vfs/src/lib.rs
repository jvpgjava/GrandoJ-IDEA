use grandoj_core::CoreError;
use ignore::WalkBuilder;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Component, Path, PathBuf};

/// Limite padrão de tamanho de arquivo para abertura no editor (5 MiB) visando baixo uso de memória.
pub const MAX_READ_BYTES: usize = 5 * 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FileEntry {
    pub path: String,
    pub name: String,
    pub is_dir: bool,
    pub depth: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FileContent {
    pub path: String,
    pub content: String,
    pub size_bytes: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SearchMatch {
    pub path: String,
    pub line: usize,
    pub preview: String,
}

/// Resolve um caminho relativo garantindo que ele permaneça dentro da raiz do workspace.
pub fn resolve_workspace_path(root: &Path, relative: &str) -> Result<PathBuf, CoreError> {
    let rel_path = Path::new(relative);
    if rel_path.is_absolute() {
        return Err(CoreError::InvalidPath(relative.to_string()));
    }

    let mut clean = PathBuf::new();
    for component in rel_path.components() {
        match component {
            Component::Normal(part) => clean.push(part),
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err(CoreError::InvalidPath(relative.to_string()));
            }
        }
    }

    Ok(root.join(clean))
}

/// Lista a árvore de arquivos do workspace respeitando `.gitignore`.
pub fn list_tree(root: &Path, max_depth: Option<usize>) -> Result<Vec<FileEntry>, CoreError> {
    let mut builder = WalkBuilder::new(root);
    builder
        .hidden(false)
        .git_ignore(true)
        .git_global(true)
        .git_exclude(true)
        .filter_entry(|entry| entry.file_name() != ".git");

    if let Some(depth) = max_depth {
        builder.max_depth(Some(depth));
    }

    let mut entries = Vec::new();
    for result in builder.build() {
        let entry = match result {
            Ok(e) => e,
            Err(_) => continue,
        };
        if entry.depth() == 0 {
            continue;
        }
        let rel = match entry.path().strip_prefix(root) {
            Ok(p) => p,
            Err(_) => continue,
        };
        let is_dir = entry.file_type().map(|ft| ft.is_dir()).unwrap_or(false);
        let name = entry.file_name().to_string_lossy().into_owned();
        let path = rel.to_string_lossy().replace('\\', "/");

        entries.push(FileEntry {
            path,
            name,
            is_dir,
            depth: entry.depth(),
        });
    }

    entries.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(entries)
}

/// Lê um arquivo texto do workspace com proteção contra arquivos gigantes ou binários.
pub fn read_file(root: &Path, relative: &str) -> Result<FileContent, CoreError> {
    let full = resolve_workspace_path(root, relative)?;
    let bytes = fs::read(&full)?;
    if bytes.len() > MAX_READ_BYTES {
        return Err(CoreError::InvalidPath(format!(
            "arquivo excede limite de {} bytes: {}",
            MAX_READ_BYTES, relative
        )));
    }
    let content = String::from_utf8(bytes)
        .map_err(|_| CoreError::InvalidPath(format!("arquivo binário ou não-UTF8: {relative}")))?;
    let size_bytes = content.len();

    Ok(FileContent {
        path: relative.replace('\\', "/"),
        content,
        size_bytes,
    })
}

/// Escreve conteúdo UTF-8 em um arquivo dentro do workspace.
pub fn write_file(root: &Path, relative: &str, content: &str) -> Result<(), CoreError> {
    let full = resolve_workspace_path(root, relative)?;
    if let Some(parent) = full.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::write(full, content)?;
    Ok(())
}

/// Busca rápida por texto em arquivos do workspace respeitando `.gitignore`.
pub fn search_in_workspace(
    root: &Path,
    query: &str,
    limit: usize,
) -> Result<Vec<SearchMatch>, CoreError> {
    let needle = query.trim();
    if needle.is_empty() || limit == 0 {
        return Ok(Vec::new());
    }
    let needle_lower = needle.to_lowercase();

    let mut matches = Vec::new();
    let walker = WalkBuilder::new(root)
        .hidden(false)
        .git_ignore(true)
        .filter_entry(|entry| entry.file_name() != ".git")
        .build();

    for result in walker {
        if matches.len() >= limit {
            break;
        }
        let entry = match result {
            Ok(e) => e,
            Err(_) => continue,
        };
        if !entry.file_type().map(|ft| ft.is_file()).unwrap_or(false) {
            continue;
        }
        let meta = match entry.metadata() {
            Ok(m) if m.len() <= MAX_READ_BYTES as u64 => m,
            _ => continue,
        };
        let _ = meta;

        let Ok(text) = fs::read_to_string(entry.path()) else {
            continue;
        };
        let rel = match entry.path().strip_prefix(root) {
            Ok(p) => p.to_string_lossy().replace('\\', "/"),
            Err(_) => continue,
        };

        for (idx, line) in text.lines().enumerate() {
            if line.to_lowercase().contains(&needle_lower) {
                matches.push(SearchMatch {
                    path: rel.clone(),
                    line: idx + 1,
                    preview: line.trim().chars().take(180).collect(),
                });
                if matches.len() >= limit {
                    break;
                }
            }
        }
    }

    Ok(matches)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn make_temp_dir(name: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("time")
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("grandoj_vfs_{name}_{nanos}"));
        fs::create_dir_all(&dir).expect("create temp dir");
        dir
    }

    #[test]
    fn rejects_path_traversal_and_absolute_paths() {
        let root = Path::new("/tmp/workspace");
        assert!(resolve_workspace_path(root, "../etc/passwd").is_err());
        assert!(resolve_workspace_path(root, "/etc/passwd").is_err());
        assert_eq!(
            resolve_workspace_path(root, "src/main.rs").unwrap(),
            PathBuf::from("/tmp/workspace/src/main.rs")
        );
    }

    #[test]
    fn write_read_list_and_search_workspace() {
        let dir = make_temp_dir("crud_search");
        write_file(&dir, "src/lib.rs", "pub fn hello_grandoj() -> &'static str { \"ok\" }\n")
            .expect("write file");
        write_file(&dir, "README.md", "# GrandoJ-IDEA\n").expect("write readme");

        let read = read_file(&dir, "src/lib.rs").expect("read file");
        assert!(read.content.contains("hello_grandoj"));

        let tree = list_tree(&dir, None).expect("list tree");
        assert!(tree.iter().any(|e| e.path == "src/lib.rs" && !e.is_dir));
        assert!(tree.iter().any(|e| e.path == "src" && e.is_dir));

        let hits = search_in_workspace(&dir, "hello_grandoj", 10).expect("search");
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].path, "src/lib.rs");
        assert_eq!(hits[0].line, 1);

        let _ = fs::remove_dir_all(&dir);
    }
}
