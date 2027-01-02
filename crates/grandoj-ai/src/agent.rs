use crate::{ensure_token, sanitize_display_text, validate_base_url, CreatingJConfig};
use grandoj_core::CoreError;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::process::Command;
use std::time::Duration;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceFileInput {
    pub path: String,
    pub content: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentRunRequest {
    pub goal: String,
    pub workspace_files: Vec<WorkspaceFileInput>,
    #[serde(default = "default_true")]
    pub include_project_rag: bool,
    #[serde(default = "default_rag_top_k")]
    pub rag_top_k: u32,
}

fn default_true() -> bool {
    true
}

fn default_rag_top_k() -> u32 {
    5
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentProposal {
    pub id: Option<String>,
    pub tool_name: String,
    pub target_path: Option<String>,
    pub command: Option<String>,
    pub rationale: String,
    pub scenario: Option<String>,
    pub url: Option<String>,
    pub action_name: Option<String>,
    pub pattern: Option<String>,
    pub policy_decision: String,
    pub policy_reason: String,
    pub policy: String,
    pub policy_line: String,
    pub approval_status: String,
    pub step_index: Option<i64>,
    pub decision: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentRunResponse {
    pub id: Option<String>,
    pub status: String,
    pub summary: String,
    pub proposals: Vec<AgentProposal>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CliHealthInfo {
    pub present: bool,
    pub version_line: Option<String>,
    pub status_line: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalExecutionResult {
    pub ok: bool,
    pub evidence: String,
    pub screenshot_path: Option<String>,
    pub exit_code: Option<i32>,
}

fn str_field(val: &serde_json::Value, key: &str) -> Option<String> {
    val.get(key)
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(sanitize_display_text)
}

pub fn compute_policy_line(tool_name: &str, server_policy: &str) -> String {
    let base = match tool_name {
        "READ_FILE" | "SEARCH_CODE" => {
            "leitura local nesta máquina, dentro do projeto, só com sua confirmação"
        }
        "RUN_COMMAND" => {
            "executa nesta máquina (não no servidor), só comando da lista permitida, workspace confiável + sua confirmação"
        }
        "WRITE_FILE" => {
            "não aplicável: a proposta vem sem conteúdo; peça o texto no chat e aplique pelo preview"
        }
        "BROWSER_TEST" | "E2E_RUN" => {
            "sem executor no backend; roda nesta máquina pela CLI local creatingj (e2e run/browser snapshot), se ela estiver no PATH, com sua confirmação"
        }
        "PERFORMANCE" => {
            "sem executor no backend; roda nesta máquina só se houver k6 local, com sua confirmação"
        }
        "DESKTOP_ACTION" => {
            "sem executor no backend; roda nesta máquina pela CLI local creatingj (desktop windows/screenshot), se ela estiver no PATH, com sua confirmação"
        }
        _ => "tipo sem executor conhecido: não executa",
    };

    if server_policy.is_empty() {
        base.to_string()
    } else {
        format!("{base} · servidor: {server_policy}")
    }
}

pub fn normalize_proposal(raw: &serde_json::Value) -> AgentProposal {
    let tool = raw
        .get("toolName")
        .or_else(|| raw.get("tool_name"))
        .or_else(|| raw.get("type"))
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_ascii_uppercase())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "UNKNOWN".to_string());

    let command = raw
        .get("commandText")
        .or_else(|| raw.get("command_text"))
        .or_else(|| raw.get("command"))
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let target = raw
        .get("targetPath")
        .or_else(|| raw.get("target_path"))
        .or_else(|| raw.get("path"))
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let rationale = str_field(raw, "rationale").unwrap_or_default();
    let policy_decision = str_field(raw, "policyDecision").unwrap_or_default();
    let policy_reason = str_field(raw, "policyReason").unwrap_or_default();
    let approval_status = str_field(raw, "approvalStatus").unwrap_or_default();

    let mut scenario = None;
    let mut url = None;
    let mut action_name = None;
    let mut pattern = None;

    match tool.as_str() {
        "E2E_RUN" => scenario = target.clone(),
        "BROWSER_TEST" => {
            if let Some(t) = &target
                && (t.starts_with("http://") || t.starts_with("https://"))
            {
                url = Some(t.clone());
            }
        }
        "DESKTOP_ACTION" => {
            action_name = target.clone().or_else(|| command.clone());
        }
        "SEARCH_CODE" => {
            pattern = command.clone().or_else(|| target.clone());
        }
        _ => {}
    }

    let mut policy_bits = Vec::new();
    if !policy_decision.is_empty() {
        policy_bits.push(policy_decision.clone());
    }
    if !policy_reason.is_empty() {
        policy_bits.push(policy_reason.clone());
    }
    let policy = policy_bits.join(" — ");
    let policy_line = compute_policy_line(&tool, &policy);

    let id = raw.get("id").and_then(|v| {
        v.as_str()
            .map(ToString::to_string)
            .or_else(|| v.as_i64().map(|n| n.to_string()))
    });
    let step_index = raw.get("stepIndex").and_then(|v| v.as_i64());

    AgentProposal {
        id,
        tool_name: tool,
        target_path: target,
        command,
        rationale,
        scenario,
        url,
        action_name,
        pattern,
        policy_decision,
        policy_reason,
        policy,
        policy_line,
        approval_status,
        step_index,
        decision: None,
    }
}

fn api_error_message(status: u16, body: &str, what: &str) -> String {
    if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(body) {
        let detail = parsed
            .get("title")
            .or_else(|| parsed.get("message"))
            .or_else(|| parsed.get("error"))
            .and_then(|v| {
                v.as_str()
                    .map(ToString::to_string)
                    .or_else(|| v.get("message").and_then(|m| m.as_str()).map(ToString::to_string))
            });
        if let Some(d) = detail {
            return format!("{what} falhou (HTTP {status}): {}", sanitize_display_text(&d));
        }
    }
    format!("{what} falhou (HTTP {status})")
}

/// Solicita plano ao agente CreatingJ (`POST /api/v1/projects/{projectId}/agent/runs`).
pub async fn create_agent_run(
    config: &CreatingJConfig,
    project_id: &str,
    req: &AgentRunRequest,
) -> Result<AgentRunResponse, CoreError> {
    let base = validate_base_url(&config.api_base_url)?;
    let token = ensure_token(config)?;
    let clean_pid = project_id.trim();
    if clean_pid.is_empty() {
        return Err(CoreError::InvalidPath(
            "associe um projeto CreatingJ a este workspace antes de pedir plano ao agente".into(),
        ));
    }
    let clean_goal = req.goal.trim();
    if clean_goal.is_empty() {
        return Err(CoreError::InvalidPath(
            "escreva a instrução do agente antes de pedir o plano".into(),
        ));
    }

    let client = Client::builder()
        .timeout(Duration::from_secs(60))
        .build()
        .map_err(|e| CoreError::InvalidPath(format!("erro HTTP client CreatingJ: {e}")))?;

    let payload = serde_json::json!({
        "goal": clean_goal,
        "workspaceFiles": req.workspace_files,
        "includeProjectRag": req.include_project_rag,
        "ragTopK": req.rag_top_k.max(1),
    });

    let resp = client
        .post(format!("{base}/api/v1/projects/{clean_pid}/agent/runs"))
        .bearer_auth(token)
        .json(&payload)
        .send()
        .await
        .map_err(|e| CoreError::InvalidPath(format!("falha ao pedir plano ao agente: {e}")))?;

    let status_code = resp.status().as_u16();
    let text = resp.text().await.unwrap_or_default();
    if status_code >= 400 {
        return Err(CoreError::InvalidPath(api_error_message(
            status_code,
            &text,
            "pedido de plano ao agente",
        )));
    }

    let parsed: serde_json::Value = serde_json::from_str(&text)
        .map_err(|e| CoreError::InvalidPath(format!("resposta inválida do agente: {e}")))?;

    let run_obj = parsed.get("run").filter(|v| v.is_object()).unwrap_or(&parsed);
    let raw_proposals = parsed
        .get("proposals")
        .or_else(|| run_obj.get("proposals"))
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();

    let mut proposals: Vec<AgentProposal> = raw_proposals.iter().map(normalize_proposal).collect();
    proposals.sort_by_key(|p| p.step_index.unwrap_or(i64::MAX));

    Ok(AgentRunResponse {
        id: run_obj
            .get("id")
            .and_then(|v| v.as_str().map(ToString::to_string)),
        status: str_field(run_obj, "status").unwrap_or_default(),
        summary: str_field(run_obj, "summary").unwrap_or_default(),
        proposals,
    })
}

/// Aprova ou rejeita uma proposta do agente no servidor.
pub async fn decide_agent_proposal(
    config: &CreatingJConfig,
    project_id: &str,
    run_id: &str,
    proposal_id: &str,
    approved: bool,
) -> Result<(), CoreError> {
    let base = validate_base_url(&config.api_base_url)?;
    let token = ensure_token(config)?;
    if project_id.trim().is_empty() || run_id.trim().is_empty() || proposal_id.trim().is_empty() {
        return Err(CoreError::InvalidPath(
            "proposta sem identificação para decidir no servidor".into(),
        ));
    }
    let client = Client::builder()
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| CoreError::InvalidPath(format!("erro HTTP client CreatingJ: {e}")))?;

    let action = if approved { "APPROVE" } else { "REJECT" };
    let resp = client
        .post(format!(
            "{base}/api/v1/projects/{project_id}/agent/runs/{run_id}/proposals/{proposal_id}/decision"
        ))
        .bearer_auth(token)
        .json(&serde_json::json!({ "action": action }))
        .send()
        .await
        .map_err(|e| CoreError::InvalidPath(format!("erro ao decidir proposta: {e}")))?;

    let status_code = resp.status().as_u16();
    if status_code >= 400 {
        let body = resp.text().await.unwrap_or_default();
        let what = if approved {
            "aprovação da proposta"
        } else {
            "rejeição da proposta"
        };
        return Err(CoreError::InvalidPath(api_error_message(
            status_code,
            &body,
            what,
        )));
    }
    Ok(())
}

/// Cancela um run ativo do agente no servidor.
pub async fn cancel_agent_run(
    config: &CreatingJConfig,
    project_id: &str,
    run_id: &str,
) -> Result<(), CoreError> {
    let base = validate_base_url(&config.api_base_url)?;
    let token = ensure_token(config)?;
    if project_id.trim().is_empty() || run_id.trim().is_empty() {
        return Err(CoreError::InvalidPath(
            "nenhum run do agente para cancelar".into(),
        ));
    }
    let client = Client::builder()
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| CoreError::InvalidPath(format!("erro HTTP client CreatingJ: {e}")))?;

    let resp = client
        .post(format!(
            "{base}/api/v1/projects/{project_id}/agent/runs/{run_id}/cancel"
        ))
        .bearer_auth(token)
        .json(&serde_json::json!({}))
        .send()
        .await
        .map_err(|e| CoreError::InvalidPath(format!("erro ao cancelar run: {e}")))?;

    let status_code = resp.status().as_u16();
    if status_code >= 400 {
        let body = resp.text().await.unwrap_or_default();
        return Err(CoreError::InvalidPath(api_error_message(
            status_code,
            &body,
            "cancelamento do run",
        )));
    }
    Ok(())
}

// Execução local segura -----------------------------------------------------

pub fn tokenize_command(text: &str) -> Result<Vec<String>, CoreError> {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return Err(CoreError::InvalidPath("proposta sem comando".into()));
    }
    if text.contains([';', '|', '&', '<', '>', '$', '`', '\n', '\r']) || text.contains("$(") {
        return Err(CoreError::InvalidPath(format!(
            "comando com metacaractere de shell recusado: {}",
            sanitize_display_text(text)
        )));
    }

    let mut tokens = Vec::new();
    let mut current = String::new();
    let mut quote: Option<char> = None;

    for ch in text.chars() {
        if let Some(q) = quote {
            if ch == q {
                quote = None;
            } else {
                current.push(ch);
            }
        } else if ch == '"' || ch == '\'' {
            quote = Some(ch);
        } else if ch.is_whitespace() {
            if !current.is_empty() {
                tokens.push(std::mem::take(&mut current));
            }
        } else {
            current.push(ch);
        }
    }

    if quote.is_some() {
        return Err(CoreError::InvalidPath(
            "comando com aspas não fechadas recusado".into(),
        ));
    }
    if !current.is_empty() {
        tokens.push(current);
    }
    if tokens.is_empty() {
        return Err(CoreError::InvalidPath("proposta sem comando".into()));
    }
    Ok(tokens)
}

