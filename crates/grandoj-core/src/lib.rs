use serde::{Deserialize, Serialize};
use std::path::PathBuf;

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
}

/// Configurações globais do GrandoJ-IDEA.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct IdeSettings {
    pub keymap: KeymapProfile,
    pub theme: IdeTheme,
    pub font_size: u16,
    pub tab_size: u8,
    pub insert_spaces: bool,
    pub show_line_numbers: bool,
    pub word_wrap: bool,
    pub auto_save: bool,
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
            word_wrap: false,
            auto_save: false,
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
}

/// Erros de domínio compartilhados do núcleo da IDE.
#[derive(Debug, thiserror::Error)]
pub enum CoreError {
    #[error("caminho inválido ou fora do workspace: {0}")]
    InvalidPath(String),
    #[error("falha de E/S: {0}")]
    Io(#[from] std::io::Error),
    #[error("falha ao serializar configuração: {0}")]
    Serialization(#[from] serde_json::Error),
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_settings_use_intellij_keymap_and_dark_theme() {
        let settings = IdeSettings::default();
        assert_eq!(settings.keymap, KeymapProfile::Intellij);
        assert_eq!(settings.theme, IdeTheme::GrandojDark);
        assert_eq!(settings.tab_size, 4);
        assert!(settings.insert_spaces);
    }

    #[test]
    fn workspace_info_extracts_directory_name_and_starts_untrusted() {
        let info = WorkspaceInfo::new("/home/user/projects/GrandoJ-IDEA");
        assert_eq!(info.name, "GrandoJ-IDEA");
        assert!(!info.trust_approved);
    }

    #[test]
    fn settings_roundtrip_json() {
        let original = IdeSettings::default();
        let json = serde_json::to_string(&original).expect("serialize settings");
        let parsed: IdeSettings = serde_json::from_str(&json).expect("deserialize settings");
        assert_eq!(original, parsed);
    }
}
