use grandoj_ai::agent::{
    AgentProposal, AgentRunRequest, AgentRunResponse, CliHealthInfo, LocalExecutionResult,
};
use grandoj_ai::attachments::{AiAttachment, ReadAttachmentOutcome};
use grandoj_ai::{
    AiReplyResult, AiStreamChunkPayload, AssistantMode, ConversationHistoryResponse,
    ConversationSummary, CreatingJConfig, CreatingJProject, RoutingPreference, SendMessageOptions,
    SystemStatusResponse, UsageResponse,
};
use grandoj_core::{
    CoreError, IdeSettings, RecentWorkspacesStore, WorkspaceInfo, WorkspaceTrustStore,
    load_json_or_default, save_json_atomic,
};
use grandoj_dap::{DapAdapterStatus, DapBreakpoint, DapLaunchConfig, DapSessionManager, DapSnapshot};
use grandoj_db::{DbQueryResult, DbTableInfo};
use grandoj_git::{GitBranch, GitCommitEntry, GitLineMarker, GitStatusSummary};
use grandoj_http::{HttpRequestSpec, HttpResponsePayload};
use grandoj_lsp::{
    DiagnosticItem, DocumentSymbolItem, LspCodeAction, LspCompletionItem, LspHoverResult,
    LspInlayHint, LspLocation, LspServerStatus, LspSessionManager,
};
use grandoj_terminal::{CommandOutput, DiscoveredTask, PtyManager, TestCaseSpec};
use grandoj_vfs::{
    FileContent, FileEntry, RenameSymbolResult, SearchMatch, TodoItem, UsageMatch,
};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{Emitter, State};

pub struct AppState {
    pub workspace_root: Mutex<PathBuf>,
    pub settings: Mutex<IdeSettings>,
    pub trust_store: Mutex<WorkspaceTrustStore>,
    pub recent_workspaces: Mutex<RecentWorkspacesStore>,
    pub ai_config: Mutex<CreatingJConfig>,
    pub ai_cancel_flags: Mutex<HashMap<String, Arc<AtomicBool>>>,
    pub pty_manager: PtyManager,
    pub lsp_manager: LspSessionManager,
    pub dap_manager: DapSessionManager,
    pub config_dir: PathBuf,
}

fn portable_dir_if_enabled(exe_dir: &std::path::Path, force_flag: bool) -> Option<PathBuf> {
    if force_flag
        || exe_dir.join("portable.txt").is_file()
        || exe_dir.join(".portable").is_file()
        || exe_dir.join("grandoj-data").is_dir()
    {
        return Some(exe_dir.join("grandoj-data"));
    }
    None
}

fn resolve_config_dir() -> PathBuf {
    let force_portable = std::env::args().any(|a| a == "--portable");
    if let Ok(exe_path) = std::env::current_exe()
        && let Some(exe_dir) = exe_path.parent()
        && let Some(portable_dir) = portable_dir_if_enabled(exe_dir, force_portable)
    {
        return portable_dir;
    }
    if let Some(xdg) = std::env::var_os("XDG_CONFIG_HOME") {
        return PathBuf::from(xdg).join("grandoj-idea");
    }
    if let Some(home) = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")) {
        return PathBuf::from(home).join(".config").join("grandoj-idea");
    }
    PathBuf::from(".grandoj-idea")
}

impl Default for AppState {
    fn default() -> Self {
        let cwd = std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."));
        let config_dir = resolve_config_dir();
        let settings: IdeSettings = load_json_or_default(&config_dir.join("settings.json"));
        let trust_store: WorkspaceTrustStore = load_json_or_default(&config_dir.join("trust.json"));
        let mut recent_workspaces: RecentWorkspacesStore =
            load_json_or_default(&config_dir.join("recent_workspaces.json"));
        recent_workspaces.push(&cwd, 10);
        let ai_config: CreatingJConfig = load_json_or_default(&config_dir.join("creatingj.json"));

        Self {
            workspace_root: Mutex::new(cwd),
            settings: Mutex::new(settings),
            trust_store: Mutex::new(trust_store),
            recent_workspaces: Mutex::new(recent_workspaces),
            ai_config: Mutex::new(ai_config),
            ai_cancel_flags: Mutex::new(HashMap::new()),
            pty_manager: PtyManager::default(),
            lsp_manager: LspSessionManager::default(),
            dap_manager: DapSessionManager::default(),
            config_dir,
        }
    }
}

fn ensure_trusted(state: &State<'_, AppState>, root: &std::path::Path) -> Result<(), String> {
    let store = state.trust_store.lock().map_err(|e| e.to_string())?;
    if !store.is_trusted(root) {
        return Err(CoreError::UntrustedWorkspace.to_string());
    }
    Ok(())
}

