use grandoj_core::CoreError;
use reqwest::Method;
use reqwest::header::{HeaderMap, HeaderName, HeaderValue};
use serde::{Deserialize, Serialize};
use std::str::FromStr;
use std::time::{Duration, Instant};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct HttpHeaderPair {
    pub name: String,
    pub value: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct HttpRequestSpec {
    pub name: String,
    pub method: String,
    pub url: String,
    pub headers: Vec<HttpHeaderPair>,
    pub body: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct HttpResponsePayload {
    pub status: u16,
    pub status_text: String,
    pub duration_ms: u64,
    pub headers: Vec<HttpHeaderPair>,
    pub body: String,
    pub is_json: bool,
}

/// Faz o parse de arquivos `.http` (blocos separados por `###`).
pub fn parse_http_requests(source: &str) -> Vec<HttpRequestSpec> {
    let mut blocks: Vec<(Option<String>, Vec<&str>)> = Vec::new();
    let mut current_title: Option<String> = None;
    let mut current_lines: Vec<&str> = Vec::new();

    for line in source.lines() {
        let trimmed = line.trim();
        if let Some(after_hashes) = trimmed.strip_prefix("###") {
            if !current_lines.is_empty() || current_title.is_some() {
                blocks.push((current_title.take(), std::mem::take(&mut current_lines)));
            }
            let title = after_hashes.trim();
            current_title = if title.is_empty() {
                None
            } else {
                Some(title.to_string())
            };
        } else {
            current_lines.push(line);
        }
    }
    if !current_lines.is_empty() || current_title.is_some() {
        blocks.push((current_title, current_lines));
    }

    let mut requests = Vec::new();
    for (idx, (title, block_lines)) in blocks.into_iter().enumerate() {
        let mut name = title.unwrap_or_else(|| format!("Request {}", idx + 1));
        let mut lines = block_lines.into_iter();

        let mut first_request_line: Option<String> = None;
        for line in lines.by_ref() {
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            if let Some(comment) = trimmed.strip_prefix('#').or_else(|| trimmed.strip_prefix("//")) {
                let label = comment.trim();
                if !label.is_empty() {
                    name = label.to_string();
                }
                continue;
            }
            first_request_line = Some(trimmed.to_string());
            break;
        }

        let Some(req_line) = first_request_line else {
            continue;
        };
        let mut parts = req_line.splitn(2, char::is_whitespace);
        let method = parts.next().unwrap_or("GET").trim().to_uppercase();
        let url = parts.next().unwrap_or("").trim().to_string();
        if url.is_empty() {
            continue;
        }

        let mut headers = Vec::new();
        let mut body_lines = Vec::new();
        let mut in_body = false;

        for line in lines {
            if !in_body {
                if line.trim().is_empty() {
                    in_body = true;
                    continue;
                }
                if let Some((k, v)) = line.split_once(':') {
                    headers.push(HttpHeaderPair {
                        name: k.trim().to_string(),
                        value: v.trim().to_string(),
                    });
                }
            } else {
                body_lines.push(line);
            }
        }

        requests.push(HttpRequestSpec {
            name,
            method,
            url,
            headers,
            body: body_lines.join("\n").trim().to_string(),
        });
    }

    requests
}

/// Executa uma requisição HTTP assíncrona com timeout e formatação automática de JSON.
pub async fn execute_request(
    spec: &HttpRequestSpec,
    timeout_secs: u64,
) -> Result<HttpResponsePayload, CoreError> {
    let url = spec.url.trim();
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err(CoreError::InvalidPath(format!(
            "URL inválida (use http:// ou https://): {url}"
        )));
    }

    let method = Method::from_str(spec.method.trim().to_uppercase().as_str())
        .map_err(|e| CoreError::InvalidPath(format!("método HTTP inválido: {e}")))?;

    let mut header_map = HeaderMap::new();
    for h in &spec.headers {
        let name = HeaderName::from_str(h.name.trim())
            .map_err(|e| CoreError::InvalidPath(format!("header inválido '{}': {e}", h.name)))?;
        let val = HeaderValue::from_str(h.value.trim())
            .map_err(|e| CoreError::InvalidPath(format!("valor inválido para '{}': {e}", h.name)))?;
        header_map.insert(name, val);
    }

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(timeout_secs.clamp(1, 60)))
        .build()
        .map_err(|e| CoreError::InvalidPath(format!("falha ao inicializar cliente HTTP: {e}")))?;

    let started = Instant::now();
    let mut builder = client.request(method, url).headers(header_map);
    if !spec.body.is_empty() {
        builder = builder.body(spec.body.clone());
    }

    let resp = builder
        .send()
        .await
        .map_err(|e| CoreError::InvalidPath(format!("erro na requisição HTTP: {e}")))?;

    let status = resp.status();
    let status_code = status.as_u16();
    let status_text = status.canonical_reason().unwrap_or("").to_string();

    let resp_headers: Vec<HttpHeaderPair> = resp
        .headers()
        .iter()
        .map(|(k, v)| HttpHeaderPair {
            name: k.to_string(),
            value: v.to_str().unwrap_or("<binário>").to_string(),
        })
        .collect();

    let raw_body = resp
        .text()
        .await
        .map_err(|e| CoreError::InvalidPath(format!("erro ao ler corpo da resposta: {e}")))?;

    let duration_ms = started.elapsed().as_millis() as u64;
    let (body, is_json) = match serde_json::from_str::<serde_json::Value>(&raw_body) {
        Ok(val) => (
            serde_json::to_string_pretty(&val).unwrap_or(raw_body),
            true,
        ),
        Err(_) => (raw_body, false),
    };

    Ok(HttpResponsePayload {
        status: status_code,
        status_text,
        duration_ms,
        headers: resp_headers,
        body,
        is_json,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    #[test]
    fn parses_multiple_http_file_blocks() {
        let src = r#"
### Health check
GET http://localhost:8080/health
Accept: application/json

### Create item
POST http://localhost:8080/items
Content-Type: application/json

{"name": "GrandoJ"}
"#;
        let parsed = parse_http_requests(src);
        assert_eq!(parsed.len(), 2);
        assert_eq!(parsed[0].method, "GET");
        assert_eq!(parsed[0].url, "http://localhost:8080/health");
        assert_eq!(parsed[1].method, "POST");
        assert_eq!(parsed[1].headers.len(), 1);
        assert!(parsed[1].body.contains("GrandoJ"));
    }

    #[tokio::test]
    async fn executes_http_request_against_local_server() {
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");

        tokio::spawn(async move {
            if let Ok((mut socket, _)) = listener.accept().await {
                let mut buf = [0u8; 1024];
                let _ = socket.read(&mut buf).await;
                let body = r#"{"ok":true,"ide":"GrandoJ-IDEA"}"#;
                let resp = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    body.len(),
                    body
                );
                let _ = socket.write_all(resp.as_bytes()).await;
            }
        });

        let spec = HttpRequestSpec {
            name: "Local test".into(),
            method: "GET".into(),
            url: format!("http://{addr}/ping"),
            headers: vec![],
            body: String::new(),
        };

        let res = execute_request(&spec, 5).await.expect("http request");
        assert_eq!(res.status, 200);
        assert!(res.is_json);
        assert!(res.body.contains("GrandoJ-IDEA"));
    }
}