fn base_program_name(token: &str) -> String {
    let normalized = token.replace('\\', "/");
    let leaf = normalized.rsplit('/').next().unwrap_or(token);
    leaf.strip_suffix(".exe")
        .or_else(|| leaf.strip_suffix(".cmd"))
        .or_else(|| leaf.strip_suffix(".bat"))
        .unwrap_or(leaf)
        .to_string()
}

pub fn is_command_allowed(tokens: &[String]) -> Result<(), CoreError> {
    if tokens.is_empty() {
        return Err(CoreError::InvalidPath("comando vazio".into()));
    }
    for t in tokens {
        if t.chars().any(|c| c.is_control()) {
            return Err(CoreError::InvalidPath(
                "comando com caractere de controle recusado".into(),
            ));
        }
    }

    let prog = base_program_name(&tokens[0]);
    let sub = tokens.get(1).map(String::as_str).unwrap_or("");
    let arg3 = tokens.get(2).map(String::as_str).unwrap_or("");

    let allowed = match prog.as_str() {
        "git" => matches!(sub, "status" | "diff" | "log" | "show" | "branch"),
        "npm" | "pnpm" | "yarn" | "bun" => {
            sub == "test"
                || (sub == "run"
                    && matches!(arg3, "test" | "build" | "lint" | "check" | "typecheck"))
        }
        "make" | "cmake" => {
            sub.is_empty() || matches!(sub, "test" | "build" | "check" | "all" | "--build")
        }
        "cargo" => matches!(sub, "test" | "build" | "check" | "clippy"),
        "go" => matches!(sub, "test" | "build" | "vet"),
        "mvn" | "mvnw" | "gradle" | "gradlew" => {
            matches!(sub, "test" | "compile" | "verify" | "build" | "check")
        }
        "pytest" => true,
        "python" | "python3" => sub == "-m" && arg3 == "pytest",
        "node" => sub == "--test",
        "creatingj" => validate_creatingj_cli_flags(tokens),
        "k6" => sub == "run" && tokens.get(2).is_some(),
        "rg" | "grep" | "ls" => true,
        _ => false,
    };

    if !allowed {
        return Err(CoreError::InvalidPath(format!(
            "comando fora da lista permitida do agente: {} (permitidos: testes/build/lint conhecidos, git de leitura, rg/grep/ls, creatingj e2e/browser/desktop com --json/--screenshot, k6 run; instalar/apagar/shell genérico não)",
            sanitize_display_text(&tokens.join(" "))
        )));
    }
    Ok(())
}

