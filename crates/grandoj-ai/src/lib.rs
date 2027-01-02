pub mod agent;
pub mod attachments;

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use grandoj_core::CoreError;
use rand::Rng;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

pub fn sanitize_display_text(input: &str) -> String {
    input
        .chars()
        .filter(|c| !c.is_control() || *c == '\t')
        .collect()
}

pub const DEFAULT_PKCE_CLIENT_ID: &str = "creatingj-jetbrains";
pub const DEFAULT_CREATINGJ_API_URL: &str = "https://api-creatingj.jgnx.com.br";
pub const DEFAULT_CREATINGJ_WEB_URL: &str = "http://localhost:4200";
pub const CREATINGJ_MAX_MESSAGE_BYTES: usize = 16_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum AiProvider {
    #[default]
    Creatingj,
    Openai,
}

impl AiProvider {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Creatingj => "creatingj",
            Self::Openai => "openai",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "UPPERCASE")]
pub enum AssistantMode {
    #[default]
    Default,
    Edu,
    Architect,
}

impl AssistantMode {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Default => "DEFAULT",
            Self::Edu => "EDU",
            Self::Architect => "ARCHITECT",
        }
    }

    pub fn label_pt(&self) -> &'static str {
        match self {
            Self::Default => "Padrão",
            Self::Edu => "Edu",
            Self::Architect => "Arquiteto",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "UPPERCASE")]
pub enum RoutingPreference {
    #[default]
    Auto,
    Fast,
    Quality,
    Private,
}

