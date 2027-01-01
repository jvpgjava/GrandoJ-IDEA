use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use grandoj_core::CoreError;
use rand::Rng;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

pub const DEFAULT_PKCE_CLIENT_ID: &str = "creatingj-jetbrains";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct CreatingJConfig {
    pub api_base_url: String,
    pub web_app_url: String,
    pub access_token: String,
    pub refresh_token: String,
    pub user_email: Option<String>,
    pub client_id: String,
    pub max_context_bytes: usize,
}

impl Default for CreatingJConfig {
    fn default() -> Self {
        Self {
            api_base_url: "http://127.0.0.1:8080".to_string(),
            web_app_url: "http://localhost:4200".to_string(),
            access_token: String::new(),
            refresh_token: String::new(),
            user_email: None,
            client_id: DEFAULT_PKCE_CLIENT_ID.to_string(),
            max_context_bytes: 65_536,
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
    pub token_type: String,
    pub access_token_expires_at: String,
    pub refresh_token: String,
    pub refresh_token_expires_at: String,
    pub user_id: String,
    pub email: String,
    pub roles: Vec<String>,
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
pub struct ConversationSummary {
    pub id: String,
    pub title: String,
    pub model_id: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversationsPageResponse {
    pub items: Vec<ConversationSummary>,
    pub page: usize,
    pub size: usize,
    pub total_elements: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SseGenerationEvent {
    pub generation_id: String,
    pub status: String,
    pub delta: Option<String>,
    pub assistant_message_id: Option<String>,
    pub total_tokens: Option<u32>,
    pub error_code: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AiReplyResult {
    pub conversation_id: String,
    pub content: String,
    pub generation_id: Option<String>,
    pub total_tokens: Option<u32>,
}

/// Valida a URL base do servidor CreatingJ (HTTPS obrigatório fora de loopback local).
pub fn validate_base_url(raw: &str) -> Result<String, CoreError> {
    let trimmed = raw.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return Err(CoreError::InvalidPath("URL da API CreatingJ vazia".into()));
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

/// Remove possíveis segredos de trechos antes do envio para a IA do CreatingJ.
pub fn redact_secrets(input: &str, max_bytes: usize) -> String {
    let mut out = Vec::new();
    for line in input.lines() {
        let lower = line.to_ascii_lowercase();
        if (lower.contains("secret")
            || lower.contains("token")
            || lower.contains("password")
            || lower.contains("api_key"))
            && line.contains('=')
        {
            if let Some((left, _)) = line.split_once('=') {
                out.push(format!("{left}=[REDACTED]"));
                continue;
            }
        }
        out.push(line.to_string());
    }

    let joined = out.join("\n");
    if joined.len() > max_bytes {
        joined.chars().take(max_bytes).collect()
    } else {
        joined
    }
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
        .timeout(Duration::from_secs(60))
        .build()
        .map_err(|e| CoreError::InvalidPath(format!("erro HTTP client CreatingJ: {e}")))
}

fn ensure_token(config: &CreatingJConfig) -> Result<&str, CoreError> {
    let token = config.access_token.trim();
    if token.is_empty() {
        return Err(CoreError::InvalidPath(
            "informe o Access Token do CreatingJ antes de enviar mensagens".into(),
        ));
    }
    Ok(token)
}

/// Consulta `GET /api/v1/system/status`.
pub async fn check_system_status(config: &CreatingJConfig) -> Result<SystemStatusResponse, CoreError> {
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

    if !resp.status().is_success() {
        return Err(CoreError::InvalidPath(format!(
            "erro ao listar conversas (HTTP {})",
            resp.status().as_u16()
        )));
    }

    let page: ConversationsPageResponse = resp
        .json()
        .await
        .map_err(|e| CoreError::InvalidPath(format!("JSON inválido em conversas: {e}")))?;
    Ok(page.items)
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

    let body = serde_json::json!({
        "title": title,
        "modelId": model_id,
    });

    let resp = client
        .post(format!("{base}/api/v1/conversations"))
        .bearer_auth(token)
        .json(&body)
        .send()
        .await
        .map_err(|e| CoreError::InvalidPath(format!("erro ao criar conversa: {e}")))?;

    if !resp.status().is_success() {
        return Err(CoreError::InvalidPath(format!(
            "erro ao criar conversa (HTTP {})",
            resp.status().as_u16()
        )));
    }

    resp.json::<ConversationSummary>()
        .await
        .map_err(|e| CoreError::InvalidPath(format!("JSON inválido ao criar conversa: {e}")))
}

/// Envia uma mensagem para `/api/v1/conversations/{id}/messages/stream` e consolida o stream SSE.
pub async fn send_message_stream(
    config: &CreatingJConfig,
    conversation_id: &str,
    prompt: &str,
) -> Result<AiReplyResult, CoreError> {
    let base = validate_base_url(&config.api_base_url)?;
    let token = ensure_token(config)?;
    let client = build_client()?;

    let safe_prompt = redact_secrets(prompt, config.max_context_bytes.max(1024));
    let resp = client
        .post(format!("{base}/api/v1/conversations/{conversation_id}/messages/stream"))
        .bearer_auth(token)
        .header("Accept", "text/event-stream")
        .json(&serde_json::json!({ "content": safe_prompt }))
        .send()
        .await
        .map_err(|e| CoreError::InvalidPath(format!("erro ao enviar mensagem: {e}")))?;

    if !resp.status().is_success() {
        return Err(CoreError::InvalidPath(format!(
            "erro no stream CreatingJ (HTTP {})",
            resp.status().as_u16()
        )));
    }

    let raw = resp
        .text()
        .await
        .map_err(|e| CoreError::InvalidPath(format!("erro ao ler stream SSE: {e}")))?;

    let events = parse_sse_events(&raw);
    let mut assembled = String::new();
    let mut generation_id = None;
    let mut total_tokens = None;

    for evt in events {
        generation_id = Some(evt.generation_id);
        if let Some(delta) = evt.delta {
            assembled.push_str(&delta);
        }
        if evt.total_tokens.is_some() {
            total_tokens = evt.total_tokens;
        }
        if let Some(err_code) = evt.error_code {
            return Err(CoreError::InvalidPath(format!(
                "geração CreatingJ retornou erro: {err_code}"
            )));
        }
    }

    Ok(AiReplyResult {
        conversation_id: conversation_id.to_string(),
        content: assembled,
        generation_id,
        total_tokens,
    })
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
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(val) = u8::from_str_radix(hex, 16) {
                    out.push(val);
                    i += 3;
                    continue;
                }
            }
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
        if let Some((k, v)) = pair.split_once('=') {
            if !k.is_empty() {
                map.insert(percent_decode(k), percent_decode(v));
            }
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
pub async fn refresh_access_token(config: &CreatingJConfig) -> Result<TokenPairResponse, CoreError> {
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
pub async fn fetch_current_user(config: &CreatingJConfig) -> Result<CurrentUserResponse, CoreError> {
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
    let _ = std::process::Command::new("cmd").args(["/C", "start", "", url]).spawn();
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

    #[test]
    fn validates_https_requirement_outside_localhost() {
        assert!(validate_base_url("http://127.0.0.1:8080/").is_ok());
        assert!(validate_base_url("https://api.creatingj.dev").is_ok());
        assert!(validate_base_url("http://api.creatingj.dev").is_err());
    }

    #[test]
    fn redacts_secrets_and_parses_sse_deltas() {
        let safe = redact_secrets("API_KEY=abc123\nfn main() {}\n", 4096);
        assert!(!safe.contains("abc123"));
        assert!(safe.contains("[REDACTED]"));

        let sse = "data: {\"generationId\":\"g1\",\"status\":\"STREAMING\",\"delta\":\"Olá \"}\n\ndata: {\"generationId\":\"g1\",\"status\":\"COMPLETED\",\"delta\":\"mundo!\",\"totalTokens\":42}\n";
        let events = parse_sse_events(sse);
        assert_eq!(events.len(), 2);
        assert_eq!(events[1].total_tokens, Some(42));
    }

    #[test]
    fn generates_valid_pkce_s256_challenge_and_authorize_url() {
        let pkce = generate_pkce_challenge();
        assert!(pkce.code_verifier.len() >= 40);
        assert_ne!(pkce.code_verifier, pkce.code_challenge);
        assert!(!pkce.state.is_empty());

        let url = build_authorize_url(
            "https://app.creatingj.dev/",
            "http://127.0.0.1:43210/callback",
            &pkce,
            DEFAULT_PKCE_CLIENT_ID,
        )
        .expect("authorize url");
        assert!(url.starts_with("https://app.creatingj.dev/auth/pkce?"));
        assert!(url.contains("client_id=creatingj-jetbrains"));
        assert!(url.contains("code_challenge_method=S256"));
        assert!(url.contains("redirect_uri=http%3A%2F%2F127.0.0.1%3A43210%2Fcallback"));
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

    #[tokio::test]
    async fn communicates_with_mock_creatingj_api() {
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");

        tokio::spawn(async move {
            for _ in 0..2 {
                if let Ok((mut socket, _)) = listener.accept().await {
                    let mut buf = [0u8; 2048];
                    let n = socket.read(&mut buf).await.unwrap_or(0);
                    let req = String::from_utf8_lossy(&buf[..n]);
                    let (content_type, body) = if req.contains("/api/v1/system/status") {
                        (
                            "application/json",
                            r#"{"service":"creatingj-backend","apiVersion":"v1","status":"UP","timestamp":"2027-01-01T00:00:00Z"}"#.to_string(),
                        )
                    } else {
                        (
                            "text/event-stream",
                            "data: {\"generationId\":\"gen-1\",\"status\":\"STREAMING\",\"delta\":\"Código OK\"}\n\ndata: {\"generationId\":\"gen-1\",\"status\":\"COMPLETED\",\"totalTokens\":15}\n".to_string(),
                        )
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

        let cfg = CreatingJConfig {
            api_base_url: format!("http://{addr}"),
            access_token: "test-jwt-token".into(),
            ..Default::default()
        };

        let status = check_system_status(&cfg).await.expect("status");
        assert_eq!(status.status, "UP");

        let reply = send_message_stream(&cfg, "conv-1", "Explique fn main")
            .await
            .expect("stream");
        assert_eq!(reply.content, "Código OK");
        assert_eq!(reply.total_tokens, Some(15));
    }
}