fn validate_creatingj_cli_flags(tokens: &[String]) -> bool {
    let sub = tokens.get(1).map(String::as_str).unwrap_or("");
    let action = tokens.get(2).map(String::as_str).unwrap_or("");

    let flags_ok = |from: usize, allow_url: bool| -> bool {
        for tok in &tokens[from..] {
            if tok == "--json" {
                continue;
            }
            if tok == "--screenshot" && allow_url {
                continue;
            }
            if tok.starts_with('-') {
                return false;
            }
            if allow_url {
                if !tok.starts_with("http://") && !tok.starts_with("https://") {
                    return false;
                }
            } else {
                return false;
            }
        }
        true
    };

    (sub == "e2e"
        && action == "run"
        && tokens
            .get(3)
            .is_some_and(|s| !s.is_empty() && !s.starts_with('-'))
        && flags_ok(4.min(tokens.len()), false))
        || (sub == "browser" && action == "snapshot" && flags_ok(3.min(tokens.len()), true))
        || (sub == "desktop"
            && matches!(action, "windows" | "screenshot")
            && flags_ok(3.min(tokens.len()), false))
}

pub fn cli_tokens(proposal: &AgentProposal) -> Result<Vec<String>, CoreError> {
    let with_flags = |mut toks: Vec<String>| {
        if proposal.tool_name == "BROWSER_TEST" && !toks.iter().any(|t| t == "--screenshot") {
            toks.push("--screenshot".to_string());
        }
        if !toks.iter().any(|t| t == "--json") {
            toks.push("--json".to_string());
        }
        toks
    };

    if let Some(cmd) = &proposal.command {
        let toks = tokenize_command(cmd)?;
        if base_program_name(&toks[0]) != "creatingj" {
            return Err(CoreError::InvalidPath(format!(
                "proposta traz comando que não é da CLI creatingj: {}",
                sanitize_display_text(cmd)
            )));
        }
        return Ok(with_flags(toks));
    }

    match proposal.tool_name.as_str() {
        "E2E_RUN" => {
            let scenario = proposal
                .scenario
                .as_deref()
                .or(proposal.target_path.as_deref())
                .unwrap_or("")
                .trim();
            if scenario.is_empty() {
                return Err(CoreError::InvalidPath(
                    "proposta E2E sem cenário (targetPath) para `creatingj e2e run <cenário>`"
                        .into(),
                ));
            }
            Ok(with_flags(vec![
                "creatingj".into(),
                "e2e".into(),
                "run".into(),
                scenario.into(),
            ]))
        }
        "BROWSER_TEST" => {
            let mut cmd = vec![
                "creatingj".to_string(),
                "browser".to_string(),
                "snapshot".to_string(),
            ];
            if let Some(u) = &proposal.url
                && !u.is_empty()
            {
                cmd.push(u.clone());
            }
            Ok(with_flags(cmd))
        }
        "DESKTOP_ACTION" => {
            let hint = proposal
                .action_name
                .as_deref()
                .or(proposal.target_path.as_deref())
                .unwrap_or(&proposal.rationale)
                .to_ascii_lowercase();
            let sub = if hint.contains("screenshot") || hint.contains("print") {
                "screenshot"
            } else {
                "windows"
            };
            Ok(with_flags(vec![
                "creatingj".into(),
                "desktop".into(),
                sub.into(),
            ]))
        }
        _ => Err(CoreError::InvalidPath(
            "tipo sem comando da CLI creatingj".into(),
        )),
    }
}

