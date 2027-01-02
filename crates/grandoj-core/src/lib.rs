use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use std::fs;
use std::path::{Path, PathBuf};

/// Perfil de atalhos ativo na IDE.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum KeymapProfile {
    #[default]
    Intellij,
    Vim,
    Hybrid,
}

/// Tema visual da IDE.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum IdeTheme {
    #[default]
    GrandojDark,
    GrandojLight,
    GrandojHc,
    SolarizedDark,
    SolarizedLight,
}

/// Configurações globais do GrandoJ-IDEA.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct IdeSettings {
    pub keymap: KeymapProfile,
    pub theme: IdeTheme,
    pub font_size: u16,
    pub tab_size: u8,
    pub insert_spaces: bool,
    pub show_line_numbers: bool,
    pub show_inlay_hints: bool,
    pub word_wrap: bool,
    pub auto_save: bool,
    pub lite_mode: bool,
    pub mask_env_values: bool,
}

impl Default for IdeSettings {
    fn default() -> Self {
        Self {
            keymap: KeymapProfile::Intellij,
            theme: IdeTheme::GrandojDark,
            font_size: 13,
            tab_size: 4,
            insert_spaces: true,
            show_line_numbers: true,
            show_inlay_hints: true,
            word_wrap: false,
            auto_save: false,
            lite_mode: false,
            mask_env_values: true,
        }
    }
}

/// Informações sobre o workspace atualmente aberto.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WorkspaceInfo {
    pub name: String,
    pub root_path: PathBuf,
    pub trust_approved: bool,
}

impl WorkspaceInfo {
    pub fn new(root_path: impl Into<PathBuf>) -> Self {
        let root_path = root_path.into();
        let name = root_path
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .filter(|n| !n.is_empty())
            .unwrap_or_else(|| "workspace".to_string());

        Self {
            name,
            root_path,
            trust_approved: false,
        }
    }

    pub fn with_trust(mut self, trusted: bool) -> Self {
        self.trust_approved = trusted;
        self
    }
}

/// Armazena workspaces confiáveis usando caminhos canônicos para evitar bypass por symlink.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct WorkspaceTrustStore {
    pub trusted_roots: BTreeSet<String>,
}

impl WorkspaceTrustStore {
    pub fn canonical_key(path: &Path) -> Result<String, CoreError> {
        let canonical = fs::canonicalize(path)?;
        Ok(canonical.to_string_lossy().into_owned())
    }

    pub fn is_trusted(&self, path: &Path) -> bool {
        Self::canonical_key(path)
            .map(|key| self.trusted_roots.contains(&key))
            .unwrap_or(false)
    }

    pub fn set_trusted(&mut self, path: &Path, trusted: bool) -> Result<bool, CoreError> {
        let key = Self::canonical_key(path)?;
        if trusted {
            self.trusted_roots.insert(key);
        } else {
            self.trusted_roots.remove(&key);
        }
        Ok(trusted)
    }
}

/// Armazena workspaces recentes em ordem MRU (mais recente primeiro), sem duplicatas.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct RecentWorkspacesStore {
    pub paths: Vec<String>,
}

impl RecentWorkspacesStore {
    pub fn push(&mut self, path: &Path, max_items: usize) {
        let key = fs::canonicalize(path)
            .unwrap_or_else(|_| path.to_path_buf())
            .to_string_lossy()
            .into_owned();
        if key.trim().is_empty() {
            return;
        }
        self.paths.retain(|item| item != &key);
        self.paths.insert(0, key);
        if max_items > 0 && self.paths.len() > max_items {
            self.paths.truncate(max_items);
        }
    }
}

/// Escreve um valor JSON de forma atômica (arquivo temporário + rename).
pub fn save_json_atomic<T: Serialize>(path: &Path, value: &T) -> Result<(), CoreError> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let tmp = path.with_extension("tmp");
    let json = serde_json::to_string_pretty(value)?;
    fs::write(&tmp, json)?;
    fs::rename(tmp, path)?;
    Ok(())
}

/// Carrega JSON de configuração ou retorna o padrão caso não exista.
pub fn load_json_or_default<T: for<'de> Deserialize<'de> + Default>(path: &Path) -> T {
    fs::read_to_string(path)
        .ok()
        .and_then(|raw| serde_json::from_str::<T>(&raw).ok())
        .unwrap_or_default()
}