#[tauri::command]
fn get_workspace_info(state: State<'_, AppState>) -> Result<WorkspaceInfo, String> {
    let root = state.workspace_root.lock().map_err(|e| e.to_string())?;
    let store = state.trust_store.lock().map_err(|e| e.to_string())?;
    let trusted = store.is_trusted(&root);
    Ok(WorkspaceInfo::new(root.clone()).with_trust(trusted))
}

#[tauri::command]
fn set_workspace_trust(trusted: bool, state: State<'_, AppState>) -> Result<WorkspaceInfo, String> {
    let root = state.workspace_root.lock().map_err(|e| e.to_string())?;
    let mut store = state.trust_store.lock().map_err(|e| e.to_string())?;
    store.set_trusted(&root, trusted).map_err(|e| e.to_string())?;
    save_json_atomic(&state.config_dir.join("trust.json"), &*store).map_err(|e| e.to_string())?;
    Ok(WorkspaceInfo::new(root.clone()).with_trust(trusted))
}

#[tauri::command]
fn open_workspace_dir(path: String, state: State<'_, AppState>) -> Result<WorkspaceInfo, String> {
    let candidate = PathBuf::from(path.trim());
    if !candidate.is_dir() {
        return Err(format!("diretório não encontrado: {path}"));
    }
    let canonical = std::fs::canonicalize(&candidate).map_err(|e| e.to_string())?;
    {
        let mut root = state.workspace_root.lock().map_err(|e| e.to_string())?;
        *root = canonical.clone();
    }
    {
        let mut recent = state.recent_workspaces.lock().map_err(|e| e.to_string())?;
        recent.push(&canonical, 10);
        save_json_atomic(&state.config_dir.join("recent_workspaces.json"), &*recent)
            .map_err(|e| e.to_string())?;
    }
    let store = state.trust_store.lock().map_err(|e| e.to_string())?;
    let trusted = store.is_trusted(&canonical);
    Ok(WorkspaceInfo::new(canonical).with_trust(trusted))
}

#[tauri::command]
fn list_recent_workspaces(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    let recent = state.recent_workspaces.lock().map_err(|e| e.to_string())?;
    Ok(recent.paths.clone())
}