pub fn unsupported_flag_retry(
    tokens: &[String],
    exit_code: i32,
    output: &str,
) -> Option<(Vec<String>, String)> {
    if exit_code == 0 {
        return None;
    }
    let lower = output.to_ascii_lowercase();
    let unknown_flag = lower.contains("unknown")
        || lower.contains("unrecognized")
        || lower.contains("invalid option")
        || lower.contains("unexpected argument")
        || lower.contains("não reconhec")
        || lower.contains("opção inválida");
    if !unknown_flag {
        return None;
    }
    for flag in ["--json", "--screenshot"] {
        if lower.contains(flag) && tokens.iter().any(|t| t == flag) {
            let retry: Vec<String> = tokens.iter().filter(|t| *t != flag).cloned().collect();
            return Some((
                retry,
                format!("CLI local não suporta {flag}; executado de novo sem ela, saída em texto"),
            ));
        }
    }
    None
}

pub fn plan_text(proposal: &AgentProposal, reason: Option<&str>) -> String {
    let title = if proposal.rationale.is_empty() {
        "(sem título)"
    } else {
        &proposal.rationale
    };
    let mut lines = vec![
        format!("[plano local — {}] {}", proposal.tool_name, title),
        "O backend do CreatingJ planeja/enfileira, mas não executa isto; nenhum executor rodou no servidor.".to_string(),
    ];
    if let Some(r) = reason {
        lines.push(format!("Motivo: {r}"));
    }
    if let Some(cmd) = &proposal.command {
        lines.push(format!(
            "Comando sugerido (rodar manualmente nesta máquina, se fizer sentido): {}",
            sanitize_display_text(cmd)
        ));
    }
    if let Some(tp) = &proposal.target_path {
        lines.push(format!(
            "Alvo citado (targetPath): {}",
            sanitize_display_text(tp)
        ));
    }
    if !proposal.rationale.is_empty() {
        lines.push(format!("Motivo do servidor (rationale): {}", proposal.rationale));
    }
    lines.push(
        "Evidência esperada: saída do comando, print da tela ou relatório gerado localmente, anexados ao chat ([Colar imagem] para print)."
            .to_string(),
    );
    lines.join("\n")
}

