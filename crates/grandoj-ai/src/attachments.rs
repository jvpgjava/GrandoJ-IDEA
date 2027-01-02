use crate::agent::is_secret_path;
use crate::sanitize_display_text;
use base64::{engine::general_purpose::STANDARD as BASE64_STANDARD, Engine as _};
use grandoj_core::CoreError;
use serde::{Deserialize, Serialize};
use std::fs::{self, File};
use std::io::Read;
use std::path::{Component, Path, PathBuf};
use std::process::Command;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AttachmentKind {
    Text,
    Image,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AttachmentLimits {
    pub max_files: usize,
    pub max_images: usize,
    pub max_text_file_bytes: usize,
    pub max_total_text_bytes: usize,
    pub max_image_bytes: usize,
    pub max_total_image_bytes: usize,
    pub max_doc_file_bytes: usize,
}

pub fn limits_for_provider(provider: &str) -> AttachmentLimits {
    if provider == "openai" {
        AttachmentLimits {
            max_files: 8,
            max_images: 4,
            max_text_file_bytes: 32_768,
            max_total_text_bytes: 65_536,
            max_image_bytes: 5 * 1024 * 1024,
            max_total_image_bytes: 20 * 1024 * 1024,
            max_doc_file_bytes: 32 * 1024 * 1024,
        }
    } else {
        AttachmentLimits {
            max_files: 8,
            max_images: 4,
            max_text_file_bytes: 12_000,
            max_total_text_bytes: 14_000,
            max_image_bytes: 5 * 1024 * 1024,
            max_total_image_bytes: 20 * 1024 * 1024,
            max_doc_file_bytes: 32 * 1024 * 1024,
        }
    }
}

pub fn is_creatingj_image_mime(mime: &str) -> bool {
    matches!(
        mime,
        "image/png" | "image/jpeg" | "image/webp" | "image/gif"
    )
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiAttachment {
    pub rel: String,
    pub path: Option<String>,
    pub name: String,
    pub kind: AttachmentKind,
    pub size: usize,
    pub bytes: usize,
    pub secret: bool,
    pub outside: bool,
    pub truncated: bool,
    pub content: Option<String>,
    pub data_base64: Option<String>,
    pub mime: Option<String>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub meta: Option<String>,
    pub doc_type: Option<String>,
    pub clipboard: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum ReadAttachmentOutcome {
    Attached {
        attachment: Box<AiAttachment>,
    },
    NeedsConfirmation {
        gate: String,
        resolved_path: String,
        summary: String,
    },
}

pub fn human_size(bytes: usize) -> String {
    if bytes < 1024 {
        format!("{bytes} B")
    } else if bytes < 1024 * 1024 {
        format!("{:.1} KiB", bytes as f64 / 1024.0).replace('.', ",")
    } else {
        format!("{:.1} MiB", bytes as f64 / (1024.0 * 1024.0)).replace('.', ",")
    }
}

pub fn looks_secret_content(content: &str) -> bool {
    if content.contains("PRIVATE KEY-----")
        || content.contains("ghp_")
        || content.contains("sk-")
    {
        return true;
    }
    if let Some(pos) = content.find("AKIA") {
        let rest = &content[pos + 4..];
        if rest.chars().take(12).all(|c| c.is_ascii_alphanumeric()) && rest.len() >= 12 {
            return true;
        }
    }
    for line in content.lines() {
        let Some((left, right)) = line.split_once([':', '=']) else {
            continue;
        };
        let key = left
            .trim()
            .trim_matches('"')
            .to_ascii_lowercase();
        if [
            "password",
            "passwd",
            "secret",
            "api_key",
            "apikey",
            "access_token",
            "auth_token",
            "private_key",
            "client_secret",
        ]
        .iter()
        .any(|w| key.contains(w))
        {
            let val = right.trim();
            if val.len() >= 4
                && !val.chars().all(|c| c == '*')
                && !matches!(val, "null" | "true" | "false")
            {
                return true;
            }
        }
    }
    false
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ClassifiedFile {
    Image(String),
    Document(String),
    Text,
    Binary,
}

fn extension_lower(name: &str) -> Option<String> {
    Path::new(name)
        .extension()
        .map(|e| e.to_string_lossy().to_ascii_lowercase())
}

pub fn classify_document_type(name: &str, head: &[u8]) -> Option<String> {
    if head.starts_with(b"%PDF-") {
        return Some("pdf".into());
    }
    if head.starts_with(b"\xD0\xCF\x11\xE0") {
        return Some("ole".into());
    }
    if let Some(ext) = extension_lower(name) {
        let mapped = match ext.as_str() {
            "pdf" => Some("pdf"),
            "docx" => Some("docx"),
            "xlsx" => Some("xlsx"),
            "pptx" => Some("pptx"),
            "odt" => Some("odt"),
            "ods" => Some("ods"),
            "odp" => Some("odp"),
            "rtf" => Some("rtf"),
            "html" | "htm" => Some("html"),
            "xml" => Some("xml"),
            "csv" => Some("csv"),
            "tsv" => Some("tsv"),
            "doc" | "xls" | "ppt" => Some("ole"),
            "ipynb" => Some("ipynb"),
            _ => None,
        };
        if let Some(m) = mapped {
            return Some(m.into());
        }
    }
    if head.starts_with(b"PK") {
        return Some("zip".into());
    }
    let head_str = String::from_utf8_lossy(&head[..head.len().min(512)]);
    if head_str.trim_start().starts_with("{\\rtf") {
        return Some("rtf".into());
    }
    let lower = head_str.to_ascii_lowercase();
    if lower.contains("<!doctype html") || lower.contains("<html") {
        return Some("html".into());
    }
    None
}

pub fn classify_file(name: &str, head: &[u8]) -> ClassifiedFile {
    if head.starts_with(b"\x89PNG\r\n\x1a\n") {
        return ClassifiedFile::Image("image/png".into());
    }
    if head.starts_with(b"\xFF\xD8\xFF") {
        return ClassifiedFile::Image("image/jpeg".into());
    }
    if head.starts_with(b"GIF87a") || head.starts_with(b"GIF89a") {
        return ClassifiedFile::Image("image/gif".into());
    }
    if head.starts_with(b"BM") && extension_lower(name).as_deref() == Some("bmp") {
        return ClassifiedFile::Image("image/bmp".into());
    }
    if head.len() >= 12 && &head[0..4] == b"RIFF" && &head[8..12] == b"WEBP" {
        return ClassifiedFile::Image("image/webp".into());
    }
    if let Some(doc) = classify_document_type(name, head) {
        return ClassifiedFile::Document(doc);
    }
    if let Some(ext) = extension_lower(name)
        && head.contains(&0)
    {
        let img = match ext.as_str() {
            "png" => Some("image/png"),
            "jpg" | "jpeg" => Some("image/jpeg"),
            "gif" => Some("image/gif"),
            "webp" => Some("image/webp"),
            "bmp" => Some("image/bmp"),
            _ => None,
        };
        if let Some(m) = img {
            return ClassifiedFile::Image(m.into());
        }
    }
    if head.contains(&0) {
        return ClassifiedFile::Binary;
    }
    let check_len = head.len().min(8192);
    let control_count = head[..check_len]
        .iter()
        .filter(|&&b| (b < 32 && !matches!(b, 9 | 10 | 12 | 13)) || b == 127)
        .count();
    if check_len > 0 && (control_count as f64 / check_len as f64) > 0.05 {
        return ClassifiedFile::Binary;
    }
    ClassifiedFile::Text
}

pub fn strip_image_metadata(mime: &str, data: &[u8]) -> Vec<u8> {
    if mime == "image/png" && data.starts_with(b"\x89PNG\r\n\x1a\n") {
        let mut out = Vec::with_capacity(data.len());
        out.extend_from_slice(&data[..8]);
        let mut pos = 8;
        while pos + 12 <= data.len() {
            let len = u32::from_be_bytes([data[pos], data[pos + 1], data[pos + 2], data[pos + 3]])
                as usize;
            if pos + 12 + len > data.len() {
                return data.to_vec();
            }
            let ctype = &data[pos + 4..pos + 8];
            if !matches!(ctype, b"tEXt" | b"iTXt" | b"zTXt" | b"eXIf" | b"tIME") {
                out.extend_from_slice(&data[pos..pos + 12 + len]);
            }
            pos += 12 + len;
            if ctype == b"IEND" {
                break;
            }
        }
        return out;
    }

    if mime == "image/jpeg" && data.starts_with(b"\xFF\xD8") {
        let mut out = Vec::with_capacity(data.len());
        out.extend_from_slice(b"\xFF\xD8");
        let mut pos = 2;
        while pos + 4 <= data.len() {
            if data[pos] != 0xFF {
                return data.to_vec();
            }
            let marker = data[pos + 1];
            if marker == 0xDA {
                out.extend_from_slice(&data[pos..]);
                return out;
            }
            let len = u16::from_be_bytes([data[pos + 2], data[pos + 3]]) as usize;
            if len < 2 || pos + 2 + len > data.len() {
                return data.to_vec();
            }
            if !matches!(marker, 0xE1 | 0xED | 0xFE) {
                out.extend_from_slice(&data[pos..pos + 2 + len]);
            }
            pos += 2 + len;
        }
        return out;
    }

    data.to_vec()
}

pub fn image_dimensions(mime: &str, data: &[u8]) -> (Option<u32>, Option<u32>) {
    match mime {
        "image/png" if data.len() >= 24 && &data[12..16] == b"IHDR" => {
            let w = u32::from_be_bytes([data[16], data[17], data[18], data[19]]);
            let h = u32::from_be_bytes([data[20], data[21], data[22], data[23]]);
            (Some(w), Some(h))
        }
        "image/gif" if data.len() >= 10 => {
            let w = u16::from_le_bytes([data[6], data[7]]) as u32;
            let h = u16::from_le_bytes([data[8], data[9]]) as u32;
            (Some(w), Some(h))
        }
        "image/bmp" if data.len() >= 26 => {
            let w = u32::from_le_bytes([data[18], data[19], data[20], data[21]]);
            let h_i = i32::from_le_bytes([data[22], data[23], data[24], data[25]]).unsigned_abs();
            (Some(w), Some(h_i))
        }
        "image/webp" if data.len() >= 30 => {
            let chunk = &data[12..16];
            if chunk == b"VP8X" {
                let w = (data[24] as u32) + ((data[25] as u32) << 8) + ((data[26] as u32) << 16) + 1;
                let h = (data[27] as u32) + ((data[28] as u32) << 8) + ((data[29] as u32) << 16) + 1;
                (Some(w), Some(h))
            } else {
                (None, None)
            }
        }
        "image/jpeg" => {
            let mut i = 2;
            while i + 9 <= data.len() {
                if data[i] != 0xFF {
                    break;
                }
                let marker = data[i + 1];
                if (0xC0..=0xCF).contains(&marker) && !matches!(marker, 0xC4 | 0xC8 | 0xCC) {
                    let h = u16::from_be_bytes([data[i + 5], data[i + 6]]) as u32;
                    let w = u16::from_be_bytes([data[i + 7], data[i + 8]]) as u32;
                    return (Some(w), Some(h));
                }
                let len = u16::from_be_bytes([data[i + 2], data[i + 3]]) as usize;
                if len < 2 {
                    break;
                }
                i += 2 + len;
            }
            (None, None)
        }
        _ => (None, None),
    }
}

fn truncate_utf8(input: &str, max_bytes: usize) -> (String, bool) {
    if input.len() <= max_bytes {
        return (input.to_string(), false);
    }
    let mut end = max_bytes;
    while end > 0 && !input.is_char_boundary(end) {
        end -= 1;
    }
    (input[..end].to_string(), true)
}

fn strip_html_xml_tags(raw: &str) -> String {
    let mut cleaned = String::with_capacity(raw.len());
    let mut in_tag = false;
    let mut in_skip_block = false;
    let lower = raw.to_ascii_lowercase();
    let bytes = raw.as_bytes();
    let mut i = 0;

    while i < bytes.len() {
        if !in_skip_block && lower[i..].starts_with("<script") {
            in_skip_block = true;
        } else if in_skip_block && lower[i..].starts_with("</script>") {
            in_skip_block = false;
            i += 9;
            continue;
        } else if !in_skip_block && lower[i..].starts_with("<style") {
            in_skip_block = true;
        } else if in_skip_block && lower[i..].starts_with("</style>") {
            in_skip_block = false;
            i += 8;
            continue;
        }
        if in_skip_block {
            i += 1;
            continue;
        }
        let ch = raw[i..].chars().next().unwrap_or(' ');
        if ch == '<' {
            in_tag = true;
        } else if ch == '>' {
            in_tag = false;
            cleaned.push(' ');
        } else if !in_tag {
            cleaned.push(ch);
        }
        i += ch.len_utf8();
    }

    cleaned
        .replace("&nbsp;", " ")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&amp;", "&")
        .replace("&quot;", "\"")
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .collect::<Vec<_>>()
        .join("\n")
}

fn extract_rtf_text(raw: &str) -> String {
    let mut out = String::new();
    let mut chars = raw.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '{' | '}' => {}
            '\\' => {
                if let Some(&next) = chars.peek()
                    && matches!(next, '\\' | '{' | '}')
                {
                    out.push(next);
                    chars.next();
                    continue;
                }
                let mut word = String::new();
                while let Some(&next) = chars.peek() {
                    if next.is_ascii_alphanumeric() || next == '-' {
                        word.push(next);
                        chars.next();
                    } else {
                        break;
                    }
                }
                if chars.peek() == Some(&' ') {
                    chars.next();
                }
                if word == "par" || word == "line" {
                    out.push('\n');
                }
            }
            '\r' => {}
            other => out.push(other),
        }
    }
    out.trim().to_string()
}

fn extract_document_locally(
    path: &Path,
    doc_type: &str,
) -> Result<(String, String), CoreError> {
    match doc_type {
        "ole" => Err(CoreError::InvalidPath(format!(
            "formato binário legado (.doc/.xls/.ppt) não suportado diretamente ({}); salve como .docx/.xlsx/.pptx ou PDF",
            path.display()
        ))),
        "zip" => Err(CoreError::InvalidPath(format!(
            "arquivo .zip genérico não é extraído automaticamente ({}); anexe os arquivos individuais de dentro do zip",
            path.display()
        ))),
        "csv" | "tsv" => {
            let text = fs::read_to_string(path)
                .map_err(|e| CoreError::InvalidPath(format!("erro ao ler planilha texto: {e}")))?;
            let rows = text.lines().count();
            Ok((
                text,
                format!("planilha {} · {} linha(s)", doc_type.to_uppercase(), rows),
            ))
        }
        "html" | "xml" => {
            let raw = fs::read_to_string(path)
                .map_err(|e| CoreError::InvalidPath(format!("erro ao ler {doc_type}: {e}")))?;
            let text = strip_html_xml_tags(&raw);
            Ok((text, format!("documento {}", doc_type.to_uppercase())))
        }
        "rtf" => {
            let raw = fs::read_to_string(path)
                .map_err(|e| CoreError::InvalidPath(format!("erro ao ler RTF: {e}")))?;
            Ok((extract_rtf_text(&raw), "documento RTF".to_string()))
        }
        "ipynb" => {
            let raw = fs::read_to_string(path)
                .map_err(|e| CoreError::InvalidPath(format!("erro ao ler notebook: {e}")))?;
            let parsed: serde_json::Value = serde_json::from_str(&raw)
                .map_err(|_| CoreError::InvalidPath("notebook Jupyter inválido/corrompido".into()))?;
            let cells = parsed
                .get("cells")
                .and_then(|v| v.as_array())
                .ok_or_else(|| CoreError::InvalidPath("notebook sem campo cells".into()))?;
            let mut blocks = Vec::new();
            for (idx, cell) in cells.iter().enumerate() {
                let kind = cell.get("cell_type").and_then(|v| v.as_str()).unwrap_or("code");
                let src = cell
                    .get("source")
                    .and_then(|v| {
                        v.as_array().map(|arr| {
                            arr.iter()
                                .filter_map(|line| line.as_str())
                                .collect::<String>()
                        })
                    })
                    .or_else(|| cell.get("source").and_then(|v| v.as_str()).map(ToString::to_string))
                    .unwrap_or_default();
                blocks.push(format!("# Célula {} ({})\n{}", idx + 1, kind, src.trim_end()));
            }
            Ok((
                blocks.join("\n\n"),
                format!("notebook Jupyter · {} célula(s)", cells.len()),
            ))
        }
        "pdf" => {
            if let Ok(out) = Command::new("pdftotext").arg("-layout").arg(path).arg("-").output()
                && out.status.success()
            {
                let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
                if text.is_empty() {
                    return Err(CoreError::InvalidPath(
                        "PDF sem texto extraível (provavelmente escaneado/só imagem sem OCR)"
                            .into(),
                    ));
                }
                return Ok((text, "PDF extraído localmente via pdftotext".to_string()));
            }
            Err(CoreError::InvalidPath(
                "não foi possível extrair texto do PDF localmente (instale pdftotext ou anexe como imagem/texto)".into(),
            ))
        }
        "docx" | "xlsx" | "pptx" | "odt" | "ods" | "odp" => {
            let py_script = r#"
import sys, zipfile, xml.etree.ElementTree as ET, re
path, kind = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(path) as z:
    names = z.namelist()
    has_macro = any('vbaProject' in n for n in names)
    targets = []
    if kind == 'docx':
        targets = ['word/document.xml']
    elif kind == 'pptx':
        targets = sorted([n for n in names if re.match(r'^ppt/slides/slide\d+\.xml$', n)])
    elif kind == 'xlsx':
        targets = [n for n in names if n == 'xl/sharedStrings.xml' or re.match(r'^xl/worksheets/sheet\d+\.xml$', n)]
    else:
        targets = ['content.xml']
    out = []
    if has_macro:
        out.append('[AVISO: documento contém macro VBA — nunca executada]')
    for t in targets:
        if t in names:
            root = ET.fromstring(z.read(t))
            txt = ' '.join(el.strip() for el in root.itertext() if el and el.strip())
            if txt:
                out.append(txt)
    print('\n'.join(out))
"#;
            let py_bin = if Command::new("python3").arg("--version").output().is_ok() {
                "python3"
            } else {
                "python"
            };
            let out = Command::new(py_bin)
                .args(["-c", py_script])
                .arg(path)
                .arg(doc_type)
                .output()
                .map_err(|_| {
                    CoreError::InvalidPath(format!(
                        "python3 não encontrado para extrair {doc_type} localmente — nada foi baixado"
                    ))
                })?;
            if !out.status.success() {
                let err = String::from_utf8_lossy(&out.stderr);
                return Err(CoreError::InvalidPath(format!(
                    "falha ao extrair {doc_type} localmente: {}",
                    sanitize_display_text(err.trim())
                )));
            }
            let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
            if text.is_empty() {
                return Err(CoreError::InvalidPath(format!(
                    "documento {doc_type} vazio ou sem texto legível"
                )));
            }
            Ok((
                text,
                format!("documento {} (extraído localmente)", doc_type.to_uppercase()),
            ))
        }
        _ => Err(CoreError::InvalidPath(format!(
            "formato de documento desconhecido: {doc_type}"
        ))),
    }
}

fn resolve_input_path(root: &Path, raw: &str) -> PathBuf {
    let trimmed = raw.trim();
    if let Some(rest) = trimmed.strip_prefix("~/").or_else(|| trimmed.strip_prefix("~\\"))
        && let Some(home) = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE"))
    {
        return PathBuf::from(home).join(rest);
    }
    let p = PathBuf::from(trimmed);
    if p.is_absolute() {
        p
    } else {
        root.join(&p)
    }
}

fn normalize_path_clean(path: &Path) -> PathBuf {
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

/// Lê anexo local respeitando limites, detecção de segredo, fora do projeto e workspace confiável.
pub fn read_attachment_local(
    workspace_root: &Path,
    trusted: bool,
    raw_path: &str,
    provider: &str,
    confirm_outside: bool,
    confirm_secret: bool,
) -> Result<ReadAttachmentOutcome, CoreError> {
    let trimmed = raw_path.trim();
    if trimmed.is_empty() {
        return Err(CoreError::InvalidPath("caminho de anexo vazio".into()));
    }
    if trimmed.chars().any(|c| c.is_control()) {
        return Err(CoreError::InvalidPath(
            "caminho de anexo com caractere de controle".into(),
        ));
    }

    let limits = limits_for_provider(provider);
    let canon_root = fs::canonicalize(workspace_root)?;
    let target = resolve_input_path(&canon_root, trimmed);
    let resolved = fs::canonicalize(&target).map_err(|_| {
        CoreError::InvalidPath(format!(
            "arquivo não encontrado: {} (de \"{}\")",
            sanitize_display_text(&target.to_string_lossy()),
            sanitize_display_text(trimmed)
        ))
    })?;

    if resolved == canon_root {
        return Err(CoreError::InvalidPath(
            "anexe um arquivo, não a pasta do projeto".into(),
        ));
    }

    let meta = fs::metadata(&resolved)
        .map_err(|e| CoreError::InvalidPath(format!("erro ao ler metadados: {e}")))?;
    if !meta.is_file() {
        return Err(CoreError::InvalidPath(format!(
            "só arquivo comum pode ser anexado: {}",
            sanitize_display_text(&resolved.to_string_lossy())
        )));
    }

    let inside = resolved.starts_with(&canon_root);
    let rel = if inside {
        resolved
            .strip_prefix(&canon_root)
            .unwrap_or(&resolved)
            .to_string_lossy()
            .replace('\\', "/")
    } else {
        resolved.to_string_lossy().into_owned()
    };

    let clean_target = normalize_path_clean(&target);
    let symlink_note = if clean_target != resolved {
        "\nO caminho digitado é symlink/atalho para o destino resolvido acima."
    } else {
        ""
    };

    if !inside && !confirm_outside {
        return Ok(ReadAttachmentOutcome::NeedsConfirmation {
            gate: "outside".into(),
            resolved_path: resolved.to_string_lossy().into_owned(),
            summary: format!(
                "Anexar arquivo de FORA do projeto?\n\nCaminho resolvido: {}{}\n\nO conteúdo só sai da máquina quando você enviar a mensagem.",
                resolved.display(),
                symlink_note
            ),
        });
    }

    if inside && !trusted && !confirm_outside {
        return Ok(ReadAttachmentOutcome::NeedsConfirmation {
            gate: "untrusted".into(),
            resolved_path: resolved.to_string_lossy().into_owned(),
            summary: format!(
                "Workspace não confiável. Ler e anexar {rel} para enviar à IA? O conteúdo só sai da máquina quando você enviar a mensagem."
            ),
        });
    }

    let mut secret = is_secret_path(&resolved);
    if secret && !confirm_secret {
        let lower = resolved.to_string_lossy().to_ascii_lowercase();
        let git_note = if lower.contains("/.git/") {
            " É arquivo interno do .git, que pode guardar credencial de acesso ao repositório."
        } else {
            ""
        };
        return Ok(ReadAttachmentOutcome::NeedsConfirmation {
            gate: "secret".into(),
            resolved_path: resolved.to_string_lossy().into_owned(),
            summary: format!(
                "CONFIRMAÇÃO FORTE: {rel} pode conter segredo (.env, chave, credencial ou .git).{git_note}\n\nCaminho resolvido: {}{symlink_note}\n\nSe você enviar, o conteúdo vai para o provedor de IA e fica salvo na conversa. Anexar mesmo assim?",
                resolved.display()
            ),
        });
    }

    let mut file = File::open(&resolved)
        .map_err(|e| CoreError::InvalidPath(format!("não foi possível ler {rel}: {e}")))?;
    let mut head = vec![0u8; 8192];
    let n = file
        .read(&mut head)
        .map_err(|e| CoreError::InvalidPath(format!("não foi possível ler {rel}: {e}")))?;
    head.truncate(n);

    let name = resolved
        .file_name()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| rel.clone());
    let file_size = meta.len() as usize;

    match classify_file(&name, &head) {
        ClassifiedFile::Image(mime) => {
            if provider != "openai" && !is_creatingj_image_mime(&mime) {
                return Err(CoreError::InvalidPath(format!(
                    "imagem {mime} não vai para o CreatingJ: o backend aceita png, jpeg, webp e gif (máx. 4, 5 MiB cada) e não converte bmp. Converta {rel} para png."
                )));
            }
            if file_size > limits.max_image_bytes {
                return Err(CoreError::InvalidPath(format!(
                    "imagem grande demais: {rel} tem {}; limite de {} por imagem",
                    human_size(file_size),
                    human_size(limits.max_image_bytes)
                )));
            }
            let raw_bytes = fs::read(&resolved)
                .map_err(|e| CoreError::InvalidPath(format!("erro ao ler imagem {rel}: {e}")))?;
            let stripped = strip_image_metadata(&mime, &raw_bytes);
            let (width, height) = image_dimensions(&mime, &stripped);
            let encoded = BASE64_STANDARD.encode(&stripped);
            Ok(ReadAttachmentOutcome::Attached {
                attachment: Box::new(AiAttachment {
                    rel,
                    path: Some(resolved.to_string_lossy().into_owned()),
                    name,
                    kind: AttachmentKind::Image,
                    size: file_size,
                    bytes: stripped.len(),
                    secret,
                    outside: !inside,
                    truncated: false,
                    content: None,
                    data_base64: Some(encoded),
                    mime: Some(mime),
                    width,
                    height,
                    meta: Some("imagem".into()),
                    doc_type: None,
                    clipboard: false,
                }),
            })
        }
        ClassifiedFile::Binary => Err(CoreError::InvalidPath(format!(
            "arquivo binário não é anexável ({rel}): a conversa aceita texto/código/log, documento (PDF, DOCX, XLSX, PPTX, ODT, ODS, ODP, RTF, HTML, XML, CSV, TSV) e imagem (png, jpeg, webp, gif)."
        ))),
        ClassifiedFile::Document(doc_type) => {
            if file_size > limits.max_doc_file_bytes {
                return Err(CoreError::InvalidPath(format!(
                    "documento grande demais para extrair localmente: {rel} tem {}; limite de {}",
                    human_size(file_size),
                    human_size(limits.max_doc_file_bytes)
                )));
            }
            let (raw_text, doc_meta) = extract_document_locally(&resolved, &doc_type)?;
            let (content, truncated) = truncate_utf8(&raw_text, limits.max_text_file_bytes);
            if !secret && looks_secret_content(&content) && !confirm_secret {
                return Ok(ReadAttachmentOutcome::NeedsConfirmation {
                    gate: "secret".into(),
                    resolved_path: resolved.to_string_lossy().into_owned(),
                    summary: format!(
                        "CONFIRMAÇÃO FORTE: o conteúdo de {rel} parece conter chave privada ou credencial.\n\nCaminho resolvido: {}\n\nAnexar mesmo assim?",
                        resolved.display()
                    ),
                });
            }
            if looks_secret_content(&content) {
                secret = true;
            }
            Ok(ReadAttachmentOutcome::Attached {
                attachment: Box::new(AiAttachment {
                    rel,
                    path: Some(resolved.to_string_lossy().into_owned()),
                    name,
                    kind: AttachmentKind::Text,
                    size: file_size,
                    bytes: content.len(),
                    secret,
                    outside: !inside,
                    truncated,
                    content: Some(content),
                    data_base64: None,
                    mime: None,
                    width: None,
                    height: None,
                    meta: Some(doc_meta),
                    doc_type: Some(doc_type),
                    clipboard: false,
                }),
            })
        }
        ClassifiedFile::Text => {
            let raw_bytes = fs::read(&resolved)
                .map_err(|e| CoreError::InvalidPath(format!("erro ao ler texto {rel}: {e}")))?;
            let raw_text = String::from_utf8_lossy(&raw_bytes);
            let (content, truncated) = truncate_utf8(&raw_text, limits.max_text_file_bytes);
            if !secret && looks_secret_content(&content) && !confirm_secret {
                return Ok(ReadAttachmentOutcome::NeedsConfirmation {
                    gate: "secret".into(),
                    resolved_path: resolved.to_string_lossy().into_owned(),
                    summary: format!(
                        "CONFIRMAÇÃO FORTE: o conteúdo de {rel} parece conter chave privada ou credencial.\n\nCaminho resolvido: {}\n\nAnexar mesmo assim?",
                        resolved.display()
                    ),
                });
            }
            if looks_secret_content(&content) {
                secret = true;
            }
            let ext = extension_lower(&name);
            let meta_label = match ext.as_deref() {
                Some("json") => Some("documento JSON".into()),
                Some("yaml" | "yml") => Some("documento YAML".into()),
                Some("log") => Some("arquivo de log".into()),
                Some("md") => Some("documento Markdown".into()),
                Some("txt") => Some("arquivo texto".into()),
                _ => None,
            };
            Ok(ReadAttachmentOutcome::Attached {
                attachment: Box::new(AiAttachment {
                    rel,
                    path: Some(resolved.to_string_lossy().into_owned()),
                    name,
                    kind: AttachmentKind::Text,
                    size: file_size,
                    bytes: content.len(),
                    secret,
                    outside: !inside,
                    truncated,
                    content: Some(content),
                    data_base64: None,
                    mime: None,
                    width: None,
                    height: None,
                    meta: meta_label,
                    doc_type: ext,
                    clipboard: false,
                }),
            })
        }
    }
}

/// Lê imagem da área de transferência usando ferramentas já existentes no SO (sem download).
pub fn read_clipboard_image(provider: &str) -> Result<AiAttachment, CoreError> {
    let limits = limits_for_provider(provider);

    let data: Vec<u8> = if cfg!(target_os = "windows") {
        let script = "Add-Type -AssemblyName System.Windows.Forms;$img=[System.Windows.Forms.Clipboard]::GetImage();if($null -eq $img){exit 3};$ms=New-Object System.IO.MemoryStream;$img.Save($ms,[System.Drawing.Imaging.ImageFormat]::Png);[Convert]::ToBase64String($ms.ToArray())";
        let out = Command::new("powershell")
            .args(["-NoProfile", "-Command", script])
            .output()
            .or_else(|_| Command::new("pwsh").args(["-NoProfile", "-Command", script]).output())
            .map_err(|_| {
                CoreError::InvalidPath(
                    "não dá para colar imagem da área de transferência: PowerShell não encontrado no PATH. Anexe por caminho ou Ctrl+V."
                        .into(),
                )
            })?;
        if !out.status.success() {
            return Err(CoreError::InvalidPath(
                "a área de transferência não tem imagem legível (copie um print e tente de novo)".into(),
            ));
        }
        let b64 = String::from_utf8_lossy(&out.stdout)
            .chars()
            .filter(|c| !c.is_whitespace())
            .collect::<String>();
        BASE64_STANDARD.decode(b64).map_err(|_| {
            CoreError::InvalidPath("imagem da área de transferência inválida".into())
        })?
    } else if cfg!(target_os = "macos") {
        let out = Command::new("pngpaste")
            .arg("-")
            .output()
            .or_else(|_| Command::new("pbpaste").output())
            .map_err(|_| {
                CoreError::InvalidPath(
                    "não dá para colar imagem da área de transferência: pngpaste/pbpaste não encontrados no PATH. Anexe por caminho ou Ctrl+V."
                        .into(),
                )
            })?;
        if !out.status.success() || out.stdout.is_empty() {
            return Err(CoreError::InvalidPath(
                "a área de transferência não tem imagem legível (copie um print e tente de novo)".into(),
            ));
        }
        out.stdout
    } else {
        let wayland = std::env::var("WAYLAND_DISPLAY").map(|v| !v.is_empty()).unwrap_or(false);
        let out = if wayland {
            Command::new("wl-paste")
                .args(["--type", "image/png"])
                .output()
                .or_else(|_| {
                    Command::new("xclip")
                        .args(["-selection", "clipboard", "-t", "image/png", "-o"])
                        .output()
                })
        } else {
            Command::new("xclip")
                .args(["-selection", "clipboard", "-t", "image/png", "-o"])
                .output()
                .or_else(|_| Command::new("wl-paste").args(["--type", "image/png"]).output())
        };
        let out = out.map_err(|_| {
            CoreError::InvalidPath(
                "não dá para colar imagem da área de transferência: xclip/wl-paste não encontrados no PATH. Cole direto no chat com Ctrl+V ou anexe por caminho."
                    .into(),
            )
        })?;
        if !out.status.success() || out.stdout.is_empty() {
            return Err(CoreError::InvalidPath(
                "a área de transferência não tem imagem legível (copie um print e tente de novo)".into(),
            ));
        }
        out.stdout
    };

    if data.len() > limits.max_image_bytes {
        return Err(CoreError::InvalidPath(format!(
            "imagem colada grande demais: {}; limite de {}",
            human_size(data.len()),
            human_size(limits.max_image_bytes)
        )));
    }

    let ClassifiedFile::Image(mime) = classify_file("print-colado.png", &data[..data.len().min(8192)]) else {
        return Err(CoreError::InvalidPath(
            "o conteúdo colado não é imagem png/jpeg/webp/gif; nada foi anexado".into(),
        ));
    };
    if provider != "openai" && !is_creatingj_image_mime(&mime) {
        return Err(CoreError::InvalidPath(format!(
            "imagem {mime} colada não vai para o CreatingJ: o backend aceita png, jpeg, webp e gif"
        )));
    }

    let stripped = strip_image_metadata(&mime, &data);
    let (width, height) = image_dimensions(&mime, &stripped);
    let ext = match mime.as_str() {
        "image/png" => "png",
        "image/jpeg" => "jpg",
        "image/webp" => "webp",
        "image/gif" => "gif",
        _ => "png",
    };
    let name = format!("print-colado.{ext}");

    Ok(AiAttachment {
        rel: name.clone(),
        path: None,
        name,
        kind: AttachmentKind::Image,
        size: stripped.len(),
        bytes: stripped.len(),
        secret: false,
        outside: false,
        truncated: false,
        content: None,
        data_base64: Some(BASE64_STANDARD.encode(&stripped)),
        mime: Some(mime),
        width,
        height,
        meta: Some("print colado".into()),
        doc_type: None,
        clipboard: true,
    })
}