#[tauri::command]
fn get_memory_usage_mb() -> Option<f64> {
    grandoj_core::read_process_rss_mb()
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
    save_json_atomic(&state.config_dir.join("settings.json"), &*settings)
        .map_err(|e| e.to_string())?;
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
fn find_workspace_files(
    query: String,
    limit: Option<usize>,
    state: State<'_, AppState>,
) -> Result<Vec<FileEntry>, String> {
    let root = state.workspace_root.lock().map_err(|e| e.to_string())?;
    grandoj_vfs::find_files(&root, &query, limit.unwrap_or(50)).map_err(|e| e.to_string())
}

#[tauri::command]
fn read_workspace_file(path: String, state: State<'_, AppState>) -> Result<FileContent, String> {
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
fn create_workspace_file(
    path: String,
    initial_content: Option<String>,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let root = state.workspace_root.lock().map_err(|e| e.to_string())?;
    grandoj_vfs::create_file(&root, &path, initial_content.as_deref().unwrap_or(""))
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn create_workspace_dir(path: String, state: State<'_, AppState>) -> Result<(), String> {
    let root = state.workspace_root.lock().map_err(|e| e.to_string())?;
    grandoj_vfs::create_dir(&root, &path).map_err(|e| e.to_string())
}

#[tauri::command]
fn rename_workspace_path(
    from_path: String,
    to_path: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let root = state.workspace_root.lock().map_err(|e| e.to_string())?;
    grandoj_vfs::rename_path(&root, &from_path, &to_path).map_err(|e| e.to_string())
}

#[tauri::command]
fn delete_workspace_path(path: String, state: State<'_, AppState>) -> Result<(), String> {
    let root = state.workspace_root.lock().map_err(|e| e.to_string())?;
    grandoj_vfs::delete_path(&root, &path).map_err(|e| e.to_string())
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
fn find_symbol_usages(
    symbol: String,
    limit: Option<usize>,
    state: State<'_, AppState>,
) -> Result<Vec<UsageMatch>, String> {
    let root = state.workspace_root.lock().map_err(|e| e.to_string())?;
    grandoj_vfs::find_symbol_usages(&root, &symbol, limit.unwrap_or(150))
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn scan_workspace_todos(
    limit: Option<usize>,
    state: State<'_, AppState>,
) -> Result<Vec<TodoItem>, String> {
    let root = state.workspace_root.lock().map_err(|e| e.to_string())?;
    grandoj_vfs::scan_todos(&root, limit.unwrap_or(200)).map_err(|e| e.to_string())
}

#[tauri::command]
fn rename_workspace_symbol(
    old_name: String,
    new_name: String,
    state: State<'_, AppState>,
) -> Result<RenameSymbolResult, String> {
    let root = state.workspace_root.lock().map_err(|e| e.to_string())?;
    ensure_trusted(&state, &root)?;
    grandoj_vfs::rename_symbol_in_workspace(&root, &old_name, &new_name).map_err(|e| e.to_string())
}

#[tauri::command]
fn get_workspace_stamp(state: State<'_, AppState>) -> Result<String, String> {
    let root = state.workspace_root.lock().map_err(|e| e.to_string())?;
    grandoj_vfs::compute_workspace_stamp(&root).map_err(|e| e.to_string())
}

#[tauri::command]
fn git_status(state: State<'_, AppState>) -> Result<GitStatusSummary, String> {
    let root = state.workspace_root.lock().map_err(|e| e.to_string())?;
    grandoj_git::get_status(&root).map_err(|e| e.to_string())
}

#[tauri::command]
fn git_diff(path: String, staged: bool, state: State<'_, AppState>) -> Result<String, String> {
    let root = state.workspace_root.lock().map_err(|e| e.to_string())?;
    grandoj_git::get_diff(&root, &path, staged).map_err(|e| e.to_string())
}

#[tauri::command]
fn git_file_line_markers(path: String, state: State<'_, AppState>) -> Result<Vec<GitLineMarker>, String> {
    let root = state.workspace_root.lock().map_err(|e| e.to_string())?;
    grandoj_git::get_file_line_markers(&root, &path).map_err(|e| e.to_string())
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
fn git_checkout(branch: String, create: bool, state: State<'_, AppState>) -> Result<(), String> {
    let root = state.workspace_root.lock().map_err(|e| e.to_string())?;
    grandoj_git::checkout_branch(&root, &branch, create).map_err(|e| e.to_string())
}

#[tauri::command]
fn git_log(limit: Option<usize>, state: State<'_, AppState>) -> Result<Vec<GitCommitEntry>, String> {
    let root = state.workspace_root.lock().map_err(|e| e.to_string())?;
    grandoj_git::recent_commits(&root, limit.unwrap_or(15)).map_err(|e| e.to_string())
}

#[tauri::command]
fn git_discard(path: String, state: State<'_, AppState>) -> Result<(), String> {
    let root = state.workspace_root.lock().map_err(|e| e.to_string())?;
    grandoj_git::discard_file(&root, &path).map_err(|e| e.to_string())
}

#[tauri::command]
fn git_stash_save(message: Option<String>, state: State<'_, AppState>) -> Result<String, String> {
    let root = state.workspace_root.lock().map_err(|e| e.to_string())?;
    grandoj_git::stash_save(&root, message.as_deref()).map_err(|e| e.to_string())
}

#[tauri::command]
fn git_stash_pop(state: State<'_, AppState>) -> Result<String, String> {
    let root = state.workspace_root.lock().map_err(|e| e.to_string())?;
    grandoj_git::stash_pop(&root).map_err(|e| e.to_string())
}

#[tauri::command]
fn git_fetch(state: State<'_, AppState>) -> Result<String, String> {
    let root = state.workspace_root.lock().map_err(|e| e.to_string())?;
    grandoj_git::fetch_remote(&root).map_err(|e| e.to_string())
}

#[tauri::command]
fn git_pull(state: State<'_, AppState>) -> Result<String, String> {
    let root = state.workspace_root.lock().map_err(|e| e.to_string())?;
    grandoj_git::pull_remote(&root).map_err(|e| e.to_string())
}

#[tauri::command]
fn git_push(state: State<'_, AppState>) -> Result<String, String> {
    let root = state.workspace_root.lock().map_err(|e| e.to_string())?;
    grandoj_git::push_remote(&root).map_err(|e| e.to_string())
}

#[tauri::command]
fn git_show_commit(hash: String, state: State<'_, AppState>) -> Result<String, String> {
    let root = state.workspace_root.lock().map_err(|e| e.to_string())?;
    grandoj_git::show_commit(&root, &hash).map_err(|e| e.to_string())
}

#[tauri::command]
fn discover_workspace_tasks(state: State<'_, AppState>) -> Result<Vec<DiscoveredTask>, String> {
    let root = state.workspace_root.lock().map_err(|e| e.to_string())?;
    Ok(grandoj_terminal::discover_tasks(&root))
}

#[tauri::command]
fn discover_workspace_tests(state: State<'_, AppState>) -> Result<Vec<TestCaseSpec>, String> {
    let root = state.workspace_root.lock().map_err(|e| e.to_string())?;
    Ok(grandoj_terminal::discover_test_cases(&root, 150))
}

#[derive(serde::Serialize, Clone)]
struct PtyOutputEvent {
    session_id: String,
    data: String,
}

#[tauri::command]
fn pty_spawn(
    session_id: String,
    cols: u16,
    rows: u16,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let root = state.workspace_root.lock().map_err(|e| e.to_string())?.clone();
    ensure_trusted(&state, &root)?;
    let sid = session_id.clone();
    state
        .pty_manager
        .spawn(session_id, &root, cols, rows, move |chunk| {
            let _ = app.emit(
                "pty-output",
                PtyOutputEvent {
                    session_id: sid.clone(),
                    data: chunk,
                },
            );
        })
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn pty_write(session_id: String, data: String, state: State<'_, AppState>) -> Result<(), String> {
    state.pty_manager.write(&session_id, &data).map_err(|e| e.to_string())
}

#[tauri::command]
fn pty_resize(
    session_id: String,
    cols: u16,
    rows: u16,
    state: State<'_, AppState>,
) -> Result<(), String> {
    state
        .pty_manager
        .resize(&session_id, cols, rows)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn pty_close(session_id: String, state: State<'_, AppState>) -> Result<(), String> {
    state.pty_manager.close(&session_id).map_err(|e| e.to_string())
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
    ensure_trusted(&state, &root)?;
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
    ensure_trusted(&state, &root)?;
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

#[tauri::command]
fn get_file_diagnostics(
    path: String,
    content: String,
    state: State<'_, AppState>,
) -> Vec<DiagnosticItem> {
    let Ok(root) = state.workspace_root.lock() else {
        return grandoj_lsp::check_quick_diagnostics(&path, &content);
    };
    state.lsp_manager.merged_diagnostics(&root, &path, &content)
}

#[tauri::command]
fn lsp_sync_document(
    path: String,
    content: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let root = state.workspace_root.lock().map_err(|e| e.to_string())?.clone();
    if ensure_trusted(&state, &root).is_err() {
        return Ok(());
    }
    state.lsp_manager.sync_document(&root, &path, &content)
}

#[tauri::command]
fn lsp_complete(
    path: String,
    content: String,
    line: u32,
    col: u32,
    state: State<'_, AppState>,
) -> Result<Vec<LspCompletionItem>, String> {
    let root = state.workspace_root.lock().map_err(|e| e.to_string())?.clone();
    if ensure_trusted(&state, &root).is_err() {
        return Ok(Vec::new());
    }
    Ok(state.lsp_manager.complete(&root, &path, &content, line, col))
}

#[tauri::command]
fn lsp_goto_definition(
    path: String,
    content: String,
    line: u32,
    col: u32,
    state: State<'_, AppState>,
) -> Result<Option<LspLocation>, String> {
    let root = state.workspace_root.lock().map_err(|e| e.to_string())?.clone();
    if ensure_trusted(&state, &root).is_err() {
        return Ok(None);
    }
    Ok(state.lsp_manager.goto_definition(&root, &path, &content, line, col))
}

#[tauri::command]
fn lsp_inlay_hints(
    path: String,
    content: String,
    start_line: u32,
    end_line: u32,
    state: State<'_, AppState>,
) -> Result<Vec<LspInlayHint>, String> {
    let root = state.workspace_root.lock().map_err(|e| e.to_string())?.clone();
    if ensure_trusted(&state, &root).is_err() {
        return Ok(Vec::new());
    }
    Ok(state
        .lsp_manager
        .inlay_hints(&root, &path, &content, start_line, end_line))
}

#[tauri::command]
fn lsp_code_actions(
    path: String,
    content: String,
    line: u32,
    col: u32,
    state: State<'_, AppState>,
) -> Result<Vec<LspCodeAction>, String> {
    let root = state.workspace_root.lock().map_err(|e| e.to_string())?.clone();
    if ensure_trusted(&state, &root).is_err() {
        return Ok(Vec::new());
    }
    Ok(state
        .lsp_manager
        .code_actions(&root, &path, &content, line, col))
}

#[tauri::command]
async fn query_lsp_hover(
    path: String,
    content: String,
    line: u32,
    col: u32,
    state: State<'_, AppState>,
) -> Result<Option<LspHoverResult>, String> {
    let root = {
        let guard = state.workspace_root.lock().map_err(|e| e.to_string())?;
        guard.clone()
    };
    ensure_trusted(&state, &root)?;

    let Some((cmd, args, lang_id)) = grandoj_lsp::find_server_for_path(&path) else {
        return Ok(None);
    };
    let servers = grandoj_lsp::detect_installed_servers();
    if !servers.iter().any(|s| s.command == cmd && s.available) {
        return Ok(None);
    }

    let file_uri = format!("file://{}", root.join(&path).to_string_lossy());
    let line_zero = line.saturating_sub(1);
    let col_zero = col.saturating_sub(1);

    Ok(grandoj_lsp::query_stdio_hover(
        cmd,
        args,
        &root,
        &file_uri,
        lang_id,
        &content,
        line_zero,
        col_zero,
        std::time::Duration::from_secs(3),
    ))
}

#[tauri::command]
fn parse_http_file(source: String) -> Vec<HttpRequestSpec> {
    grandoj_http::parse_http_requests(&source)
}

#[tauri::command]
async fn execute_http_request(spec: HttpRequestSpec) -> Result<HttpResponsePayload, String> {
    grandoj_http::execute_request(&spec, 20)
        .await
        .map_err(|e| e.to_string())
}

fn persist_ai_config(state: &State<'_, AppState>, cfg: &CreatingJConfig) -> Result<(), String> {
    save_json_atomic(&state.config_dir.join("creatingj.json"), cfg).map_err(|e| e.to_string())
}

fn current_workspace_trust(state: &State<'_, AppState>) -> Result<(PathBuf, bool), String> {
    let root = state.workspace_root.lock().map_err(|e| e.to_string())?.clone();
    let store = state.trust_store.lock().map_err(|e| e.to_string())?;
    let trusted = store.is_trusted(&root);
    Ok((root, trusted))
}

#[tauri::command]
fn ai_get_config(state: State<'_, AppState>) -> Result<CreatingJConfig, String> {
    let cfg = state.ai_config.lock().map_err(|e| e.to_string())?;
    Ok(cfg.clone())
}

#[tauri::command]
fn ai_save_config(
    config: CreatingJConfig,
    state: State<'_, AppState>,
) -> Result<CreatingJConfig, String> {
    let normalized_url =
        grandoj_ai::validate_base_url(&config.api_base_url).map_err(|e| e.to_string())?;
    let mut cfg = state.ai_config.lock().map_err(|e| e.to_string())?;
    let old_url = cfg.api_base_url.trim().trim_end_matches('/').to_string();
    let mut next = config;
    next.api_base_url = normalized_url.clone();
    if old_url != normalized_url {
        next.access_token.clear();
        next.refresh_token.clear();
        next.user_email = None;
        next.workspace_projects.clear();
    }
    *cfg = next.clone();
    persist_ai_config(&state, &cfg)?;
    Ok(next)
}

#[tauri::command]
async fn ai_login_password(
    email: String,
    password: String,
    state: State<'_, AppState>,
) -> Result<CreatingJConfig, String> {
    let cfg = {
        let guard = state.ai_config.lock().map_err(|e| e.to_string())?;
        guard.clone()
    };
    let resp = grandoj_ai::login_with_password(&cfg, &email, &password)
        .await
        .map_err(|e| e.to_string())?;

    let mut guard = state.ai_config.lock().map_err(|e| e.to_string())?;
    guard.access_token = resp.access_token;
    if !resp.refresh_token.is_empty() {
        guard.refresh_token = resp.refresh_token;
    }
    guard.user_email = Some(resp.email);
    persist_ai_config(&state, &guard)?;
    Ok(guard.clone())
}

#[tauri::command]
async fn ai_logout(state: State<'_, AppState>) -> Result<CreatingJConfig, String> {
    let cfg = {
        let guard = state.ai_config.lock().map_err(|e| e.to_string())?;
        guard.clone()
    };
    let _ = grandoj_ai::logout_session(&cfg).await;

    let mut guard = state.ai_config.lock().map_err(|e| e.to_string())?;
    guard.access_token.clear();
    guard.refresh_token.clear();
    guard.user_email = None;
    persist_ai_config(&state, &guard)?;
    Ok(guard.clone())
}

#[tauri::command]
fn ai_register_consent(state: State<'_, AppState>) -> Result<CreatingJConfig, String> {
    let mut guard = state.ai_config.lock().map_err(|e| e.to_string())?;
    guard.register_consent();
    persist_ai_config(&state, &guard)?;
    Ok(guard.clone())
}

#[tauri::command]
fn ai_set_assistant_mode(
    mode: AssistantMode,
    state: State<'_, AppState>,
) -> Result<CreatingJConfig, String> {
    let mut guard = state.ai_config.lock().map_err(|e| e.to_string())?;
    guard.assistant_mode = mode;
    persist_ai_config(&state, &guard)?;
    Ok(guard.clone())
}

#[tauri::command]
fn ai_set_routing_preference(
    preference: RoutingPreference,
    state: State<'_, AppState>,
) -> Result<CreatingJConfig, String> {
    let mut guard = state.ai_config.lock().map_err(|e| e.to_string())?;
    guard.routing_preference = preference;
    persist_ai_config(&state, &guard)?;
    Ok(guard.clone())
}

#[tauri::command]
fn ai_associate_workspace_project(
    project: Option<CreatingJProject>,
    state: State<'_, AppState>,
) -> Result<CreatingJConfig, String> {
    let (root, _) = current_workspace_trust(&state)?;
    let canon = std::fs::canonicalize(&root)
        .unwrap_or(root)
        .to_string_lossy()
        .into_owned();
    let mut guard = state.ai_config.lock().map_err(|e| e.to_string())?;
    guard.associate_project(canon, project);
    persist_ai_config(&state, &guard)?;
    Ok(guard.clone())
}

#[tauri::command]
async fn ai_system_status(state: State<'_, AppState>) -> Result<SystemStatusResponse, String> {
    let cfg = {
        let guard = state.ai_config.lock().map_err(|e| e.to_string())?;
        guard.clone()
    };
    grandoj_ai::check_system_status(&cfg)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn ai_usage(state: State<'_, AppState>) -> Result<UsageResponse, String> {
    let cfg = {
        let guard = state.ai_config.lock().map_err(|e| e.to_string())?;
        guard.clone()
    };
    grandoj_ai::fetch_usage(&cfg)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn ai_list_conversations(
    state: State<'_, AppState>,
) -> Result<Vec<ConversationSummary>, String> {
    let cfg = {
        let guard = state.ai_config.lock().map_err(|e| e.to_string())?;
        guard.clone()
    };
    grandoj_ai::list_conversations(&cfg)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn ai_get_conversation_history(
    conversation_id: String,
    state: State<'_, AppState>,
) -> Result<ConversationHistoryResponse, String> {
    let cfg = {
        let guard = state.ai_config.lock().map_err(|e| e.to_string())?;
        guard.clone()
    };
    grandoj_ai::get_conversation_history(&cfg, &conversation_id)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn ai_create_conversation(
    title: String,
    model_id: Option<String>,
    state: State<'_, AppState>,
) -> Result<ConversationSummary, String> {
    let cfg = {
        let guard = state.ai_config.lock().map_err(|e| e.to_string())?;
        guard.clone()
    };
    grandoj_ai::create_conversation(&cfg, &title, model_id.as_deref())
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn ai_list_projects(state: State<'_, AppState>) -> Result<Vec<CreatingJProject>, String> {
    let cfg = {
        let guard = state.ai_config.lock().map_err(|e| e.to_string())?;
        guard.clone()
    };
    grandoj_ai::list_projects(&cfg)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn ai_create_project(
    name: String,
    state: State<'_, AppState>,
) -> Result<CreatingJProject, String> {
    let cfg = {
        let guard = state.ai_config.lock().map_err(|e| e.to_string())?;
        guard.clone()
    };
    grandoj_ai::create_project(&cfg, &name)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn ai_send_message(
    conversation_id: String,
    prompt: String,
    options: Option<SendMessageOptions>,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<AiReplyResult, String> {
    let cfg = {
        let guard = state.ai_config.lock().map_err(|e| e.to_string())?;
        guard.clone()
    };
    let mut opts = options.unwrap_or_default();
    if opts.project_id.is_none() {
        let (root, _) = current_workspace_trust(&state)?;
        let canon = std::fs::canonicalize(&root)
            .unwrap_or(root)
            .to_string_lossy()
            .into_owned();
        if let Some(proj) = cfg.project_for(&canon) {
            opts.project_id = Some(proj.id.clone());
        }
    }

    let req_id = opts
        .request_id
        .clone()
        .unwrap_or_else(|| "default".to_string());
    let cancel_flag = Arc::new(AtomicBool::new(false));
    {
        let mut flags = state.ai_cancel_flags.lock().map_err(|e| e.to_string())?;
        flags.insert(req_id.clone(), Arc::clone(&cancel_flag));
    }

    let conv_for_cb = conversation_id.clone();
    let req_id_for_cb = req_id.clone();
    let res = grandoj_ai::send_message_stream_with_options(
        &cfg,
        &conversation_id,
        &prompt,
        &opts,
        |delta, evt| {
            let _ = app.emit(
                "ai://stream",
                AiStreamChunkPayload {
                    request_id: req_id_for_cb.clone(),
                    conversation_id: conv_for_cb.clone(),
                    delta: delta.to_string(),
                    model_id: evt.model_id.clone(),
                    provider_id: evt.provider_id.clone(),
                },
            );
        },
        Some(cancel_flag),
    )
    .await;

    if let Ok(mut flags) = state.ai_cancel_flags.lock() {
        flags.remove(&req_id);
    }

    res.map_err(|e| e.to_string())
}

#[tauri::command]
fn ai_cancel_stream(
    request_id: Option<String>,
    state: State<'_, AppState>,
) -> Result<bool, String> {
    let flags = state.ai_cancel_flags.lock().map_err(|e| e.to_string())?;
    let mut cancelled = false;
    if let Some(id) = request_id {
        if let Some(flag) = flags.get(&id) {
            flag.store(true, Ordering::Relaxed);
            cancelled = true;
        }
    } else {
        for flag in flags.values() {
            flag.store(true, Ordering::Relaxed);
            cancelled = true;
        }
    }
    Ok(cancelled)
}

#[tauri::command]
async fn ai_agent_run(
    project_id: String,
    request: AgentRunRequest,
    state: State<'_, AppState>,
) -> Result<AgentRunResponse, String> {
    let cfg = {
        let guard = state.ai_config.lock().map_err(|e| e.to_string())?;
        guard.clone()
    };
    grandoj_ai::agent::create_agent_run(&cfg, &project_id, &request)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn ai_agent_decide(
    project_id: String,
    run_id: String,
    proposal_id: String,
    approved: bool,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let cfg = {
        let guard = state.ai_config.lock().map_err(|e| e.to_string())?;
        guard.clone()
    };
    grandoj_ai::agent::decide_agent_proposal(&cfg, &project_id, &run_id, &proposal_id, approved)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn ai_agent_cancel(
    project_id: String,
    run_id: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let cfg = {
        let guard = state.ai_config.lock().map_err(|e| e.to_string())?;
        guard.clone()
    };
    grandoj_ai::agent::cancel_agent_run(&cfg, &project_id, &run_id)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn ai_agent_execute_local(
    proposal: AgentProposal,
    state: State<'_, AppState>,
) -> Result<LocalExecutionResult, String> {
    let (root, trusted) = current_workspace_trust(&state)?;
    grandoj_ai::agent::execute_proposal_local(&root, trusted, &proposal)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn ai_cli_health() -> Result<CliHealthInfo, String> {
    Ok(grandoj_ai::agent::check_cli_health())
}

#[tauri::command]
fn ai_read_attachment(
    raw_path: String,
    confirm_outside: bool,
    confirm_secret: bool,
    state: State<'_, AppState>,
) -> Result<ReadAttachmentOutcome, String> {
    let (root, trusted) = current_workspace_trust(&state)?;
    let provider = {
        let guard = state.ai_config.lock().map_err(|e| e.to_string())?;
        guard.provider.as_str().to_string()
    };
    grandoj_ai::attachments::read_attachment_local(
        &root,
        trusted,
        &raw_path,
        &provider,
        confirm_outside,
        confirm_secret,
    )
    .map_err(|e| e.to_string())
}

#[tauri::command]
fn ai_read_clipboard_image(state: State<'_, AppState>) -> Result<AiAttachment, String> {
    let provider = {
        let guard = state.ai_config.lock().map_err(|e| e.to_string())?;
        guard.provider.as_str().to_string()
    };
    grandoj_ai::attachments::read_clipboard_image(&provider).map_err(|e| e.to_string())
}

#[tauri::command]
async fn ai_pkce_login(state: State<'_, AppState>) -> Result<CreatingJConfig, String> {
    let cfg = {
        let guard = state.ai_config.lock().map_err(|e| e.to_string())?;
        guard.clone()
    };
    let (_authorize_url, pair) = grandoj_ai::login_pkce_interactive(&cfg, 180)
        .await
        .map_err(|e| e.to_string())?;

    let mut guard = state.ai_config.lock().map_err(|e| e.to_string())?;
    guard.access_token = pair.access_token;
    guard.refresh_token = pair.refresh_token;
    guard.user_email = Some(pair.email);
    persist_ai_config(&state, &guard)?;
    Ok(guard.clone())
}

#[tauri::command]
async fn ai_refresh_token(state: State<'_, AppState>) -> Result<CreatingJConfig, String> {
    let cfg = {
        let guard = state.ai_config.lock().map_err(|e| e.to_string())?;
        guard.clone()
    };
    let pair = grandoj_ai::refresh_access_token(&cfg)
        .await
        .map_err(|e| e.to_string())?;

    let mut guard = state.ai_config.lock().map_err(|e| e.to_string())?;
    guard.access_token = pair.access_token;
    guard.refresh_token = pair.refresh_token;
    guard.user_email = Some(pair.email);
    persist_ai_config(&state, &guard)?;
    Ok(guard.clone())
}

#[tauri::command]
fn db_list_tables(
    db_path: String,
    state: State<'_, AppState>,
) -> Result<Vec<DbTableInfo>, String> {
    let root = state.workspace_root.lock().map_err(|e| e.to_string())?;
    grandoj_db::list_tables(&root, &db_path).map_err(|e| e.to_string())
}

#[tauri::command]
fn db_execute_query(
    db_path: String,
    sql: String,
    limit: Option<usize>,
    state: State<'_, AppState>,
) -> Result<DbQueryResult, String> {
    let root = state.workspace_root.lock().map_err(|e| e.to_string())?;
    grandoj_db::execute_query(&root, &db_path, &sql, limit.unwrap_or(200))
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn dap_list_adapters() -> Vec<DapAdapterStatus> {
    grandoj_dap::detect_dap_adapters()
}

#[tauri::command]
fn dap_load_launch_configs(state: State<'_, AppState>) -> Result<Vec<DapLaunchConfig>, String> {
    let root = state.workspace_root.lock().map_err(|e| e.to_string())?;
    Ok(grandoj_dap::load_launch_configs(&root))
}

#[tauri::command]
fn dap_toggle_breakpoint(path: String, line: usize, state: State<'_, AppState>) -> Vec<DapBreakpoint> {
    state.dap_manager.toggle_breakpoint(&path, line)
}

#[tauri::command]
fn dap_list_breakpoints(state: State<'_, AppState>) -> Vec<DapBreakpoint> {
    state.dap_manager.list_breakpoints()
}

#[tauri::command]
fn dap_start(
    adapter_command: String,
    program: String,
    args: Vec<String>,
    state: State<'_, AppState>,
) -> Result<DapSnapshot, String> {
    let root = state.workspace_root.lock().map_err(|e| e.to_string())?.clone();
    ensure_trusted(&state, &root)?;
    state
        .dap_manager
        .start_session(&adapter_command, &root, &program, &args)
}

#[tauri::command]
fn dap_command(command: String, state: State<'_, AppState>) -> Result<DapSnapshot, String> {
    let root = state.workspace_root.lock().map_err(|e| e.to_string())?.clone();
    ensure_trusted(&state, &root)?;
    state.dap_manager.run_command(&command)
}

#[tauri::command]
fn dap_snapshot(state: State<'_, AppState>) -> DapSnapshot {
    state.dap_manager.snapshot()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState::default())
        .invoke_handler(tauri::generate_handler![
            get_workspace_info,
            set_workspace_trust,
            open_workspace_dir,
            list_recent_workspaces,
            get_memory_usage_mb,
            get_settings,
            update_settings,
            list_workspace_tree,
            find_workspace_files,
            read_workspace_file,
            write_workspace_file,
            create_workspace_file,
            create_workspace_dir,
            rename_workspace_path,
            delete_workspace_path,
            search_workspace,
            find_symbol_usages,
            scan_workspace_todos,
            rename_workspace_symbol,
            get_workspace_stamp,
            git_status,
            git_diff,
            git_file_line_markers,
            git_stage,
            git_unstage,
            git_commit,
            git_branches,
            git_checkout,
            git_log,
            git_discard,
            git_stash_save,
            git_stash_pop,
            git_fetch,
            git_pull,
            git_push,
            git_show_commit,
            discover_workspace_tasks,
            discover_workspace_tests,
            pty_spawn,
            pty_write,
            pty_resize,
            pty_close,
            run_workspace_task,
            run_terminal_command,
            list_lsp_servers,
            get_document_outline,
            get_file_diagnostics,
            lsp_sync_document,
            lsp_complete,
            lsp_goto_definition,
            lsp_inlay_hints,
            lsp_code_actions,
            query_lsp_hover,
            parse_http_file,
            execute_http_request,
            db_list_tables,
            db_execute_query,
            dap_list_adapters,
            dap_load_launch_configs,
            dap_toggle_breakpoint,
            dap_list_breakpoints,
            dap_start,
            dap_command,
            dap_snapshot,
            ai_get_config,
            ai_save_config,
            ai_login_password,
            ai_logout,
            ai_register_consent,
            ai_set_assistant_mode,
            ai_set_routing_preference,
            ai_associate_workspace_project,
            ai_system_status,
            ai_usage,
            ai_list_conversations,
            ai_get_conversation_history,
            ai_create_conversation,
            ai_list_projects,
            ai_create_project,
            ai_send_message,
            ai_cancel_stream,
            ai_agent_run,
            ai_agent_decide,
            ai_agent_cancel,
            ai_agent_execute_local,
            ai_cli_health,
            ai_read_attachment,
            ai_read_clipboard_image,
            ai_pkce_login,
            ai_refresh_token,
        ])
        .run(tauri::generate_context!())
        .expect("erro ao iniciar GrandoJ-IDEA");
}

#[cfg(test)]
mod tests {
    use super::portable_dir_if_enabled;
    use std::fs;

    #[test]
    fn detects_portable_mode_from_marker_file_or_flag() {
        let tmp = std::env::temp_dir().join(format!(
            "grandoj_portable_test_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&tmp).unwrap();
        assert!(portable_dir_if_enabled(&tmp, false).is_none());
        assert_eq!(portable_dir_if_enabled(&tmp, true), Some(tmp.join("grandoj-data")));

        fs::write(tmp.join("portable.txt"), "1").unwrap();
        assert_eq!(portable_dir_if_enabled(&tmp, false), Some(tmp.join("grandoj-data")));

        let _ = fs::remove_dir_all(&tmp);
    }
}