fn find_program_in_path(name: &str) -> bool {
    let candidate_names: Vec<String> = if cfg!(windows) {
        vec![format!("{name}.exe"), format!("{name}.cmd"), name.to_string()]
    } else {
        vec![name.to_string()]
    };
    if let Ok(path_var) = std::env::var("PATH") {
        for dir in std::env::split_paths(&path_var) {
            for cand in &candidate_names {
                if dir.join(cand).is_file() {
                    return true;
                }
            }
        }
    }
    false
}

/// Verifica se a CLI local `creatingj` está no PATH e responde `--version`/`status` (nunca baixa nada).
pub fn check_cli_health() -> CliHealthInfo {
    if !find_program_in_path("creatingj") {
        return CliHealthInfo {
            present: false,
            version_line: None,
            status_line: "CLI local creatingj: ausente no PATH (browser/e2e/desktop do agente não executam; nada é baixado)".to_string(),
        };
    }

    for arg in ["--version", "status"] {
        if let Ok(out) = Command::new("creatingj").arg(arg).output()
            && out.status.success()
        {
            let stdout = String::from_utf8_lossy(&out.stdout);
            if let Some(first) = stdout.lines().map(str::trim).find(|l| !l.is_empty()) {
                let clean = sanitize_display_text(first);
                return CliHealthInfo {
                    present: true,
                    version_line: Some(clean.clone()),
                    status_line: format!(
                        "CLI local creatingj: presente (creatingj {arg}: {clean}) — browser/e2e/desktop do agente rodam por ela, nesta máquina"
                    ),
                };
            }
        }
    }

    CliHealthInfo {
        present: true,
        version_line: None,
        status_line: "CLI local creatingj: presente no PATH (--version/status não responderam; browser/e2e/desktop do agente rodam por ela, nesta máquina)".to_string(),
    }
}

pub fn is_secret_path(path: &Path) -> bool {
    let lower = path.to_string_lossy().replace('\\', "/").to_ascii_lowercase();
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().to_ascii_lowercase())
        .unwrap_or_default();

    if name == ".env" || name.starts_with(".env.") {
        return true;
    }
    if lower.contains("/.git/")
        || lower.ends_with("/.git")
        || lower.contains("/.ssh/")
        || lower.contains("/.aws/")
        || lower.contains("/.gnupg/")
    {
        return true;
    }
    if matches!(
        name.as_str(),
        ".npmrc"
            | ".pypirc"
            | ".netrc"
            | ".git-credentials"
            | "credentials"
            | "credentials.json"
            | ".credentials"
    ) {
        return true;
    }
    if name.starts_with("id_rsa")
        || name.starts_with("id_ed25519")
        || name.starts_with("id_ecdsa")
        || name.starts_with("id_dsa")
    {
        return true;
    }
    for ext in [".pem", ".key", ".p12", ".pfx", ".keystore", ".jks"] {
        if name.ends_with(ext) {
            return true;
        }
    }
    for word in [
        "secret",
        "credential",
        "private_key",
        "private-key",
        "api_key",
        "api-key",
        "apikey",
        "access_token",
        "access-token",
        "password",
        "passwd",
    ] {
        if name.contains(word) {
            return true;
        }
    }
    false
}

fn scan_json_screenshot(val: &serde_json::Value, depth: usize) -> Option<String> {
    match val {
        serde_json::Value::Object(map) => {
            for (k, v) in map {
                let lower = k.to_ascii_lowercase();
                if let Some(s) = v.as_str()
                    && (lower.contains("screenshot") || lower == "image" || lower == "imagepath")
                    && s.to_ascii_lowercase().ends_with(".png")
                {
                    return Some(s.to_string());
                }
                if depth < 2
                    && let Some(found) = scan_json_screenshot(v, depth + 1)
                {
                    return Some(found);
                }
            }
            None
        }
        serde_json::Value::Array(arr) if depth < 2 => {
            for item in arr {
                if let Some(found) = scan_json_screenshot(item, depth + 1) {
                    return Some(found);
                }
            }
            None
        }
        _ => None,
    }
}