/// Retorna a memória RSS aproximada do processo atual em MB (para o indicador da barra de status).
pub fn read_process_rss_mb() -> Option<f64> {
    #[cfg(target_os = "linux")]
    {
        let statm = fs::read_to_string("/proc/self/statm").ok()?;
        let rss_pages: u64 = statm.split_whitespace().nth(1)?.parse().ok()?;
        let bytes = rss_pages.saturating_mul(4096);
        Some((bytes as f64) / (1024.0 * 1024.0))
    }
    #[cfg(all(unix, not(target_os = "linux")))]
    {
        let pid = std::process::id().to_string();
        let out = std::process::Command::new("ps")
            .args(["-o", "rss=", "-p", &pid])
            .output()
            .ok()?;
        if !out.status.success() {
            return None;
        }
        let kb: u64 = String::from_utf8_lossy(&out.stdout).trim().parse().ok()?;
        Some((kb as f64) / 1024.0)
    }
    #[cfg(not(unix))]
    {
        None
    }
}

/// Erros de domínio compartilhados do núcleo da IDE.
#[derive(Debug, thiserror::Error)]
pub enum CoreError {
    #[error("caminho inválido ou fora do workspace: {0}")]
    InvalidPath(String),
    #[error("workspace não confiável: aprove a execução antes de rodar comandos ou tarefas")]
    UntrustedWorkspace,
    #[error("falha de E/S: {0}")]
    Io(#[from] std::io::Error),
    #[error("falha ao serializar configuração: {0}")]
    Serialization(#[from] serde_json::Error),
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
        let dir = std::env::temp_dir().join(format!("grandoj_core_{name}_{nanos}"));
        fs::create_dir_all(&dir).expect("create temp dir");
        dir
    }

    #[test]
    fn default_settings_use_intellij_keymap_and_dark_theme() {
        let settings = IdeSettings::default();
        assert_eq!(settings.keymap, KeymapProfile::Intellij);
        assert_eq!(settings.theme, IdeTheme::GrandojDark);
        assert_eq!(settings.tab_size, 4);
        assert!(settings.insert_spaces);
        assert!(!settings.lite_mode);
        assert!(settings.mask_env_values);
    }

    #[test]
    fn workspace_info_extracts_directory_name_and_starts_untrusted() {
        let info = WorkspaceInfo::new("/home/user/projects/GrandoJ-IDEA");
        assert_eq!(info.name, "GrandoJ-IDEA");
        assert!(!info.trust_approved);
    }

    #[test]
    fn settings_roundtrip_and_atomic_persistence() {
        let dir = make_temp_dir("settings");
        let path = dir.join("settings.json");

        let original = IdeSettings {
            lite_mode: true,
            font_size: 15,
            ..Default::default()
        };

        save_json_atomic(&path, &original).expect("save atomic");
        let loaded: IdeSettings = load_json_or_default(&path);
        assert_eq!(original, loaded);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn trust_store_tracks_canonical_paths() {
        let dir = make_temp_dir("trust");
        let mut store = WorkspaceTrustStore::default();
        assert!(!store.is_trusted(&dir));

        store.set_trusted(&dir, true).expect("trust");
        assert!(store.is_trusted(&dir));

        store.set_trusted(&dir, false).expect("revoke");
        assert!(!store.is_trusted(&dir));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn recent_workspaces_deduplicates_and_caps_list() {
        let mut store = RecentWorkspacesStore::default();
        store.push(Path::new("/tmp/alpha"), 3);
        store.push(Path::new("/tmp/beta"), 3);
        store.push(Path::new("/tmp/gamma"), 3);
        store.push(Path::new("/tmp/alpha"), 3);
        store.push(Path::new("/tmp/delta"), 3);

        assert_eq!(store.paths.len(), 3);
        assert_eq!(store.paths[0], "/tmp/delta");
        assert_eq!(store.paths[1], "/tmp/alpha");
        assert_eq!(store.paths[2], "/tmp/gamma");
    }

    #[test]
    fn reads_process_rss_when_available() {
        #[cfg(target_os = "linux")]
        {
            let mb = read_process_rss_mb().expect("linux /proc/self/statm");
            assert!(mb > 0.1);
        }
    }

    #[test]
    fn serializes_all_five_openidea_themes() {
        for theme in [
            IdeTheme::GrandojDark,
            IdeTheme::GrandojLight,
            IdeTheme::GrandojHc,
            IdeTheme::SolarizedDark,
            IdeTheme::SolarizedLight,
        ] {
            let settings = IdeSettings {
                theme,
                ..Default::default()
            };
            let json = serde_json::to_string(&settings).expect("serialize");
            let parsed: IdeSettings = serde_json::from_str(&json).expect("deserialize");
            assert_eq!(parsed.theme, theme);
        }
    }
}
