use grandoj_core::{IdeSettings, WorkspaceInfo};
use grandoj_git::{GitBranch, GitCommitEntry, GitStatusSummary};
use grandoj_lsp::{DocumentSymbolItem, LspServerStatus};
use grandoj_terminal::{CommandOutput, DiscoveredTask};
use grandoj_vfs::{FileContent, FileEntry, SearchMatch};
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::State;

pub struct AppState {
    pub workspace_root: Mutex<PathBuf>,
    pub settings: Mutex<IdeSettings>,
}

impl Default for AppState {
    fn default() -> Self {
        let cwd = std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."));
        Self {
            workspace_root: Mutex::new(cwd),
            settings: Mutex::new(IdeSettings::default()),
        }
    }
}

#[tauri::command]
fn get_workspace_info(state: State<'_, AppState>) -> Result<WorkspaceInfo, String> {
    let root = state.workspace_root.lock().map_err(|e| e.to_string())?;
    Ok(WorkspaceInfo::new(root.clone()))
}

#[tauri::command]
fn get_settings(state: State<'_, AppState>) -> Result<IdeSettings, String> {
    let settings = state.settings.lock().map_err(|e| e.to_string())?;
    Ok(settings.clone())
}

#[tauri::command]
fn update_settings(
    new_settings: IdeSettings,
    state: State<'_, AppState>,
) -> Result<IdeSettings, String> {
    let mut settings = state.settings.lock().map_err(|e| e.to_string())?;
    *settings = new_settings.clone();
    Ok(new_settings)
}

#[tauri::command]
fn list_workspace_tree(
    max_depth: Option<usize>,
    state: State<'_, AppState>,
) -> Result<Vec<FileEntry>, String> {
    let root = state.workspace_root.lock().map_err(|e| e.to_string())?;
    grandoj_vfs::list_tree(&root, max_depth).map_err(|e| e.to_string())
}

#[tauri::command]
fn read_workspace_file(
    path: String,
    state: State<'_, AppState>,
) -> Result<FileContent, String> {
    let root = state.workspace_root.lock().map_err(|e| e.to_string())?;
    grandoj_vfs::read_file(&root, &path).map_err(|e| e.to_string())
}

#[tauri::command]
fn write_workspace_file(
    path: String,
    content: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let root = state.workspace_root.lock().map_err(|e| e.to_string())?;
    grandoj_vfs::write_file(&root, &path, &content).map_err(|e| e.to_string())
}

#[tauri::command]
fn search_workspace(
    query: String,
    limit: Option<usize>,
    state: State<'_, AppState>,
) -> Result<Vec<SearchMatch>, String> {
    let root = state.workspace_root.lock().map_err(|e| e.to_string())?;
    grandoj_vfs::search_in_workspace(&root, &query, limit.unwrap_or(100))
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn git_status(state: State<'_, AppState>) -> Result<GitStatusSummary, String> {
    let root = state.workspace_root.lock().map_err(|e| e.to_string())?;
    grandoj_git::get_status(&root).map_err(|e| e.to_string())
}

#[tauri::command]
fn git_diff(
    path: String,
    staged: bool,
    state: State<'_, AppState>,
) -> Result<String, String> {
    let root = state.workspace_root.lock().map_err(|e| e.to_string())?;
    grandoj_git::get_diff(&root, &path, staged).map_err(|e| e.to_string())
}

#[tauri::command]
fn git_stage(path: String, state: State<'_, AppState>) -> Result<(), String> {
    let root = state.workspace_root.lock().map_err(|e| e.to_string())?;
    grandoj_git::stage_file(&root, &path).map_err(|e| e.to_string())
}

#[tauri::command]
fn git_unstage(path: String, state: State<'_, AppState>) -> Result<(), String> {
    let root = state.workspace_root.lock().map_err(|e| e.to_string())?;
    grandoj_git::unstage_file(&root, &path).map_err(|e| e.to_string())
}

#[tauri::command]
fn git_commit(message: String, state: State<'_, AppState>) -> Result<String, String> {
    let root = state.workspace_root.lock().map_err(|e| e.to_string())?;
    grandoj_git::commit(&root, &message).map_err(|e| e.to_string())
}

#[tauri::command]
fn git_branches(state: State<'_, AppState>) -> Result<Vec<GitBranch>, String> {
    let root = state.workspace_root.lock().map_err(|e| e.to_string())?;
    grandoj_git::list_branches(&root).map_err(|e| e.to_string())
}

#[tauri::command]
fn git_checkout(
    branch: String,
    create: bool,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let root = state.workspace_root.lock().map_err(|e| e.to_string())?;
    grandoj_git::checkout_branch(&root, &branch, create).map_err(|e| e.to_string())
}

#[tauri::command]
fn git_log(limit: Option<usize>, state: State<'_, AppState>) -> Result<Vec<GitCommitEntry>, String> {
    let root = state.workspace_root.lock().map_err(|e| e.to_string())?;
    grandoj_git::recent_commits(&root, limit.unwrap_or(15)).map_err(|e| e.to_string())
}

#[tauri::command]
fn discover_workspace_tasks(state: State<'_, AppState>) -> Result<Vec<DiscoveredTask>, String> {
    let root = state.workspace_root.lock().map_err(|e| e.to_string())?;
    Ok(grandoj_terminal::discover_tasks(&root))
}

#[tauri::command]
async fn run_workspace_task(
    program: String,
    args: Vec<String>,
    state: State<'_, AppState>,
) -> Result<CommandOutput, String> {
    let root = {
        let guard = state.workspace_root.lock().map_err(|e| e.to_string())?;
        guard.clone()
    };
    grandoj_terminal::run_program(&root, &program, &args, 120)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn run_terminal_command(
    command_line: String,
    state: State<'_, AppState>,
) -> Result<CommandOutput, String> {
    let root = {
        let guard = state.workspace_root.lock().map_err(|e| e.to_string())?;
        guard.clone()
    };
    grandoj_terminal::run_shell_line(&root, &command_line, 120)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn list_lsp_servers() -> Vec<LspServerStatus> {
    grandoj_lsp::detect_installed_servers()
}

#[tauri::command]
fn get_document_outline(path: String, content: String) -> Vec<DocumentSymbolItem> {
    grandoj_lsp::extract_outline_symbols(&path, &content)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(AppState::default())
        .invoke_handler(tauri::generate_handler![
            get_workspace_info,
            get_settings,
            update_settings,
            list_workspace_tree,
            read_workspace_file,
            write_workspace_file,
            search_workspace,
            git_status,
            git_diff,
            git_stage,
            git_unstage,
            git_commit,
            git_branches,
            git_checkout,
            git_log,
            discover_workspace_tasks,
            run_workspace_task,
            run_terminal_command,
            list_lsp_servers,
            get_document_outline,
        ])
        .run(tauri::generate_context!())
        .expect("erro ao iniciar GrandoJ-IDEA");
}