fn json_evidence_summary(raw_output: &str) -> Option<(Vec<String>, Option<String>)> {
    let trimmed = raw_output.trim();
    if !trimmed.starts_with('{') && !trimmed.starts_with('[') {
        return None;
    }
    let parsed: serde_json::Value = serde_json::from_str(trimmed).ok()?;
    let screenshot = scan_json_screenshot(&parsed, 0);
    let mut lines = Vec::new();
    match &parsed {
        serde_json::Value::Array(arr) => {
            lines.push(format!("resultado (JSON da CLI): {} item(ns)", arr.len()));
        }
        serde_json::Value::Object(map) => {
            let mut bits = Vec::new();
            let keys: BTreeSet<&String> = map.keys().collect();
            for key in keys {
                match &map[key] {
                    serde_json::Value::String(s) => {
                        bits.push(format!("{key}={}", sanitize_display_text(s)));
                    }
                    serde_json::Value::Number(n) => bits.push(format!("{key}={n}")),
                    serde_json::Value::Bool(b) => bits.push(format!("{key}={b}")),
                    serde_json::Value::Array(a) => bits.push(format!("{key}=[{}]", a.len())),
                    _ => {}
                }
            }
            lines.push(format!("resultado (JSON da CLI): {}", bits.join(" · ")));
        }
        _ => return None,
    }
    if let Some(shot) = &screenshot {
        lines.push(format!(
            "screenshot (anexável ao chat): {}",
            sanitize_display_text(shot)
        ));
    }
    Some((lines, screenshot))
}

fn format_evidence_text(
    tool_name: &str,
    headline: &str,
    output_lines: &[String],
    exit_code: Option<i32>,
    note: Option<&str>,
) -> (String, Option<String>) {
    let mut out = vec![format!(
        "[evidência local — {tool_name}, executado nesta máquina] {headline}"
    )];
    if let Some(code) = exit_code {
        out.push(format!("código de saída: {code}"));
    }
    if let Some(n) = note {
        out.push(n.to_string());
    }

    let joined = output_lines.join("\n");
    if let Some((json_lines, shot)) = json_evidence_summary(&joined) {
        out.extend(json_lines);
        return (out.join("\n"), shot);
    }

    if output_lines.len() > 60 {
        out.push(format!(
            "(saída cortada: últimas 60 de {} linhas)",
            output_lines.len()
        ));
    }
    let start = output_lines.len().saturating_sub(60);
    for l in &output_lines[start..] {
        out.push(sanitize_display_text(l));
    }

    let mut plain_shot = None;
    for l in output_lines {
        if l.to_ascii_lowercase().contains("screenshot") {
            for word in l.split_whitespace() {
                let clean = word.trim_matches(|c: char| matches!(c, '"' | '\'' | ',' | ';'));
                if clean.to_ascii_lowercase().ends_with(".png") {
                    out.push(format!(
                        "screenshot (anexável ao chat): {}",
                        sanitize_display_text(clean)
                    ));
                    plain_shot = Some(clean.to_string());
                    break;
                }
            }
            if plain_shot.is_some() {
                break;
            }
        }
    }

    (out.join("\n"), plain_shot)
}

pub fn extract_screenshot_path(evidence: &str) -> Option<String> {
    for line in evidence.lines() {
        if let Some(rest) = line.strip_prefix("screenshot (anexável ao chat): ") {
            let trimmed = rest.trim();
            if !trimmed.is_empty() {
                return Some(trimmed.to_string());
            }
        }
    }
    None
}

fn search_literal_in_workspace(root: &Path, pattern: &str) -> Vec<String> {
    let mut results = Vec::new();
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        if results.len() >= 50 {
            break;
        }
        let Ok(entries) = fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            if results.len() >= 50 {
                break;
            }
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().into_owned();
            if name == ".git" || name == "node_modules" || name == "target" || name == ".env" || name.starts_with(".env.") {
                continue;
            }
            let Ok(meta) = entry.metadata() else {
                continue;
            };
            if meta.is_dir() {
                stack.push(path);
            } else if meta.is_file()
                && meta.len() <= 512 * 1024
                && let Ok(content) = fs::read_to_string(&path)
            {
                let rel = path.strip_prefix(root).unwrap_or(&path);
                let mut count_in_file = 0;
                for (idx, line) in content.lines().enumerate() {
                    if line.contains(pattern) {
                        results.push(format!("{}:{}:{}", rel.display(), idx + 1, line));
                        count_in_file += 1;
                        if count_in_file >= 5 || results.len() >= 50 {
                            break;
                        }
                    }
                }
            }
        }
    }
    if results.is_empty() {
        results.push("(nenhuma ocorrência)".to_string());
    }
    results
}