impl RoutingPreference {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Auto => "AUTO",
            Self::Fast => "FAST",
            Self::Quality => "QUALITY",
            Self::Private => "PRIVATE",
        }
    }

    pub fn label_pt(&self) -> &'static str {
        match self {
            Self::Auto => "Auto",
            Self::Fast => "Rápido",
            Self::Quality => "Qualidade",
            Self::Private => "Privado",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreatingJProject {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct CreatingJConfig {
    pub provider: AiProvider,
    pub api_base_url: String,
    pub web_app_url: String,
    pub access_token: String,
    pub refresh_token: String,
    pub user_email: Option<String>,
    pub client_id: String,
    pub model_id: String,
    pub max_context_bytes: usize,
    pub assistant_mode: AssistantMode,
    pub routing_preference: RoutingPreference,
    pub consented_keys: BTreeSet<String>,
    pub workspace_projects: BTreeMap<String, CreatingJProject>,
}

impl Default for CreatingJConfig {
    fn default() -> Self {
        Self {
            provider: AiProvider::Creatingj,
            api_base_url: DEFAULT_CREATINGJ_API_URL.to_string(),
            web_app_url: DEFAULT_CREATINGJ_WEB_URL.to_string(),
            access_token: String::new(),
            refresh_token: String::new(),
            user_email: None,
            client_id: DEFAULT_PKCE_CLIENT_ID.to_string(),
            model_id: String::new(),
            max_context_bytes: 32_768,
            assistant_mode: AssistantMode::Default,
            routing_preference: RoutingPreference::Auto,
            consented_keys: BTreeSet::new(),
            workspace_projects: BTreeMap::new(),
        }
    }
}

impl CreatingJConfig {
    pub fn consent_key(&self) -> String {
        let raw = format!(
            "v3-agente\n{}\n{}\n{}",
            self.provider.as_str(),
            self.api_base_url.trim().trim_end_matches('/'),
            self.model_id.trim()
        );
        let digest = Sha256::digest(raw.as_bytes());
        digest.iter().map(|b| format!("{b:02x}")).collect()
    }

    pub fn has_consent(&self) -> bool {
        self.consented_keys.contains(&self.consent_key())
    }

    pub fn register_consent(&mut self) {
        let key = self.consent_key();
        self.consented_keys.insert(key);
    }

    pub fn consent_summary(&self) -> String {
        let provider_name = match self.provider {
            AiProvider::Creatingj => "CreatingJ",
            AiProvider::Openai => "OpenAI-compatible",
        };
        let model_label = if self.model_id.trim().is_empty() {
            "padrão do servidor"
        } else {
            self.model_id.trim()
        };
        format!(
            "Usar a IA do GrandoJ-IDEA?\n\n\
Provedor: {provider_name} ({})\nModelo: {model_label}\n\n\
O que sai da máquina, somente quando você pedir uma ação: o texto da sua pergunta, o contexto que você escolher (seleção, arquivo atual ou erro) e os arquivos que você anexar com @ ou pelo botão de anexar (texto e documento extraído localmente como contexto; imagem png/jpeg/webp/gif como anexo para o modelo de visão, até 4 de 5 MiB) — nunca o projeto inteiro, nunca ao digitar, nunca ao abrir o projeto. Arquivo fora do projeto pede confirmação com o caminho resolvido; segredo (.env, chave, .git) pede confirmação forte. No CreatingJ também vão: o modo do assistente (Padrão/Edu/Arquiteto), a preferência de roteamento, o projeto que você associar a este workspace (projectId na mensagem, para ligar RAG e regras do projeto) e, ao pedir plano ao agente, a instrução e os arquivos de contexto escolhidos. O servidor conversa e planeja, mas não executa comando, browser, e2e, desktop nem performance por você: proposta do agente só roda nesta máquina, com workspace confiável e sua confirmação.",
            self.api_base_url.trim()
        )
    }

    pub fn project_for(&self, canonical_root: &str) -> Option<&CreatingJProject> {
        if canonical_root.is_empty() {
            return None;
        }
        self.workspace_projects.get(canonical_root)
    }

    pub fn associate_project(
        &mut self,
        canonical_root: String,
        project: Option<CreatingJProject>,
    ) {
        if canonical_root.is_empty() {
            return;
        }
        match project {
            Some(p) if !p.id.trim().is_empty() => {
                self.workspace_projects.insert(canonical_root, p);
            }
            _ => {
                self.workspace_projects.remove(&canonical_root);
            }
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PkceChallenge {
    pub code_verifier: String,
    pub code_challenge: String,
    pub state: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TokenPairResponse {
    pub access_token: String,
    #[serde(default)]
    pub token_type: String,
    #[serde(default)]
    pub access_token_expires_at: String,
    #[serde(default)]
    pub refresh_token: String,
    #[serde(default)]
    pub refresh_token_expires_at: String,
    #[serde(default)]
    pub user_id: String,
    #[serde(default)]
    pub email: String,
    #[serde(default)]
    pub roles: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PasswordLoginResponse {
    pub access_token: String,
    #[serde(default)]
    pub email: String,
    #[serde(default)]
    pub expires_at: String,
    #[serde(default)]
    pub refresh_token: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CurrentUserResponse {
    pub id: String,
    pub email: String,
    pub display_name: String,
    pub status: String,
    pub roles: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemStatusResponse {
    pub service: String,
    pub api_version: String,
    pub status: String,
    pub timestamp: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageResponse {
    pub used_tokens: Option<u64>,
    pub remaining_tokens: Option<u64>,
    pub used_requests: Option<u64>,
    pub remaining_requests: Option<u64>,
    pub recent_records: Option<Vec<serde_json::Value>>,
    #[serde(default)]
    pub summary_line: String,
}

impl UsageResponse {
    pub fn build_summary_line(&self) -> String {
        let mut parts = Vec::new();
        if self.used_tokens.is_some() || self.remaining_tokens.is_some() {
            let mut bits = Vec::new();
            if let Some(u) = self.used_tokens {
                bits.push(format!("usados {u}"));
            }
            if let Some(r) = self.remaining_tokens {
                bits.push(format!("restam {r}"));
            }
            parts.push(format!("tokens {}", bits.join(" · ")));
        }
        if self.used_requests.is_some() || self.remaining_requests.is_some() {
            let mut bits = Vec::new();
            if let Some(u) = self.used_requests {
                bits.push(format!("usados {u}"));
            }
            if let Some(r) = self.remaining_requests {
                bits.push(format!("restam {r}"));
            }
            parts.push(format!("pedidos {}", bits.join(" · ")));
        }
        if let Some(records) = &self.recent_records {
            parts.push(format!("registros recentes: {}", records.len()));
        }
        if parts.is_empty() {
            "cota: servidor respondeu sem números de uso".to_string()
        } else {
            format!("cota: {}", parts.join(" · "))
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversationSummary {
    pub id: String,
    pub title: String,
    pub model_id: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversationMessageItem {
    pub role: String,
    pub content: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversationHistoryResponse {
    pub id: String,
    pub title: String,
    pub messages: Vec<ConversationMessageItem>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversationsPageResponse {
    pub items: Vec<ConversationSummary>,
    #[serde(default)]
    pub page: usize,
    #[serde(default)]
    pub size: usize,
    #[serde(default)]
    pub total_elements: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SseGenerationEvent {
    #[serde(default)]
    pub generation_id: String,
    #[serde(default)]
    pub status: String,
    pub delta: Option<String>,
    pub assistant_message_id: Option<String>,
    pub prompt_tokens: Option<u32>,
    pub completion_tokens: Option<u32>,
    pub total_tokens: Option<u32>,
    pub model_id: Option<String>,
    pub provider_id: Option<String>,
    pub error_code: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SendImageAttachment {
    pub name: String,
    pub mime: String,
    pub data_base64: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SendMessageOptions {
    pub request_id: Option<String>,
    pub project_id: Option<String>,
    pub assistant_mode: Option<AssistantMode>,
    pub routing_preference: Option<RoutingPreference>,
    #[serde(default)]
    pub attachments: Vec<SendImageAttachment>,
    #[serde(default)]
    pub strict_length: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiReplyResult {
    pub conversation_id: String,
    pub content: String,
    pub generation_id: Option<String>,
    pub prompt_tokens: Option<u32>,
    pub completion_tokens: Option<u32>,
    pub total_tokens: Option<u32>,
    pub model_id: Option<String>,
    pub provider_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiStreamChunkPayload {
    pub request_id: String,
    pub conversation_id: String,
    pub delta: String,
    pub model_id: Option<String>,
    pub provider_id: Option<String>,
}

/// Valida a URL base do servidor CreatingJ (HTTPS obrigatório fora de loopback local).
pub fn validate_base_url(raw: &str) -> Result<String, CoreError> {
    let trimmed = raw.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return Err(CoreError::InvalidPath("URL da API CreatingJ vazia".into()));
    }
    if trimmed.chars().any(char::is_whitespace) || trimmed.contains('?') || trimmed.contains('#') {
        return Err(CoreError::InvalidPath(
            "URL da API CreatingJ não pode conter espaço, ? ou #".into(),
        ));
    }
    let lower = trimmed.to_ascii_lowercase();
    let is_https = lower.starts_with("https://");
    let is_local_http = lower.starts_with("http://127.0.0.1")
        || lower.starts_with("http://localhost")
        || lower.starts_with("http://[::1]");

    if !is_https && !is_local_http {
        return Err(CoreError::InvalidPath(
            "HTTPS obrigatório para servidores CreatingJ fora de localhost".into(),
        ));
    }

    Ok(trimmed.to_string())
}

pub fn truncate_utf8_bytes(input: &str, max_bytes: usize) -> String {
    if input.len() <= max_bytes {
        return input.to_string();
    }
    let mut end = max_bytes;
    while end > 0 && !input.is_char_boundary(end) {
        end -= 1;
    }
    input[..end].to_string()
}

/// Remove possíveis segredos de trechos antes do envio para a IA do CreatingJ.
pub fn redact_secrets(input: &str, max_bytes: usize) -> String {
    let mut out = Vec::new();
    for line in input.lines() {
        let lower = line.to_ascii_lowercase();
        if (lower.contains("secret")
            || lower.contains("token")
            || lower.contains("password")
            || lower.contains("api_key"))
            && let Some((left, _)) = line.split_once('=')
        {
            out.push(format!("{left}=[REDACTED]"));
            continue;
        }
        out.push(line.to_string());
    }

    truncate_utf8_bytes(&out.join("\n"), max_bytes)
}

/// Faz o parse de frames SSE (`data: {...}`) retornados pelo `/messages/stream` do CreatingJ.
pub fn parse_sse_events(raw_sse: &str) -> Vec<SseGenerationEvent> {
    let mut events = Vec::new();
    for line in raw_sse.lines() {
        let trimmed = line.trim();
        if let Some(json_str) = trimmed.strip_prefix("data:") {
            let payload = json_str.trim();
            if payload.is_empty() || payload == "[DONE]" {
                continue;
            }
            if let Ok(evt) = serde_json::from_str::<SseGenerationEvent>(payload) {
                events.push(evt);
            }
        }
    }
    events
}

fn build_client() -> Result<Client, CoreError> {
    Client::builder()
        .timeout(Duration::from_secs(90))
        .build()
        .map_err(|e| CoreError::InvalidPath(format!("erro HTTP client CreatingJ: {e}")))
}

pub fn ensure_token(config: &CreatingJConfig) -> Result<&str, CoreError> {
    let token = config.access_token.trim();
    if token.is_empty() {
        return Err(CoreError::InvalidPath(
            "faça login no CreatingJ primeiro (Email+Senha ou Login PKCE)".into(),
        ));
    }
    Ok(token)
}

/// Login CreatingJ por email e senha (`POST /api/v1/auth/login`), alinhado ao GrandoJ-TUI.
pub async fn login_with_password(
    config: &CreatingJConfig,
    email: &str,
    password: &str,
) -> Result<PasswordLoginResponse, CoreError> {
    let base = validate_base_url(&config.api_base_url)?;
    let clean_email = email.trim();
    if clean_email.is_empty() || password.is_empty() {
        return Err(CoreError::InvalidPath(
            "informe email e senha da conta CreatingJ".into(),
        ));
    }
    let client = build_client()?;
    let resp = client
        .post(format!("{base}/api/v1/auth/login"))
        .json(&serde_json::json!({
            "email": clean_email,
            "password": password,
        }))
        .send()
        .await
        .map_err(|e| CoreError::InvalidPath(format!("falha de rede ao falar com o CreatingJ: {e}")))?;

    let status = resp.status().as_u16();
    if status == 401 {
        return Err(CoreError::InvalidPath(
            "email ou senha inválidos, ou conta indisponível".into(),
        ));
    }
    if status == 429 {
        return Err(CoreError::InvalidPath(
            "muitas tentativas de login; aguarde e tente de novo".into(),
        ));
    }
    if status >= 400 {
        return Err(CoreError::InvalidPath(format!("login falhou (HTTP {status})")));
    }

    let parsed: PasswordLoginResponse = resp
        .json()
        .await
        .map_err(|e| CoreError::InvalidPath(format!("resposta de login inválida: {e}")))?;

    if parsed.access_token.trim().is_empty() {
        return Err(CoreError::InvalidPath(
            "login não retornou accessToken".into(),
        ));
    }

    Ok(PasswordLoginResponse {
        email: if parsed.email.trim().is_empty() {
            clean_email.to_string()
        } else {
            parsed.email
        },
        ..parsed
    })
}

/// Logout (`POST /api/v1/auth/logout` best-effort) para revogar sessão no servidor.
pub async fn logout_session(config: &CreatingJConfig) -> Result<(), CoreError> {
    if config.access_token.trim().is_empty() {
        return Ok(());
    }
    if let Ok(base) = validate_base_url(&config.api_base_url)
        && let Ok(client) = Client::builder().timeout(Duration::from_secs(10)).build()
    {
        let _ = client
            .post(format!("{base}/api/v1/auth/logout"))
            .bearer_auth(config.access_token.trim())
            .json(&serde_json::json!({}))
            .send()
            .await;
    }
    Ok(())
}

/// Consulta `GET /api/v1/system/status`.
pub async fn check_system_status(
    config: &CreatingJConfig,
) -> Result<SystemStatusResponse, CoreError> {
    let base = validate_base_url(&config.api_base_url)?;
    let client = build_client()?;
    let resp = client
        .get(format!("{base}/api/v1/system/status"))
        .send()
        .await
        .map_err(|e| CoreError::InvalidPath(format!("falha ao conectar no CreatingJ: {e}")))?;

    if !resp.status().is_success() {
        return Err(CoreError::InvalidPath(format!(
            "CreatingJ respondeu HTTP {}",
            resp.status().as_u16()
        )));
    }

    resp.json::<SystemStatusResponse>()
        .await
        .map_err(|e| CoreError::InvalidPath(format!("resposta inválida do CreatingJ: {e}")))
}

/// Consulta cota/uso da conta (`GET /api/v1/usage/me`).
pub async fn fetch_usage(config: &CreatingJConfig) -> Result<UsageResponse, CoreError> {
    let base = validate_base_url(&config.api_base_url)?;
    let token = ensure_token(config)?;
    let client = build_client()?;

    let resp = client
        .get(format!("{base}/api/v1/usage/me"))
        .bearer_auth(token)
        .send()
        .await
        .map_err(|e| CoreError::InvalidPath(format!("consulta de cota falhou: {e}")))?;

    let status = resp.status().as_u16();
    if status == 401 {
        return Err(CoreError::InvalidPath(
            "sessão CreatingJ expirada ou revogada; faça login de novo".into(),
        ));
    }
    if status >= 400 {
        return Err(CoreError::InvalidPath(format!(
            "consulta de cota falhou (HTTP {status})"
        )));
    }

    let mut usage: UsageResponse = resp
        .json()
        .await
        .map_err(|e| CoreError::InvalidPath(format!("JSON inválido em /usage/me: {e}")))?;
    usage.summary_line = usage.build_summary_line();
    Ok(usage)
}

fn extract_value_list<'a>(
    parsed: &'a serde_json::Value,
    keys: &[&str],
) -> Vec<&'a serde_json::Value> {
    if let Some(arr) = parsed.as_array() {
        return arr.iter().collect();
    }
    for key in keys {
        if let Some(arr) = parsed.get(*key).and_then(|v| v.as_array()) {
            return arr.iter().collect();
        }
    }
    Vec::new()
}

/// Lista conversas existentes do usuário no CreatingJ (`GET /api/v1/conversations`).
pub async fn list_conversations(
    config: &CreatingJConfig,
) -> Result<Vec<ConversationSummary>, CoreError> {
    let base = validate_base_url(&config.api_base_url)?;
    let token = ensure_token(config)?;
    let client = build_client()?;

    let resp = client
        .get(format!("{base}/api/v1/conversations?page=0&size=30"))
        .bearer_auth(token)
        .send()
        .await
        .map_err(|e| CoreError::InvalidPath(format!("erro ao listar conversas: {e}")))?;

    let status = resp.status().as_u16();
    if status == 401 {
        return Err(CoreError::InvalidPath(
            "sessão CreatingJ expirada ou revogada; faça login de novo".into(),
        ));
    }
    if status >= 400 {
        return Err(CoreError::InvalidPath(format!(
            "listagem de conversas falhou (HTTP {status})"
        )));
    }

    let parsed: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| CoreError::InvalidPath(format!("JSON inválido em conversas: {e}")))?;

    let mut list = Vec::new();
    for item in extract_value_list(&parsed, &["items", "content", "conversations", "data"]) {
        if let Some(id) = item.get("id").and_then(|v| v.as_str()) {
            let title = item
                .get("title")
                .and_then(|v| v.as_str())
                .map(sanitize_display_text)
                .unwrap_or_else(|| "Conversa sem título".to_string());
            let model_id = item
                .get("modelId")
                .and_then(|v| v.as_str())
                .map(ToString::to_string);
            let created_at = item
                .get("createdAt")
                .and_then(|v| v.as_str())
                .map(sanitize_display_text)
                .unwrap_or_default();
            let updated_at = item
                .get("updatedAt")
                .or_else(|| item.get("createdAt"))
                .and_then(|v| v.as_str())
                .map(sanitize_display_text)
                .unwrap_or_default();
            list.push(ConversationSummary {
                id: id.to_string(),
                title,
                model_id,
                created_at,
                updated_at,
            });
        }
    }
    Ok(list)
}

/// Busca o histórico completo de uma conversa (`GET /api/v1/conversations/{id}`).
pub async fn get_conversation_history(
    config: &CreatingJConfig,
    conversation_id: &str,
) -> Result<ConversationHistoryResponse, CoreError> {
    let base = validate_base_url(&config.api_base_url)?;
    let token = ensure_token(config)?;
    let client = build_client()?;

    let resp = client
        .get(format!("{base}/api/v1/conversations/{conversation_id}"))
        .bearer_auth(token)
        .send()
        .await
        .map_err(|e| CoreError::InvalidPath(format!("erro ao carregar conversa: {e}")))?;

    let status = resp.status().as_u16();
    if status == 401 {
        return Err(CoreError::InvalidPath(
            "sessão CreatingJ expirada ou revogada; faça login de novo".into(),
        ));
    }
    if status >= 400 {
        return Err(CoreError::InvalidPath(format!(
            "histórico da conversa falhou (HTTP {status})"
        )));
    }

    let parsed: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| CoreError::InvalidPath(format!("JSON inválido em conversa: {e}")))?;

    let mut messages = Vec::new();
    for item in extract_value_list(&parsed, &["messages"]) {
        if let Some(content) = item.get("content").and_then(|v| v.as_str()) {
            let role = item
                .get("role")
                .and_then(|v| v.as_str())
                .map(|r| {
                    if r.eq_ignore_ascii_case("user") {
                        "user".to_string()
                    } else {
                        "assistant".to_string()
                    }
                })
                .unwrap_or_else(|| "assistant".to_string());
            messages.push(ConversationMessageItem {
                role,
                content: content.to_string(),
            });
        }
    }

    let conv_obj = parsed.get("conversation").unwrap_or(&parsed);
    let title = conv_obj
        .get("title")
        .and_then(|v| v.as_str())
        .map(sanitize_display_text)
        .unwrap_or_else(|| "Conversa".to_string());
    let id = conv_obj
        .get("id")
        .and_then(|v| v.as_str())
        .unwrap_or(conversation_id)
        .to_string();

    Ok(ConversationHistoryResponse {
        id,
        title,
        messages,
    })
}

/// Cria uma nova conversa no CreatingJ (`POST /api/v1/conversations`).
pub async fn create_conversation(
    config: &CreatingJConfig,
    title: &str,
    model_id: Option<&str>,
) -> Result<ConversationSummary, CoreError> {
    let base = validate_base_url(&config.api_base_url)?;
    let token = ensure_token(config)?;
    let client = build_client()?;

    let clean_title = truncate_utf8_bytes(title.trim(), 160);
    let mut body = serde_json::json!({
        "title": if clean_title.is_empty() { "GrandoJ-IDEA" } else { &clean_title },
    });
    let effective_model = model_id
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or_else(|| (!config.model_id.trim().is_empty()).then_some(config.model_id.trim()));
    if let Some(m) = effective_model {
        body["modelId"] = serde_json::Value::String(m.to_string());
    }

    let resp = client
        .post(format!("{base}/api/v1/conversations"))
        .bearer_auth(token)
        .json(&body)
        .send()
        .await
        .map_err(|e| CoreError::InvalidPath(format!("erro ao criar conversa: {e}")))?;

    let status = resp.status().as_u16();
    if status == 401 {
        return Err(CoreError::InvalidPath(
            "sessão CreatingJ expirada ou revogada; faça login de novo".into(),
        ));
    }
    if status >= 400 {
        return Err(CoreError::InvalidPath(format!(
            "erro ao criar conversa (HTTP {status})"
        )));
    }

    resp.json::<ConversationSummary>()
        .await
        .map_err(|e| CoreError::InvalidPath(format!("JSON inválido ao criar conversa: {e}")))
}

/// Lista projetos da conta CreatingJ (`GET /api/v1/projects`).
pub async fn list_projects(config: &CreatingJConfig) -> Result<Vec<CreatingJProject>, CoreError> {
    let base = validate_base_url(&config.api_base_url)?;
    let token = ensure_token(config)?;
    let client = build_client()?;

    let resp = client
        .get(format!("{base}/api/v1/projects"))
        .bearer_auth(token)
        .send()
        .await
        .map_err(|e| CoreError::InvalidPath(format!("listagem de projetos falhou: {e}")))?;

    let status = resp.status().as_u16();
    if status == 401 {
        return Err(CoreError::InvalidPath(
            "sessão CreatingJ expirada ou revogada; faça login de novo".into(),
        ));
    }
    if status >= 400 {
        return Err(CoreError::InvalidPath(format!(
            "listagem de projetos falhou (HTTP {status})"
        )));
    }

    let parsed: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| CoreError::InvalidPath(format!("JSON inválido em /projects: {e}")))?;

    let mut out = Vec::new();
    for item in extract_value_list(&parsed, &["items", "content", "projects", "data"]) {
        if let Some(id) = item.get("id").and_then(|v| v.as_str()) {
            let name = item
                .get("name")
                .or_else(|| item.get("title"))
                .and_then(|v| v.as_str())
                .map(sanitize_display_text)
                .unwrap_or_else(|| id.to_string());
            out.push(CreatingJProject {
                id: id.to_string(),
                name,
            });
        }
    }
    Ok(out)
}

/// Cria um novo projeto no CreatingJ (`POST /api/v1/projects`).
pub async fn create_project(
    config: &CreatingJConfig,
    name: &str,
) -> Result<CreatingJProject, CoreError> {
    let base = validate_base_url(&config.api_base_url)?;
    let token = ensure_token(config)?;
    let clean = name.trim();
    if clean.is_empty() {
        return Err(CoreError::InvalidPath(
            "informe o nome do projeto CreatingJ".into(),
        ));
    }
    let client = build_client()?;

    let resp = client
        .post(format!("{base}/api/v1/projects"))
        .bearer_auth(token)
        .json(&serde_json::json!({ "name": clean }))
        .send()
        .await
        .map_err(|e| CoreError::InvalidPath(format!("criação do projeto falhou: {e}")))?;

    let status = resp.status().as_u16();
    if status == 401 {
        return Err(CoreError::InvalidPath(
            "sessão CreatingJ expirada ou revogada; faça login de novo".into(),
        ));
    }
    if status >= 400 {
        return Err(CoreError::InvalidPath(format!(
            "criação do projeto falhou (HTTP {status})"
        )));
    }

    let parsed: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| CoreError::InvalidPath(format!("JSON inválido ao criar projeto: {e}")))?;

    let id = parsed
        .get("id")
        .and_then(|v| v.as_str())
        .ok_or_else(|| CoreError::InvalidPath("projeto criado sem id".into()))?
        .to_string();
    let final_name = parsed
        .get("name")
        .and_then(|v| v.as_str())
        .map(sanitize_display_text)
        .unwrap_or_else(|| sanitize_display_text(clean));

    Ok(CreatingJProject {
        id,
        name: final_name,
    })
}

/// Envia uma mensagem em streaming SSE com `assistantMode`, `routingPreference`, `projectId`,
/// anexos de imagem e callback de delta em tempo real + cancelamento.
pub async fn send_message_stream_with_options<F>(
    config: &CreatingJConfig,
    conversation_id: &str,
    prompt: &str,
    options: &SendMessageOptions,
    mut on_delta: F,
    cancel_flag: Option<Arc<AtomicBool>>,
) -> Result<AiReplyResult, CoreError>
where
    F: FnMut(&str, &SseGenerationEvent),
{
    let base = validate_base_url(&config.api_base_url)?;
    let token = ensure_token(config)?;
    let client = build_client()?;

    if options.strict_length && prompt.len() > CREATINGJ_MAX_MESSAGE_BYTES {
        return Err(CoreError::InvalidPath(format!(
            "mensagem com anexos passou do limite do CreatingJ: {} bytes para um teto de {} caracteres por mensagem. Remova um chip, anexe um trecho menor ou encurte a pergunta — nada foi enviado.",
            prompt.len(),
            CREATINGJ_MAX_MESSAGE_BYTES
        )));
    }

    if options.attachments.len() > 4 {
        return Err(CoreError::InvalidPath(
            "limite de 4 imagens por mensagem no CreatingJ; remova um chip de imagem".into(),
        ));
    }

    let safe_prompt = redact_secrets(
        prompt,
        config
            .max_context_bytes
            .clamp(1024, CREATINGJ_MAX_MESSAGE_BYTES),
    );

    let mode = options.assistant_mode.unwrap_or(config.assistant_mode);
    let routing = options
        .routing_preference
        .unwrap_or(config.routing_preference);

    let mut payload = serde_json::json!({
        "content": safe_prompt,
        "assistantMode": mode.as_str(),
        "routingPreference": routing.as_str(),
    });

    if let Some(pid) = options.project_id.as_deref().filter(|s| !s.trim().is_empty()) {
        payload["projectId"] = serde_json::Value::String(pid.trim().to_string());
    }
    if !options.attachments.is_empty() {
        payload["attachments"] = serde_json::to_value(&options.attachments)
            .unwrap_or(serde_json::Value::Array(Vec::new()));
    }

    let mut resp = client
        .post(format!(
            "{base}/api/v1/conversations/{conversation_id}/messages/stream"
        ))
        .bearer_auth(token)
        .header("Accept", "text/event-stream")
        .json(&payload)
        .send()
        .await
        .map_err(|e| CoreError::InvalidPath(format!("erro ao enviar mensagem: {e}")))?;

    let status = resp.status().as_u16();
    if status == 401 {
        return Err(CoreError::InvalidPath(
            "sessão CreatingJ expirada ou revogada; faça login de novo".into(),
        ));
    }
    if status >= 400 {
        let body = resp.text().await.unwrap_or_default();
        let detail = serde_json::from_str::<serde_json::Value>(&body)
            .ok()
            .and_then(|v| {
                v.get("message")
                    .or_else(|| v.get("title"))
                    .and_then(|m| m.as_str())
                    .map(sanitize_display_text)
            });
        return Err(CoreError::InvalidPath(match detail {
            Some(d) => format!("erro no stream CreatingJ (HTTP {status}): {d}"),
            None => format!("erro no stream CreatingJ (HTTP {status})"),
        }));
    }

    let mut partial = String::new();
    let mut raw_non_sse = String::new();
    let mut assembled = String::new();
    let mut generation_id = None;
    let mut prompt_tokens = None;
    let mut completion_tokens = None;
    let mut total_tokens = None;
    let mut model_id = None;
    let mut provider_id = None;

    let mut process_line = |line: &str| -> Result<(), CoreError> {
        let clean = line.trim_end_matches('\r');
        if let Some(json_str) = clean.trim().strip_prefix("data:") {
            let payload_str = json_str.trim();
            if payload_str.is_empty() || payload_str == "[DONE]" {
                return Ok(());
            }
            if let Ok(evt) = serde_json::from_str::<SseGenerationEvent>(payload_str) {
                if !evt.generation_id.is_empty() {
                    generation_id = Some(evt.generation_id.clone());
                }
                if evt.model_id.as_ref().is_some_and(|s| !s.is_empty()) {
                    model_id = evt.model_id.clone();
                }
                if evt.provider_id.as_ref().is_some_and(|s| !s.is_empty()) {
                    provider_id = evt.provider_id.clone();
                }
                if evt.prompt_tokens.is_some() {
                    prompt_tokens = evt.prompt_tokens;
                }
                if evt.completion_tokens.is_some() {
                    completion_tokens = evt.completion_tokens;
                }
                if evt.total_tokens.is_some() {
                    total_tokens = evt.total_tokens;
                }
                if evt.status == "FAILED" {
                    let err = evt
                        .error_code
                        .as_deref()
                        .unwrap_or("falha desconhecida");
                    return Err(CoreError::InvalidPath(format!(
                        "CreatingJ falhou na geração ({err})"
                    )));
                }
                if let Some(err_code) = &evt.error_code {
                    return Err(CoreError::InvalidPath(format!(
                        "geração CreatingJ retornou erro: {err_code}"
                    )));
                }
                if let Some(delta) = &evt.delta
                    && !delta.is_empty()
                {
                    assembled.push_str(delta);
                    on_delta(delta, &evt);
                }
            }
        } else if !clean.trim().is_empty() {
            if !raw_non_sse.is_empty() {
                raw_non_sse.push('\n');
            }
            raw_non_sse.push_str(clean);
        }
        Ok(())
    };

    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|e| CoreError::InvalidPath(format!("erro ao ler stream SSE: {e}")))?
    {
        if cancel_flag
            .as_ref()
            .is_some_and(|flag| flag.load(Ordering::Relaxed))
        {
            return Err(CoreError::InvalidPath("pedido cancelado".into()));
        }
        partial.push_str(&String::from_utf8_lossy(&chunk));
        while let Some(nl) = partial.find('\n') {
            let line = partial[..nl].to_string();
            partial.drain(..=nl);
            process_line(&line)?;
        }
    }

    if !partial.trim().is_empty() {
        process_line(&partial)?;
    }

    if assembled.is_empty() && !raw_non_sse.is_empty()
        && let Ok(evt) = serde_json::from_str::<SseGenerationEvent>(&raw_non_sse)
    {
        if !evt.generation_id.is_empty() {
            generation_id = Some(evt.generation_id.clone());
        }
        if evt.model_id.is_some() {
            model_id = evt.model_id.clone();
        }
        if evt.provider_id.is_some() {
            provider_id = evt.provider_id.clone();
        }
        if evt.total_tokens.is_some() {
            total_tokens = evt.total_tokens;
        }
        if let Some(delta) = &evt.delta {
            assembled.push_str(delta);
            on_delta(delta, &evt);
        }
    }

    Ok(AiReplyResult {
        conversation_id: conversation_id.to_string(),
        content: assembled,
        generation_id,
        prompt_tokens,
        completion_tokens,
        total_tokens,
        model_id,
        provider_id,
    })
}

/// Wrapper de compatibilidade para envio direto em `/api/v1/conversations/{id}/messages/stream`.
pub async fn send_message_stream(
    config: &CreatingJConfig,
    conversation_id: &str,
    prompt: &str,
) -> Result<AiReplyResult, CoreError> {
    send_message_stream_with_options(
        config,
        conversation_id,
        prompt,
        &SendMessageOptions::default(),
        |_, _| {},
        None,
    )
    .await
}

fn percent_encode(input: &str) -> String {
    let mut out = String::with_capacity(input.len() * 2);
    for byte in input.as_bytes() {
        match *byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(*byte as char)
            }
            _ => out.push_str(&format!("%{byte:02X}")),
        }
    }
    out
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%'
            && i + 2 < bytes.len()
            && let Ok(hex) = std::str::from_utf8(&bytes[i + 1..i + 3])
            && let Ok(val) = u8::from_str_radix(hex, 16)
        {
            out.push(val);
            i += 3;
            continue;
        } else if bytes[i] == b'+' {
            out.push(b' ');
            i += 1;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

pub fn parse_query_params(query: &str) -> HashMap<String, String> {
    let clean = query.strip_prefix('?').unwrap_or(query);
    let mut map = HashMap::new();
    for pair in clean.split('&') {
        if let Some((k, v)) = pair.split_once('=')
            && !k.is_empty()
        {
            map.insert(percent_decode(k), percent_decode(v));
        }
    }
    map
}

/// Gera `code_verifier`, `code_challenge` (S256) e `state` aleatórios para PKCE.
pub fn generate_pkce_challenge() -> PkceChallenge {
    let mut verifier_bytes = [0u8; 32];
    rand::rng().fill_bytes(&mut verifier_bytes);
    let code_verifier = URL_SAFE_NO_PAD.encode(verifier_bytes);

    let digest = Sha256::digest(code_verifier.as_bytes());
    let code_challenge = URL_SAFE_NO_PAD.encode(digest);

    let mut state_bytes = [0u8; 24];
    rand::rng().fill_bytes(&mut state_bytes);
    let state = URL_SAFE_NO_PAD.encode(state_bytes);

    PkceChallenge {
        code_verifier,
        code_challenge,
        state,
    }
}

/// Constrói a URL `/auth/pkce` no frontend CreatingJ compatível com o fluxo JetBrains/GrandoJ.
pub fn build_authorize_url(
    web_app_url: &str,
    redirect_uri: &str,
    challenge: &PkceChallenge,
    client_id: &str,
) -> Result<String, CoreError> {
    let clean_web = validate_base_url(web_app_url)?;
    let cid = if client_id.trim().is_empty() {
        DEFAULT_PKCE_CLIENT_ID
    } else {
        client_id.trim()
    };
    let params = [
        ("client_id", cid),
        ("redirect_uri", redirect_uri),
        ("code_challenge", &challenge.code_challenge),
        ("code_challenge_method", "S256"),
        ("state", &challenge.state),
    ]
    .iter()
    .map(|(k, v)| format!("{}={}", percent_encode(k), percent_encode(v)))
    .collect::<Vec<_>>()
    .join("&");

    Ok(format!("{clean_web}/auth/pkce?{params}"))
}

/// Troca o authorization code por tokens (`POST /api/v1/auth/pkce/token`).
pub async fn exchange_pkce_token(
    config: &CreatingJConfig,
    code: &str,
    redirect_uri: &str,
    code_verifier: &str,
) -> Result<TokenPairResponse, CoreError> {
    let base = validate_base_url(&config.api_base_url)?;
    let client = build_client()?;
    let client_id = if config.client_id.trim().is_empty() {
        DEFAULT_PKCE_CLIENT_ID
    } else {
        config.client_id.trim()
    };

    let body = serde_json::json!({
        "code": code,
        "clientId": client_id,
        "redirectUri": redirect_uri,
        "codeVerifier": code_verifier,
    });

    let resp = client
        .post(format!("{base}/api/v1/auth/pkce/token"))
        .json(&body)
        .send()
        .await
        .map_err(|e| CoreError::InvalidPath(format!("erro na troca PKCE: {e}")))?;

    if !resp.status().is_success() {
        return Err(CoreError::InvalidPath(format!(
            "troca PKCE rejeitada (HTTP {})",
            resp.status().as_u16()
        )));
    }

    resp.json::<TokenPairResponse>()
        .await
        .map_err(|e| CoreError::InvalidPath(format!("resposta TokenPair inválida: {e}")))
}

/// Atualiza `accessToken` e `refreshToken` (`POST /api/v1/auth/token/refresh`).
pub async fn refresh_access_token(
    config: &CreatingJConfig,
) -> Result<TokenPairResponse, CoreError> {
    let base = validate_base_url(&config.api_base_url)?;
    let refresh = config.refresh_token.trim();
    if refresh.is_empty() {
        return Err(CoreError::InvalidPath(
            "nenhum refresh token disponível; faça login PKCE primeiro".into(),
        ));
    }

    let client = build_client()?;
    let resp = client
        .post(format!("{base}/api/v1/auth/token/refresh"))
        .json(&serde_json::json!({ "refreshToken": refresh }))
        .send()
        .await
        .map_err(|e| CoreError::InvalidPath(format!("erro ao renovar token: {e}")))?;

    if !resp.status().is_success() {
        return Err(CoreError::InvalidPath(format!(
            "renovação de token rejeitada (HTTP {})",
            resp.status().as_u16()
        )));
    }

    resp.json::<TokenPairResponse>()
        .await
        .map_err(|e| CoreError::InvalidPath(format!("resposta de refresh inválida: {e}")))
}

/// Consulta os dados do usuário autenticado (`GET /api/v1/auth/me`).
pub async fn fetch_current_user(
    config: &CreatingJConfig,
) -> Result<CurrentUserResponse, CoreError> {
    let base = validate_base_url(&config.api_base_url)?;
    let token = ensure_token(config)?;
    let client = build_client()?;

    let resp = client
        .get(format!("{base}/api/v1/auth/me"))
        .bearer_auth(token)
        .send()
        .await
        .map_err(|e| CoreError::InvalidPath(format!("erro ao consultar /auth/me: {e}")))?;

    if !resp.status().is_success() {
        return Err(CoreError::InvalidPath(format!(
            "sessão CreatingJ inválida (HTTP {})",
            resp.status().as_u16()
        )));
    }

    resp.json::<CurrentUserResponse>()
        .await
        .map_err(|e| CoreError::InvalidPath(format!("JSON inválido em /auth/me: {e}")))
}

async fn await_pkce_callback(
    listener: TcpListener,
    expected_state: String,
    timeout_secs: u64,
) -> Result<String, CoreError> {
    tokio::time::timeout(Duration::from_secs(timeout_secs.max(10)), async move {
        loop {
            let (mut socket, _) = listener
                .accept()
                .await
                .map_err(|e| CoreError::InvalidPath(format!("erro no callback loopback: {e}")))?;
            let mut buf = [0u8; 4096];
            let n = socket.read(&mut buf).await.unwrap_or(0);
            let req = String::from_utf8_lossy(&buf[..n]);
            let first_line = req.lines().next().unwrap_or("");
            let path = first_line.split_whitespace().nth(1).unwrap_or("/");

            if !path.starts_with("/callback") {
                let body = "<html><body><h3>Callback PKCE GrandoJ-IDEA ativo</h3></body></html>";
                let resp = format!(
                    "HTTP/1.1 404 Not Found\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    body.len(),
                    body
                );
                let _ = socket.write_all(resp.as_bytes()).await;
                continue;
            }

            let query = path.split_once('?').map(|(_, q)| q).unwrap_or("");
            let params = parse_query_params(query);
            let state = params.get("state").map(String::as_str).unwrap_or("");
            let error = params.get("error").map(String::as_str).unwrap_or("");
            let code = params.get("code").map(String::as_str).unwrap_or("");

            if state != expected_state {
                let body = "<html><body><h2>Falha na validação OAuth</h2><p>Estado PKCE inválido. Reinicie o login no GrandoJ-IDEA.</p></body></html>";
                let resp = format!(
                    "HTTP/1.1 400 Bad Request\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    body.len(),
                    body
                );
                let _ = socket.write_all(resp.as_bytes()).await;
                return Err(CoreError::InvalidPath(
                    "estado PKCE inválido no callback local".into(),
                ));
            }

            if !error.is_empty() {
                let body = "<html><body><h2>Autorização cancelada</h2><p>Você pode fechar esta aba e tentar novamente.</p></body></html>";
                let resp = format!(
                    "HTTP/1.1 400 Bad Request\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    body.len(),
                    body
                );
                let _ = socket.write_all(resp.as_bytes()).await;
                return Err(CoreError::InvalidPath(format!(
                    "autorização CreatingJ recusada: {error}"
                )));
            }

            if code.is_empty() {
                let body = "<html><body><h2>Código ausente</h2><p>O callback não trouxe um authorization code válido.</p></body></html>";
                let resp = format!(
                    "HTTP/1.1 400 Bad Request\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    body.len(),
                    body
                );
                let _ = socket.write_all(resp.as_bytes()).await;
                return Err(CoreError::InvalidPath(
                    "authorization code ausente no callback PKCE".into(),
                ));
            }

            let body = "<html><body style=\"font-family:sans-serif;background:#1e1f22;color:#dfe1e5;padding:32px\"><h2>GrandoJ-IDEA conectado ao CreatingJ!</h2><p>Autenticação concluída com sucesso. Você já pode fechar esta janela e voltar para a IDE.</p></body></html>";
            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                body.len(),
                body
            );
            let _ = socket.write_all(resp.as_bytes()).await;
            return Ok(code.to_string());
        }
    })
    .await
    .map_err(|_| CoreError::InvalidPath("tempo esgotado aguardando login PKCE no navegador".into()))?
}

fn open_browser_url(url: &str) {
    #[cfg(target_os = "linux")]
    let _ = std::process::Command::new("xdg-open").arg(url).spawn();
    #[cfg(target_os = "macos")]
    let _ = std::process::Command::new("open").arg(url).spawn();
    #[cfg(target_os = "windows")]
    let _ = std::process::Command::new("cmd")
        .args(["/C", "start", "", url])
        .spawn();
}

/// Inicia servidor loopback `127.0.0.1:0`, abre o navegador na URL PKCE do CreatingJ e troca o código por tokens.
pub async fn login_pkce_interactive(
    config: &CreatingJConfig,
    timeout_secs: u64,
) -> Result<(String, TokenPairResponse), CoreError> {
    let challenge = generate_pkce_challenge();
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|e| CoreError::InvalidPath(format!("erro ao abrir loopback PKCE: {e}")))?;
    let port = listener
        .local_addr()
        .map_err(|e| CoreError::InvalidPath(format!("erro ao ler porta loopback: {e}")))?
        .port();
    let redirect_uri = format!("http://127.0.0.1:{port}/callback");
    let authorize_url = build_authorize_url(
        &config.web_app_url,
        &redirect_uri,
        &challenge,
        &config.client_id,
    )?;

    open_browser_url(&authorize_url);
    let code = await_pkce_callback(listener, challenge.state, timeout_secs).await?;
    let pair = exchange_pkce_token(config, &code, &redirect_uri, &challenge.code_verifier).await?;
    Ok((authorize_url, pair))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn validates_https_requirement_outside_localhost() {
        assert_eq!(
            CreatingJConfig::default().api_base_url,
            DEFAULT_CREATINGJ_API_URL
        );
        assert!(validate_base_url("http://127.0.0.1:8080/").is_ok());
        assert!(validate_base_url("https://api-creatingj.jgnx.com.br").is_ok());
        assert!(validate_base_url("http://api.creatingj.dev").is_err());
    }

    #[test]
    fn redacts_secrets_and_parses_sse_deltas() {
        let safe = redact_secrets("API_KEY=abc123\nfn main() {}\n", 4096);
        assert!(!safe.contains("abc123"));
        assert!(safe.contains("[REDACTED]"));

        let sse = "data: {\"generationId\":\"g1\",\"status\":\"STREAMING\",\"delta\":\"Olá \"}\n\ndata: {\"generationId\":\"g1\",\"status\":\"COMPLETED\",\"delta\":\"mundo!\",\"totalTokens\":42,\"modelId\":\"qwen3\",\"providerId\":\"groq\"}\n";
        let events = parse_sse_events(sse);
        assert_eq!(events.len(), 2);
        assert_eq!(events[1].total_tokens, Some(42));
        assert_eq!(events[1].model_id.as_deref(), Some("qwen3"));
    }

    #[test]
    fn consent_and_project_association_track_instance() {
        let mut cfg = CreatingJConfig::default();
        assert!(!cfg.has_consent());
        cfg.register_consent();
        assert!(cfg.has_consent());

        cfg.associate_project(
            "/tmp/myproj".into(),
            Some(CreatingJProject {
                id: "p1".into(),
                name: "My Proj".into(),
            }),
        );
        assert_eq!(cfg.project_for("/tmp/myproj").map(|p| p.id.as_str()), Some("p1"));
        cfg.associate_project("/tmp/myproj".into(), None);
        assert!(cfg.project_for("/tmp/myproj").is_none());
    }

    #[test]
    fn enforces_strict_agent_command_allowlist() {
        assert!(agent::tokenize_command("cargo test && rm -rf /").is_err());
        assert!(agent::tokenize_command("echo $(whoami)").is_err());

        let cargo_ok = agent::tokenize_command("cargo test --workspace").unwrap();
        assert!(agent::is_command_allowed(&cargo_ok).is_ok());

        let git_ok = agent::tokenize_command("git status").unwrap();
        assert!(agent::is_command_allowed(&git_ok).is_ok());

        let git_push = agent::tokenize_command("git push origin main").unwrap();
        assert!(agent::is_command_allowed(&git_push).is_err());

        let rm_cmd = agent::tokenize_command("rm -rf .").unwrap();
        assert!(agent::is_command_allowed(&rm_cmd).is_err());

        let cj_cli =
            agent::tokenize_command("creatingj browser snapshot https://example.com --screenshot --json")
                .unwrap();
        assert!(agent::is_command_allowed(&cj_cli).is_ok());
    }

    #[test]
    fn strips_png_metadata_and_reads_dimensions() {
        // Minimal PNG: header + 2x3 IHDR + tEXt chunk + IEND
        let mut png = Vec::new();
        png.extend_from_slice(b"\x89PNG\r\n\x1a\n");
        let mut ihdr = Vec::new();
        ihdr.extend_from_slice(&2u32.to_be_bytes());
        ihdr.extend_from_slice(&3u32.to_be_bytes());
        ihdr.extend_from_slice(&[8, 6, 0, 0, 0]);
        png.extend_from_slice(&(ihdr.len() as u32).to_be_bytes());
        png.extend_from_slice(b"IHDR");
        png.extend_from_slice(&ihdr);
        png.extend_from_slice(&0u32.to_be_bytes());

        let text_payload = b"Comment\x00secret-exif";
        png.extend_from_slice(&(text_payload.len() as u32).to_be_bytes());
        png.extend_from_slice(b"tEXt");
        png.extend_from_slice(text_payload);
        png.extend_from_slice(&0u32.to_be_bytes());

        png.extend_from_slice(&0u32.to_be_bytes());
        png.extend_from_slice(b"IEND");
        png.extend_from_slice(&0u32.to_be_bytes());

        let stripped = attachments::strip_image_metadata("image/png", &png);
        assert!(stripped.len() < png.len());
        assert_eq!(
            attachments::image_dimensions("image/png", &stripped),
            (Some(2), Some(3))
        );
    }

    #[tokio::test]
    async fn local_executor_blocks_untrusted_and_secrets_and_write_file() {
        let tmp = std::env::temp_dir().join(format!(
            "grandoj_ai_agent_test_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&tmp).unwrap();
        fs::write(tmp.join("main.rs"), "fn main() { println!(\"hello\"); }\n").unwrap();
        fs::write(tmp.join(".env"), "API_KEY=topsecret\n").unwrap();

        let write_prop = agent::normalize_proposal(&serde_json::json!({
            "toolName": "WRITE_FILE",
            "targetPath": "main.rs",
            "rationale": "Atualizar main"
        }));
        let untrusted_res = agent::execute_proposal_local(&tmp, false, &write_prop)
            .await
            .unwrap();
        assert!(!untrusted_res.ok);
        assert!(untrusted_res.evidence.contains("não confiável"));

        let write_res = agent::execute_proposal_local(&tmp, true, &write_prop)
            .await
            .unwrap();
        assert!(!write_res.ok);
        assert!(write_res.evidence.contains("WRITE_FILE sem conteúdo"));

        let secret_read = agent::normalize_proposal(&serde_json::json!({
            "toolName": "READ_FILE",
            "targetPath": ".env"
        }));
        let secret_res = agent::execute_proposal_local(&tmp, true, &secret_read)
            .await
            .unwrap();
        assert!(!secret_res.ok);
        assert!(secret_res.evidence.contains("segredo recusado"));

        let valid_read = agent::normalize_proposal(&serde_json::json!({
            "toolName": "READ_FILE",
            "targetPath": "main.rs"
        }));
        let read_res = agent::execute_proposal_local(&tmp, true, &valid_read)
            .await
            .unwrap();
        assert!(read_res.ok);
        assert!(read_res.evidence.contains("fn main"));

        let _ = fs::remove_dir_all(&tmp);
    }

    #[tokio::test]
    async fn communicates_with_mock_creatingj_full_contract() {
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");

        tokio::spawn(async move {
            for _ in 0..8 {
                if let Ok((mut socket, _)) = listener.accept().await {
                    let mut buf = [0u8; 4096];
                    let n = socket.read(&mut buf).await.unwrap_or(0);
                    let req = String::from_utf8_lossy(&buf[..n]);
                    let (content_type, body) = if req.contains("/api/v1/system/status") {
                        (
                            "application/json",
                            r#"{"service":"creatingj-backend","apiVersion":"v1","status":"UP","timestamp":"2027-01-01T00:00:00Z"}"#.to_string(),
                        )
                    } else if req.contains("/api/v1/auth/login") {
                        (
                            "application/json",
                            r#"{"accessToken":"jwt-login-1","email":"joao@creatingj.dev","expiresAt":"2028-01-01T00:00:00Z"}"#.to_string(),
                        )
                    } else if req.contains("/api/v1/usage/me") {
                        (
                            "application/json",
                            r#"{"usedTokens":1200,"remainingTokens":8800,"usedRequests":5,"remainingRequests":95,"recentRecords":[{}]}"#.to_string(),
                        )
                    } else if req.contains("/api/v1/projects/p1/agent/runs") {
                        (
                            "application/json",
                            r#"{"id":"run-1","status":"PENDING","summary":"Plano gerado","proposals":[{"id":"prop-2","toolName":"RUN_COMMAND","commandText":"cargo test","stepIndex":2,"rationale":"Rodar testes"},{"id":"prop-1","toolName":"READ_FILE","targetPath":"README.md","stepIndex":1,"rationale":"Ler README"}]}"#.to_string(),
                        )
                    } else if req.contains("/api/v1/projects") {
                        (
                            "application/json",
                            r#"{"items":[{"id":"p1","name":"GrandoJ-IDEA"}]}"#.to_string(),
                        )
                    } else if req.contains("/api/v1/conversations/conv-1/messages/stream") {
                        (
                            "text/event-stream",
                            "data: {\"generationId\":\"gen-1\",\"status\":\"STREAMING\",\"delta\":\"Código \",\"modelId\":\"qwen3\"}\n\ndata: {\"generationId\":\"gen-1\",\"status\":\"COMPLETED\",\"delta\":\"OK\",\"totalTokens\":15,\"providerId\":\"groq\"}\n".to_string(),
                        )
                    } else if req.contains("/api/v1/conversations/conv-1") {
                        (
                            "application/json",
                            r#"{"conversation":{"id":"conv-1","title":"Chat 1"},"messages":[{"role":"USER","content":"oi"},{"role":"ASSISTANT","content":"olá"}]}"#.to_string(),
                        )
                    } else {
                        ("application/json", "{}".to_string())
                    };
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                        body.len(),
                        body
                    );
                    let _ = socket.write_all(resp.as_bytes()).await;
                }
            }
        });

        let mut cfg = CreatingJConfig {
            api_base_url: format!("http://{addr}"),
            ..Default::default()
        };

        let login = login_with_password(&cfg, "joao@creatingj.dev", "secret123")
            .await
            .expect("login");
        assert_eq!(login.access_token, "jwt-login-1");
        cfg.access_token = login.access_token;

        let usage = fetch_usage(&cfg).await.expect("usage");
        assert!(usage.summary_line.contains("usados 1200"));

        let projects = list_projects(&cfg).await.expect("projects");
        assert_eq!(projects.len(), 1);

        let history = get_conversation_history(&cfg, "conv-1")
            .await
            .expect("history");
        assert_eq!(history.messages.len(), 2);

        let run = agent::create_agent_run(
            &cfg,
            "p1",
            &agent::AgentRunRequest {
                goal: "Verificar testes".into(),
                workspace_files: vec![],
                include_project_rag: true,
                rag_top_k: 5,
            },
        )
        .await
        .expect("agent run");
        assert_eq!(run.proposals.len(), 2);
        assert_eq!(run.proposals[0].step_index, Some(1));
        assert_eq!(run.proposals[1].step_index, Some(2));

        let mut deltas = Vec::new();
        let reply = send_message_stream_with_options(
            &cfg,
            "conv-1",
            "Explique fn main",
            &SendMessageOptions {
                project_id: Some("p1".into()),
                assistant_mode: Some(AssistantMode::Architect),
                routing_preference: Some(RoutingPreference::Quality),
                ..Default::default()
            },
            |delta, _| deltas.push(delta.to_string()),
            None,
        )
        .await
        .expect("stream");
        assert_eq!(deltas.concat(), "Código OK");
        assert_eq!(reply.model_id.as_deref(), Some("qwen3"));
        assert_eq!(reply.provider_id.as_deref(), Some("groq"));
        assert_eq!(reply.total_tokens, Some(15));
    }

    #[tokio::test]
    async fn exchanges_pkce_code_via_loopback_and_refreshes_token() {
        let api_listener = TcpListener::bind("127.0.0.1:0").await.expect("bind api");
        let api_addr = api_listener.local_addr().expect("api addr");

        tokio::spawn(async move {
            for _ in 0..2 {
                if let Ok((mut socket, _)) = api_listener.accept().await {
                    let mut buf = [0u8; 4096];
                    let n = socket.read(&mut buf).await.unwrap_or(0);
                    let req = String::from_utf8_lossy(&buf[..n]);
                    let body = if req.contains("/api/v1/auth/pkce/token") {
                        r#"{"accessToken":"jwt-pkce-1","tokenType":"Bearer","accessTokenExpiresAt":"2027-01-01T01:00:00Z","refreshToken":"ref-1","refreshTokenExpiresAt":"2027-02-01T00:00:00Z","userId":"u1","email":"joao@creatingj.dev","roles":["USER"]}"#
                    } else {
                        r#"{"accessToken":"jwt-pkce-2","tokenType":"Bearer","accessTokenExpiresAt":"2027-01-01T02:00:00Z","refreshToken":"ref-2","refreshTokenExpiresAt":"2027-02-01T00:00:00Z","userId":"u1","email":"joao@creatingj.dev","roles":["USER"]}"#
                    };
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                        body.len(),
                        body
                    );
                    let _ = socket.write_all(resp.as_bytes()).await;
                }
            }
        });

        let cb_listener = TcpListener::bind("127.0.0.1:0").await.expect("bind cb");
        let cb_addr = cb_listener.local_addr().expect("cb addr");
        let pkce = generate_pkce_challenge();
        let expected_state = pkce.state.clone();

        let cb_handle = tokio::spawn(async move {
            await_pkce_callback(cb_listener, expected_state, 10).await
        });

        let client = Client::new();
        let cb_resp = client
            .get(format!(
                "http://{cb_addr}/callback?code=auth-code-99&state={}",
                pkce.state
            ))
            .send()
            .await
            .expect("send callback");
        assert_eq!(cb_resp.status().as_u16(), 200);

        let code = cb_handle.await.expect("join").expect("code");
        assert_eq!(code, "auth-code-99");

        let mut cfg = CreatingJConfig {
            api_base_url: format!("http://{api_addr}"),
            ..Default::default()
        };
        let pair = exchange_pkce_token(
            &cfg,
            &code,
            &format!("http://{cb_addr}/callback"),
            &pkce.code_verifier,
        )
        .await
        .expect("exchange");
        assert_eq!(pair.access_token, "jwt-pkce-1");
        assert_eq!(pair.email, "joao@creatingj.dev");

        cfg.access_token = pair.access_token;
        cfg.refresh_token = pair.refresh_token;
        let refreshed = refresh_access_token(&cfg).await.expect("refresh");
        assert_eq!(refreshed.access_token, "jwt-pkce-2");
        assert_eq!(refreshed.refresh_token, "ref-2");
    }
}
