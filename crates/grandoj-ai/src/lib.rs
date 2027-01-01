use grandoj_core::CoreError;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use std::time::Duration;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct CreatingJConfig {
    pub api_base_url: String,
    pub web_app_url: String,
    pub access_token: String,
    pub max_context_bytes: usize,
}

impl Default for CreatingJConfig {
    fn default() -> Self {
        Self {
            api_base_url: "http://127.0.0.1:8080".to_string(),
            web_app_url: "http://localhost:4200".to_string(),
            access_token: String::new(),
            max_context_bytes: 65_536,
        }
    }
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

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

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