fn normalize_no_symlinks(path: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for comp in path.components() {
        match comp {
            Component::CurDir => {}
            Component::ParentDir => {
                out.pop();
            }
            other => out.push(other.as_os_str()),
        }
    }
    out
}

/// Executa localmente uma proposta do agente após portões de confiança, caminho/allowlist e aprovação do usuário.
pub async fn execute_proposal_local(
    workspace_root: &Path,
    trusted: bool,
    proposal: &AgentProposal,
) -> Result<LocalExecutionResult, CoreError> {
    if !trusted {
        return Ok(LocalExecutionResult {
            ok: false,
            evidence: "workspace não confiável: proposta do agente não executa aqui. Aprove a confiança do workspace e tente de novo — nada foi rodado".to_string(),
            screenshot_path: None,
            exit_code: None,
        });
    }

    if proposal.decision.as_deref() == Some("rejeitada") {
        return Ok(LocalExecutionResult {
            ok: false,
            evidence: "proposta rejeitada não executa; peça um plano novo se mudou de ideia"
                .to_string(),
            screenshot_path: None,
            exit_code: None,
        });
    }

    match proposal.tool_name.as_str() {
        "WRITE_FILE" => Ok(LocalExecutionResult {
            ok: false,
            evidence: "WRITE_FILE sem conteúdo não é aplicável: o backend propõe o arquivo, mas não manda o texto. Peça o conteúdo no chat (modo Arquiteto ajuda) e aplique pelo preview — nenhum arquivo foi tocado".to_string(),
            screenshot_path: None,
            exit_code: None,
        }),
        "READ_FILE" => {
            let Some(raw_path) = proposal.target_path.as_deref() else {
                return Ok(LocalExecutionResult {
                    ok: false,
                    evidence: "READ_FILE sem caminho na proposta".to_string(),
                    screenshot_path: None,
                    exit_code: None,
                });
            };
            let canon_root = fs::canonicalize(workspace_root)?;
            let candidate = if Path::new(raw_path).is_absolute() {
                PathBuf::from(raw_path)
            } else {
                canon_root.join(raw_path)
            };
            let resolved = match fs::canonicalize(&candidate) {
                Ok(p) => p,
                Err(_) => normalize_no_symlinks(&candidate),
            };
            if !resolved.starts_with(&canon_root) {
                return Ok(LocalExecutionResult {
                    ok: false,
                    evidence: format!(
                        "READ_FILE fora do projeto recusado: {}",
                        sanitize_display_text(&resolved.to_string_lossy())
                    ),
                    screenshot_path: None,
                    exit_code: None,
                });
            }
            if is_secret_path(&resolved) {
                return Ok(LocalExecutionResult {
                    ok: false,
                    evidence: format!(
                        "READ_FILE de segredo recusado: {}",
                        sanitize_display_text(&resolved.to_string_lossy())
                    ),
                    screenshot_path: None,
                    exit_code: None,
                });
            }
            let bytes = match fs::read(&resolved) {
                Ok(b) => b,
                Err(e) => {
                    return Ok(LocalExecutionResult {
                        ok: false,
                        evidence: format!("não consegui ler: {e}"),
                        screenshot_path: None,
                        exit_code: None,
                    });
                }
            };
            let slice = if bytes.len() > 32768 {
                &bytes[..32768]
            } else {
                &bytes[..]
            };
            let text = String::from_utf8_lossy(slice);
            let lines: Vec<String> = text.lines().map(ToString::to_string).collect();
            let rel_disp = resolved
                .strip_prefix(&canon_root)
                .unwrap_or(&resolved)
                .to_string_lossy()
                .into_owned();
            let (evidence, shot) =
                format_evidence_text("READ_FILE", &rel_disp, &lines, None, None);
            Ok(LocalExecutionResult {
                ok: true,
                evidence,
                screenshot_path: shot,
                exit_code: None,
            })
        }
        "SEARCH_CODE" => {
            let mut pattern = proposal.pattern.clone().or_else(|| proposal.command.clone());
            if let Some(ref pat) = pattern
                && let Ok(toks) = tokenize_command(pat)
                && let Some(first) = toks.first()
            {
                let prog = base_program_name(first);
                if prog == "rg" || prog == "grep" {
                    pattern = toks.iter().skip(1).find(|t| !t.starts_with('-')).cloned();
                }
            }
            let Some(clean_pat) = pattern.filter(|s| !s.trim().is_empty()) else {
                return Ok(LocalExecutionResult {
                    ok: false,
                    evidence: "SEARCH_CODE sem padrão na proposta (commandText/targetPath)"
                        .to_string(),
                    screenshot_path: None,
                    exit_code: None,
                });
            };
            let canon_root = fs::canonicalize(workspace_root)?;
            let hits = search_literal_in_workspace(&canon_root, &clean_pat);
            let (evidence, shot) = format_evidence_text(
                "SEARCH_CODE",
                &format!("busca por {}", sanitize_display_text(&clean_pat)),
                &hits,
                None,
                None,
            );
            Ok(LocalExecutionResult {
                ok: true,
                evidence,
                screenshot_path: shot,
                exit_code: None,
            })
        }
        "RUN_COMMAND" | "BROWSER_TEST" | "E2E_RUN" | "DESKTOP_ACTION" | "PERFORMANCE" => {
            let tokens = match proposal.tool_name.as_str() {
                "RUN_COMMAND" => match proposal.command.as_deref().map(tokenize_command) {
                    Some(Ok(t)) => t,
                    Some(Err(e)) => {
                        return Ok(LocalExecutionResult {
                            ok: false,
                            evidence: e.to_string(),
                            screenshot_path: None,
                            exit_code: None,
                        });
                    }
                    None => {
                        return Ok(LocalExecutionResult {
                            ok: false,
                            evidence: "proposta sem comando".to_string(),
                            screenshot_path: None,
                            exit_code: None,
                        });
                    }
                },
                "PERFORMANCE" => {
                    if !find_program_in_path("k6") {
                        return Ok(LocalExecutionResult {
                            ok: false,
                            evidence: plan_text(
                                proposal,
                                Some("k6 não encontrado no PATH desta máquina; o backend não executa performance — nada foi rodado"),
                            ),
                            screenshot_path: None,
                            exit_code: None,
                        });
                    }
                    match proposal.command.as_deref().map(tokenize_command) {
                        Some(Ok(mut t)) => {
                            t[0] = "k6".to_string();
                            t
                        }
                        _ => {
                            return Ok(LocalExecutionResult {
                                ok: false,
                                evidence: plan_text(
                                    proposal,
                                    Some("proposta de performance sem comando k6 run <arquivo>"),
                                ),
                                screenshot_path: None,
                                exit_code: None,
                            });
                        }
                    }
                }
                _ => {
                    if !find_program_in_path("creatingj") {
                        return Ok(LocalExecutionResult {
                            ok: false,
                            evidence: plan_text(
                                proposal,
                                Some("CLI local creatingj não encontrada no PATH desta máquina; é ela que executa browser/e2e/desktop e o backend não executa — nada foi rodado"),
                            ),
                            screenshot_path: None,
                            exit_code: None,
                        });
                    }
                    match cli_tokens(proposal) {
                        Ok(t) => t,
                        Err(e) => {
                            return Ok(LocalExecutionResult {
                                ok: false,
                                evidence: plan_text(proposal, Some(&e.to_string())),
                                screenshot_path: None,
                                exit_code: None,
                            });
                        }
                    }
                }
            };

            if let Err(e) = is_command_allowed(&tokens) {
                return Ok(LocalExecutionResult {
                    ok: false,
                    evidence: format!("{e} — nada foi executado"),
                    screenshot_path: None,
                    exit_code: None,
                });
            }

            let mut current_tokens = tokens;
            let mut note_parts = Vec::new();
            let mut retries_left = 2;

            loop {
                let output = tokio::time::timeout(
                    Duration::from_secs(120),
                    tokio::process::Command::new(&current_tokens[0])
                        .args(&current_tokens[1..])
                        .current_dir(workspace_root)
                        .output(),
                )
                .await
                .map_err(|_| CoreError::InvalidPath("tempo esgotado (120s) executando comando local do agente".into()))?
                .map_err(|e| CoreError::InvalidPath(format!("falha ao iniciar comando {}: {e}", current_tokens[0])))?;

                let exit_code = output.status.code().unwrap_or(-1);
                let mut combined = String::from_utf8_lossy(&output.stdout).into_owned();
                let stderr = String::from_utf8_lossy(&output.stderr);
                if !stderr.trim().is_empty() {
                    if !combined.is_empty() && !combined.ends_with('\n') {
                        combined.push('\n');
                    }
                    combined.push_str(&stderr);
                }

                if retries_left > 0
                    && let Some((retry_tokens, note)) =
                        unsupported_flag_retry(&current_tokens, exit_code, &combined)
                {
                    note_parts.push(note);
                    current_tokens = retry_tokens;
                    retries_left -= 1;
                    continue;
                }

                let lines: Vec<String> = combined.lines().map(ToString::to_string).collect();
                let shown_cmd = sanitize_display_text(&current_tokens.join(" "));
                let note = if note_parts.is_empty() {
                    None
                } else {
                    Some(note_parts.join(" · "))
                };
                let (evidence, shot) = format_evidence_text(
                    &proposal.tool_name,
                    &shown_cmd,
                    &lines,
                    Some(exit_code),
                    note.as_deref(),
                );
                return Ok(LocalExecutionResult {
                    ok: exit_code == 0,
                    evidence,
                    screenshot_path: shot,
                    exit_code: Some(exit_code),
                });
            }
        }
        _ => Ok(LocalExecutionResult {
            ok: false,
            evidence: plan_text(proposal, Some("tipo de proposta sem executor local conhecido")),
            screenshot_path: None,
            exit_code: None,
        }),
    }
}
