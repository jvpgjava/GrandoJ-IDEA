use grandoj_core::CoreError;
use ignore::WalkBuilder;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Component, Path, PathBuf};

/// Limite padrão de tamanho de arquivo para abertura no editor (5 MiB) visando baixo uso de memória.
pub const MAX_READ_BYTES: usize = 5 * 1024 * 1024;
/// Limite máximo de entradas na árvore do explorador para manter UI responsiva em repos gigantes.
pub const MAX_TREE_ENTRIES: usize = 2_500;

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

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UsageMatch {
    pub path: String,
    pub line: usize,
    pub col: usize,
    pub preview: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TodoItem {
    pub path: String,
    pub line: usize,
    pub tag: String,
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RenameSymbolResult {
    pub old_name: String,
    pub new_name: String,
    pub files_updated: Vec<String>,
    pub replacements: usize,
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

    if clean.as_os_str().is_empty() {
        return Err(CoreError::InvalidPath(relative.to_string()));
    }

    Ok(root.join(clean))
}

/// Verifica se o arquivo é do tipo `.env` sensível para evitar exposição de segredos em buscas.
pub fn is_sensitive_env_path(relative: &str) -> bool {
    let file_name = Path::new(relative)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("");
    file_name == ".env" || file_name.starts_with(".env.")
}

/// Mascara valores após `=` em arquivos `.env` para exibição segura.
pub fn mask_env_line(line: &str) -> String {
    let trimmed = line.trim_start();
    if trimmed.is_empty() || trimmed.starts_with('#') {
        return line.to_string();
    }
    if let Some((key, _)) = line.split_once('=') {
        return format!("{key}=••••••••");
    }
    line.to_string()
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
        if entries.len() >= MAX_TREE_ENTRIES {
            break;
        }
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

/// Busca rápida por nome/caminho de arquivo para pesquisa universal.
pub fn find_files(root: &Path, query: &str, limit: usize) -> Result<Vec<FileEntry>, CoreError> {
    let all = list_tree(root, None)?;
    let needle = query.trim().to_lowercase();
    let max_items = limit.clamp(1, 200);

    let matches = all
        .into_iter()
        .filter(|entry| !entry.is_dir)
        .filter(|entry| needle.is_empty() || entry.path.to_lowercase().contains(&needle))
        .take(max_items)
        .collect();

    Ok(matches)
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

/// Cria um novo arquivo vazio (ou com conteúdo inicial) falhando se já existir.
pub fn create_file(root: &Path, relative: &str, initial_content: &str) -> Result<(), CoreError> {
    let full = resolve_workspace_path(root, relative)?;
    if full.exists() {
        return Err(CoreError::InvalidPath(format!("arquivo já existe: {relative}")));
    }
    if let Some(parent) = full.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::write(full, initial_content)?;
    Ok(())
}

/// Cria um diretório dentro do workspace.
pub fn create_dir(root: &Path, relative: &str) -> Result<(), CoreError> {
    let full = resolve_workspace_path(root, relative)?;
    fs::create_dir_all(full)?;
    Ok(())
}

/// Renomeia ou move um arquivo/diretório dentro do workspace.
pub fn rename_path(root: &Path, from_relative: &str, to_relative: &str) -> Result<(), CoreError> {
    let from = resolve_workspace_path(root, from_relative)?;
    let to = resolve_workspace_path(root, to_relative)?;
    if !from.exists() {
        return Err(CoreError::InvalidPath(format!(
            "origem não encontrada: {from_relative}"
        )));
    }
    if to.exists() {
        return Err(CoreError::InvalidPath(format!(
            "destino já existe: {to_relative}"
        )));
    }
    if let Some(parent) = to.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::rename(from, to)?;
    Ok(())
}

/// Exclui um arquivo ou diretório dentro do workspace.
pub fn delete_path(root: &Path, relative: &str) -> Result<(), CoreError> {
    let full = resolve_workspace_path(root, relative)?;
    if !full.exists() {
        return Err(CoreError::InvalidPath(format!(
            "caminho não encontrado: {relative}"
        )));
    }
    if full.is_dir() {
        fs::remove_dir_all(full)?;
    } else {
        fs::remove_file(full)?;
    }
    Ok(())
}

/// Busca rápida por texto em arquivos do workspace respeitando `.gitignore` e mascarando `.env`.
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
        if entry.metadata().map(|m| m.len() > MAX_READ_BYTES as u64).unwrap_or(true) {
            continue;
        }

        let Ok(text) = fs::read_to_string(entry.path()) else {
            continue;
        };
        let rel = match entry.path().strip_prefix(root) {
            Ok(p) => p.to_string_lossy().replace('\\', "/"),
            Err(_) => continue,
        };
        let sensitive = is_sensitive_env_path(&rel);

        for (idx, line) in text.lines().enumerate() {
            if line.to_lowercase().contains(&needle_lower) {
                let raw_preview = if sensitive {
                    mask_env_line(line)
                } else {
                    line.trim().to_string()
                };
                matches.push(SearchMatch {
                    path: rel.clone(),
                    line: idx + 1,
                    preview: raw_preview.chars().take(180).collect(),
                });
                if matches.len() >= limit {
                    break;
                }
            }
        }
    }

    Ok(matches)
}

fn is_ident_char(ch: char) -> bool {
    ch.is_ascii_alphanumeric() || ch == '_'
}

fn find_whole_word_cols(line: &str, symbol: &str) -> Vec<usize> {
    let mut cols = Vec::new();
    if symbol.is_empty() {
        return cols;
    }
    for (byte_idx, _) in line.match_indices(symbol) {
        let prev_ok = line[..byte_idx]
            .chars()
            .next_back()
            .map(|c| !is_ident_char(c))
            .unwrap_or(true);
        let after_idx = byte_idx + symbol.len();
        let next_ok = line[after_idx..]
            .chars()
            .next()
            .map(|c| !is_ident_char(c))
            .unwrap_or(true);
        if prev_ok && next_ok {
            cols.push(line[..byte_idx].chars().count() + 1);
        }
    }
    cols
}

/// Localiza usos por palavra inteira de um símbolo em todo o workspace respeitando `.gitignore`.
pub fn find_symbol_usages(
    root: &Path,
    symbol: &str,
    limit: usize,
) -> Result<Vec<UsageMatch>, CoreError> {
    let sym = symbol.trim();
    if sym.is_empty() || limit == 0 {
        return Ok(Vec::new());
    }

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
        if entry.metadata().map(|m| m.len() > MAX_READ_BYTES as u64).unwrap_or(true) {
            continue;
        }
        let rel = match entry.path().strip_prefix(root) {
            Ok(p) => p.to_string_lossy().replace('\\', "/"),
            Err(_) => continue,
        };
        if is_sensitive_env_path(&rel) {
            continue;
        }
        let Ok(text) = fs::read_to_string(entry.path()) else {
            continue;
        };

        for (idx, line) in text.lines().enumerate() {
            for col in find_whole_word_cols(line, sym) {
                matches.push(UsageMatch {
                    path: rel.clone(),
                    line: idx + 1,
                    col,
                    preview: line.trim().chars().take(180).collect(),
                });
                if matches.len() >= limit {
                    return Ok(matches);
                }
            }
        }
    }

    Ok(matches)
}

/// Varre comentários e marcações `TODO`, `FIXME`, `HACK` e `BUG` no workspace.
pub fn scan_todos(root: &Path, limit: usize) -> Result<Vec<TodoItem>, CoreError> {
    if limit == 0 {
        return Ok(Vec::new());
    }
    const TAGS: [&str; 4] = ["TODO", "FIXME", "HACK", "BUG"];

    let mut items = Vec::new();
    let walker = WalkBuilder::new(root)
        .hidden(false)
        .git_ignore(true)
        .filter_entry(|entry| entry.file_name() != ".git")
        .build();

    for result in walker {
        if items.len() >= limit {
            break;
        }
        let entry = match result {
            Ok(e) => e,
            Err(_) => continue,
        };
        if !entry.file_type().map(|ft| ft.is_file()).unwrap_or(false) {
            continue;
        }
        if entry.metadata().map(|m| m.len() > MAX_READ_BYTES as u64).unwrap_or(true) {
            continue;
        }
        let rel = match entry.path().strip_prefix(root) {
            Ok(p) => p.to_string_lossy().replace('\\', "/"),
            Err(_) => continue,
        };
        if is_sensitive_env_path(&rel) {
            continue;
        }
        let Ok(text) = fs::read_to_string(entry.path()) else {
            continue;
        };

        for (idx, line) in text.lines().enumerate() {
            let trimmed = line.trim();
            let has_comment_marker = trimmed.contains("//")
                || trimmed.contains('#')
                || trimmed.contains("/*")
                || trimmed.starts_with('*')
                || trimmed.contains("--")
                || trimmed.contains("<!--");

            for tag in TAGS {
                if let Some(pos) = find_whole_word_cols(line, tag).into_iter().next() {
                    let byte_pos = line
                        .char_indices()
                        .nth(pos.saturating_sub(1))
                        .map(|(b, _)| b)
                        .unwrap_or(0);
                    let rest = &line[byte_pos + tag.len()..];
                    let explicit_marker = rest.starts_with(':') || rest.starts_with('(');
                    if !has_comment_marker && !explicit_marker {
                        continue;
                    }
                    let cleaned = rest
                        .trim_start_matches(':')
                        .trim()
                        .trim_end_matches("*/")
                        .trim_end_matches("-->")
                        .trim();
                    items.push(TodoItem {
                        path: rel.clone(),
                        line: idx + 1,
                        tag: tag.to_string(),
                        text: if cleaned.is_empty() {
                            trimmed.chars().take(160).collect()
                        } else {
                            cleaned.chars().take(160).collect()
                        },
                    });
                    break;
                }
            }

            if items.len() >= limit {
                return Ok(items);
            }
        }
    }

    Ok(items)
}

fn is_valid_ident(name: &str) -> bool {
    let mut chars = name.chars();
    let Some(first) = chars.next() else {
        return false;
    };
    if !(first.is_ascii_alphabetic() || first == '_') {
        return false;
    }
    chars.all(is_ident_char)
}

/// Renomeia um identificador por palavra inteira em todo o workspace respeitando `.gitignore` e ignorando `.env*`.
pub fn rename_symbol_in_workspace(
    root: &Path,
    old_name: &str,
    new_name: &str,
) -> Result<RenameSymbolResult, CoreError> {
    let old_sym = old_name.trim();
    let new_sym = new_name.trim();
    if !is_valid_ident(old_sym) || !is_valid_ident(new_sym) {
        return Err(CoreError::InvalidPath(
            "nome de símbolo inválido para rename".to_string(),
        ));
    }
    if old_sym == new_sym {
        return Ok(RenameSymbolResult {
            old_name: old_sym.to_string(),
            new_name: new_sym.to_string(),
            files_updated: Vec::new(),
            replacements: 0,
        });
    }

    let mut files_updated = Vec::new();
    let mut replacements = 0usize;
    let walker = WalkBuilder::new(root)
        .hidden(false)
        .git_ignore(true)
        .filter_entry(|entry| entry.file_name() != ".git")
        .build();

    for result in walker {
        let entry = match result {
            Ok(e) => e,
            Err(_) => continue,
        };
        if !entry.file_type().map(|ft| ft.is_file()).unwrap_or(false) {
            continue;
        }
        if entry.metadata().map(|m| m.len() > MAX_READ_BYTES as u64).unwrap_or(true) {
            continue;
        }
        let rel = match entry.path().strip_prefix(root) {
            Ok(p) => p.to_string_lossy().replace('\\', "/"),
            Err(_) => continue,
        };
        if is_sensitive_env_path(&rel) {
            continue;
        }
        let Ok(text) = fs::read_to_string(entry.path()) else {
            continue;
        };

        let mut file_count = 0usize;
        let mut out = String::with_capacity(text.len());
        let mut search_from = 0usize;
        while let Some(rel_idx) = text[search_from..].find(old_sym) {
            let start = search_from + rel_idx;
            let end = start + old_sym.len();
            let prev_ok = text[..start]
                .chars()
                .next_back()
                .map(|c| !is_ident_char(c))
                .unwrap_or(true);
            let next_ok = text[end..]
                .chars()
                .next()
                .map(|c| !is_ident_char(c))
                .unwrap_or(true);

            if prev_ok && next_ok {
                out.push_str(&text[search_from..start]);
                out.push_str(new_sym);
                file_count += 1;
            } else {
                out.push_str(&text[search_from..end]);
            }
            search_from = end;
        }
        if file_count > 0 {
            out.push_str(&text[search_from..]);
            fs::write(entry.path(), out)?;
            files_updated.push(rel);
            replacements += file_count;
        }
    }

    Ok(RenameSymbolResult {
        old_name: old_sym.to_string(),
        new_name: new_sym.to_string(),
        files_updated,
        replacements,
    })
}

/// Gera uma assinatura rápida de modificação do workspace (árvore + `.git/HEAD`/`index`)
/// para o auto-refresh leve da árvore e status Git sem dependências nativas extras.
pub fn compute_workspace_stamp(root: &Path) -> Result<String, CoreError> {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    let mut mix = |bytes: &[u8]| {
        for &b in bytes {
            hash ^= b as u64;
            hash = hash.wrapping_mul(0x0100_0000_01b3);
        }
    };

    let mut count: u64 = 0;
    let walker = WalkBuilder::new(root)
        .hidden(false)
        .git_ignore(true)
        .max_depth(Some(8))
        .filter_entry(|entry| entry.file_name() != ".git" && entry.file_name() != "target" && entry.file_name() != "node_modules")
        .build();

    for result in walker {
        let Ok(entry) = result else {
            continue;
        };
        count += 1;
        if count > MAX_TREE_ENTRIES as u64 {
            break;
        }
        if let Ok(rel) = entry.path().strip_prefix(root) {
            mix(rel.to_string_lossy().as_bytes());
        }
        if let Ok(meta) = entry.metadata() {
            mix(&meta.len().to_le_bytes());
            if let Ok(modified) = meta.modified()
                && let Ok(dur) = modified.duration_since(std::time::UNIX_EPOCH)
            {
                mix(&dur.as_nanos().to_le_bytes());
            }
        }
    }

    for git_file in [".git/HEAD", ".git/index"] {
        let p = root.join(git_file);
        if let Ok(meta) = fs::metadata(p)
            && let Ok(modified) = meta.modified()
            && let Ok(dur) = modified.duration_since(std::time::UNIX_EPOCH)
        {
            mix(git_file.as_bytes());
            mix(&dur.as_nanos().to_le_bytes());
        }
    }

    Ok(format!("{count:x}:{hash:016x}"))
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
        assert!(resolve_workspace_path(root, "").is_err());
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
        write_file(&dir, ".env", "API_SECRET=super_secret_123\n").expect("write env");

        let read = read_file(&dir, "src/lib.rs").expect("read file");
        assert!(read.content.contains("hello_grandoj"));

        let tree = list_tree(&dir, None).expect("list tree");
        assert!(tree.iter().any(|e| e.path == "src/lib.rs" && !e.is_dir));
        assert!(tree.iter().any(|e| e.path == "src" && e.is_dir));

        let files = find_files(&dir, "lib", 10).expect("find files");
        assert_eq!(files.len(), 1);
        assert_eq!(files[0].path, "src/lib.rs");

        let hits = search_in_workspace(&dir, "hello_grandoj", 10).expect("search");
        assert_eq!(hits.len(), 1);

        let env_hits = search_in_workspace(&dir, "API_SECRET", 10).expect("search env");
        assert_eq!(env_hits.len(), 1);
        assert!(!env_hits[0].preview.contains("super_secret_123"));
        assert!(env_hits[0].preview.contains("••••••••"));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn create_rename_and_delete_paths() {
        let dir = make_temp_dir("fs_ops");
        create_dir(&dir, "src/nested").expect("create dir");
        create_file(&dir, "src/nested/old.rs", "fn a() {}").expect("create file");
        assert!(create_file(&dir, "src/nested/old.rs", "dup").is_err());

        rename_path(&dir, "src/nested/old.rs", "src/nested/new.rs").expect("rename");
        assert!(!dir.join("src/nested/old.rs").exists());
        assert!(dir.join("src/nested/new.rs").exists());

        delete_path(&dir, "src/nested/new.rs").expect("delete file");
        assert!(!dir.join("src/nested/new.rs").exists());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn finds_whole_word_symbol_usages_and_skips_substrings() {
        let dir = make_temp_dir("usages");
        write_file(
            &dir,
            "src/inv.rs",
            "pub fn take() {}\nfn intake() {}\nfn main() { take(); }\n",
        )
        .expect("write");
        write_file(&dir, ".env", "take=secret\n").expect("env");

        let usages = find_symbol_usages(&dir, "take", 20).expect("find usages");
        assert_eq!(usages.len(), 2);
        assert_eq!(usages[0].line, 1);
        assert_eq!(usages[1].line, 3);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn scans_todo_and_fixme_comments_and_skips_env() {
        let dir = make_temp_dir("todos");
        write_file(
            &dir,
            "src/main.rs",
            "// TODO: conectar lsp\n/* FIXME: validar erro */\nlet x = 1;\n",
        )
        .expect("write");
        write_file(&dir, ".env", "# TODO: secret\n").expect("env");

        let todos = scan_todos(&dir, 20).expect("scan todos");
        assert_eq!(todos.len(), 2);
        assert_eq!(todos[0].tag, "TODO");
        assert_eq!(todos[0].text, "conectar lsp");
        assert_eq!(todos[1].tag, "FIXME");
        assert_eq!(todos[1].text, "validar erro");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn renames_symbol_across_workspace_without_touching_substrings_or_env() {
        let dir = make_temp_dir("rename_sym");
        write_file(
            &dir,
            "src/lib.rs",
            "pub fn take() {}\nfn intake() {}\nfn call() { take(); }\n",
        )
        .expect("write lib");
        write_file(&dir, "src/main.rs", "fn run() { take(); }\n").expect("write main");
        write_file(&dir, ".env", "TOKEN=take\n").expect("write env");

        let res = rename_symbol_in_workspace(&dir, "take", "acquire").expect("rename");
        assert_eq!(res.replacements, 3);
        assert_eq!(res.files_updated.len(), 2);
        let lib_after = fs::read_to_string(dir.join("src/lib.rs")).expect("read lib");
        assert!(lib_after.contains("pub fn acquire()"));
        assert!(lib_after.contains("fn intake()"));
        assert!(lib_after.contains("acquire();"));
        let env_after = fs::read_to_string(dir.join(".env")).expect("read env");
        assert_eq!(env_after, "TOKEN=take\n");
        assert!(rename_symbol_in_workspace(&dir, "take", "123bad").is_err());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn workspace_stamp_changes_when_files_are_created() {
        let dir = make_temp_dir("stamp");
        write_file(&dir, "a.rs", "fn a() {}\n").expect("write a");
        let s1 = compute_workspace_stamp(&dir).expect("stamp 1");
        write_file(&dir, "b.rs", "fn b() {}\n").expect("write b");
        let s2 = compute_workspace_stamp(&dir).expect("stamp 2");
        assert_ne!(s1, s2);

        let _ = fs::remove_dir_all(&dir);
    }
}
