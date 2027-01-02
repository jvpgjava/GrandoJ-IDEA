import type {
  AiAttachment,
  AssistantMode,
  CreatingJConfig,
  RoutingPreference,
  UsageResponse,
} from "../bridge/ideClient";

export type AiContextKind = "none" | "selection" | "file" | "error";

export interface ModeOption {
  id: AssistantMode;
  label: string;
}

export interface RoutingOption {
  id: RoutingPreference;
  label: string;
}

export interface SlashCommandItem {
  name: string;
  desc: string;
}

export const ASSISTANT_MODES: ModeOption[] = [
  { id: "DEFAULT", label: "Padrão" },
  { id: "EDU", label: "Edu" },
  { id: "ARCHITECT", label: "Arquiteto" },
];

export const ROUTING_PREFERENCES: RoutingOption[] = [
  { id: "AUTO", label: "Auto" },
  { id: "FAST", label: "Rápido" },
  { id: "QUALITY", label: "Qualidade" },
  { id: "PRIVATE", label: "Privado" },
];

export const AI_CONTEXT_OPTIONS: { id: AiContextKind; label: string }[] = [
  { id: "none", label: "sem contexto" },
  { id: "selection", label: "seleção" },
  { id: "file", label: "arquivo atual" },
  { id: "error", label: "erro atual" },
];

export const SLASH_COMMANDS: SlashCommandItem[] = [
  { name: "nova", desc: "nova conversa" },
  { name: "historico", desc: "conversas anteriores" },
  { name: "explicar", desc: "explicar seleção ou erro" },
  { name: "teste", desc: "gerar teste (preview em aba nova)" },
  { name: "refatorar", desc: "refatorar seleção com diff por hunk" },
  { name: "completar", desc: "completar sob demanda no cursor" },
  { name: "contexto", desc: "trocar contexto anexado" },
  { name: "agente", desc: "pedir plano ao agente CreatingJ" },
  { name: "ajuda", desc: "atalhos e comandos do chat" },
];

export function formatHumanSize(bytes: number): string {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1).replace(".", ",")} KiB`;
  return `${(n / (1024 * 1024)).toFixed(1).replace(".", ",")} MiB`;
}

export function formatChipLabel(att: AiAttachment): string {
  let label = `${att.rel} · ${formatHumanSize(att.bytes)}`;
  if (att.kind === "image") {
    label += " · imagem";
    if (att.width && att.height) {
      label += ` ${att.width}×${att.height}`;
    }
  } else if (att.meta) {
    label += ` · ${att.meta}`;
  }
  if (att.truncated) label += " (cortado)";
  if (att.secret) label += " · segredo";
  if (att.outside) label += " · fora do projeto";
  return label;
}

export function isSecretPathClient(path: string): boolean {
  const lower = path.replace(/\\/g, "/").toLowerCase();
  const name = lower.split("/").pop() ?? lower;
  if (name === ".env" || name.startsWith(".env.")) return true;
  if (
    lower.includes("/.git/") ||
    lower.endsWith("/.git") ||
    lower.includes("/.ssh/") ||
    lower.includes("/.aws/") ||
    lower.includes("/.gnupg/")
  ) {
    return true;
  }
  if (
    [
      ".npmrc",
      ".pypirc",
      ".netrc",
      ".git-credentials",
      "credentials",
      "credentials.json",
      ".credentials",
    ].includes(name)
  ) {
    return true;
  }
  if (/^(id_rsa|id_ed25519|id_ecdsa|id_dsa)/.test(name)) return true;
  if (/\.(pem|key|p12|pfx|keystore|jks)$/.test(name)) return true;
  return [
    "secret",
    "credential",
    "private_key",
    "private-key",
    "api_key",
    "api-key",
    "apikey",
    "access_token",
    "access-token",
    "token",
    "password",
    "passwd",
  ].some((w) => name.includes(w));
}

export function classifyPathTag(relPath: string): "segredo" | "imagem" | "documento" | null {
  if (isSecretPathClient(relPath)) return "segredo";
  const ext = relPath.toLowerCase().split(".").pop() ?? "";
  if (["png", "jpg", "jpeg", "gif", "webp", "bmp"].includes(ext)) return "imagem";
  if (
    ["pdf", "docx", "xlsx", "pptx", "odt", "ods", "odp", "rtf", "html", "htm", "xml", "csv", "tsv", "ipynb"].includes(
      ext,
    )
  ) {
    return "documento";
  }
  return null;
}

export function fuzzyScorePath(query: string, target: string): number | null {
  const q = query.trim().toLowerCase();
  const t = target.toLowerCase();
  if (!q) return 0;
  let qi = 0;
  let score = 0;
  let consecutive = 0;
  for (let ti = 0; ti < t.length && qi < q.length; ti++) {
    if (t[ti] === q[qi]) {
      consecutive += 1;
      score += 10 + consecutive * 5;
      if (ti === 0 || t[ti - 1] === "/" || t[ti - 1] === "_" || t[ti - 1] === "-") {
        score += 15;
      }
      qi += 1;
    } else {
      consecutive = 0;
    }
  }
  if (qi < q.length) return null;
  return score - t.length * 0.1;
}

export function rankWorkspaceFilesForAtPicker(
  files: string[],
  query: string,
  limit = 50,
): string[] {
  const scored: { rel: string; score: number }[] = [];
  for (const rel of files) {
    const sc = fuzzyScorePath(query, rel);
    if (sc !== null) {
      scored.push({ rel, score: sc });
    }
  }
  scored.sort((a, b) => (b.score !== a.score ? b.score - a.score : a.rel.localeCompare(b.rel)));
  return scored.slice(0, limit).map((item) => item.rel);
}

export interface AtTokenMatch {
  query: string;
  start: number;
  end: number;
}

/** Detecta `@query` sob o cursor somente no início ou após espaço/quebra de linha (nunca em emails). */
export function extractAtQuery(text: string, cursorPos: number): AtTokenMatch | null {
  const before = text.slice(0, cursorPos);
  const atIdx = before.lastIndexOf("@");
  if (atIdx === -1) return null;
  if (atIdx > 0 && !/[\s]/.test(before[atIdx - 1])) {
    return null;
  }
  const query = before.slice(atIdx + 1);
  if (!/^[a-zA-Z0-9._\-/]*$/.test(query)) {
    return null;
  }
  return { query, start: atIdx, end: cursorPos };
}

export function buildAttachmentContextBlock(attachments: AiAttachment[]): string {
  const blocks: string[] = [];
  for (const att of attachments) {
    if (att.kind === "text" && att.content !== null && att.content !== undefined) {
      const tag = att.meta ? `, ${att.meta}` : "";
      const trunc = att.truncated ? ", cortado no limite" : "";
      blocks.push(
        `\n\nAnexo (${att.rel}${tag}${trunc}):\n\`\`\`\n${att.content}\n\`\`\``,
      );
    }
  }
  return blocks.join("");
}

export function validateAttachmentSetLimits(
  current: AiAttachment[],
  next: AiAttachment,
  provider: string,
): string | null {
  const maxFiles = 8;
  const maxImages = 4;
  const maxTotalText = provider === "openai" ? 65_536 : 14_000;
  const maxTotalImages = 20 * 1024 * 1024;

  if (current.some((a) => (next.path && a.path === next.path) || a.rel === next.rel)) {
    return `${next.rel} já está anexado`;
  }
  if (current.length >= maxFiles) {
    return `limite de ${maxFiles} anexos por mensagem; remova um chip antes de anexar outro`;
  }
  const imageCount = current.filter((a) => a.kind === "image").length;
  const imageBytes = current
    .filter((a) => a.kind === "image")
    .reduce((acc, a) => acc + a.bytes, 0);
  const textBytes = current
    .filter((a) => a.kind === "text")
    .reduce((acc, a) => acc + a.bytes, 0);

  if (next.kind === "image") {
    if (imageCount >= maxImages) {
      return `limite de ${maxImages} imagens por mensagem; remova um chip de imagem`;
    }
    if (imageBytes + next.bytes > maxTotalImages) {
      return `limite total de imagens (${formatHumanSize(maxTotalImages)}) seria estourado`;
    }
  } else if (textBytes + next.bytes > maxTotalText) {
    return `limite total de texto anexado (${formatHumanSize(maxTotalText)}) seria estourado com ${next.rel}; remova um chip ou anexe um trecho menor`;
  }
  return null;
}

export function formatUsageLine(usage: UsageResponse | null): string {
  if (!usage) return "cota não informada pelo servidor";
  if (usage.summary_line && usage.summary_line.trim()) return usage.summary_line;
  const parts: string[] = [];
  if (usage.usedTokens !== undefined || usage.remainingTokens !== undefined) {
    const bits: string[] = [];
    if (usage.usedTokens !== undefined && usage.usedTokens !== null) {
      bits.push(`usados ${usage.usedTokens}`);
    }
    if (usage.remainingTokens !== undefined && usage.remainingTokens !== null) {
      bits.push(`restam ${usage.remainingTokens}`);
    }
    parts.push(`tokens ${bits.join(" · ")}`);
  }
  if (usage.usedRequests !== undefined || usage.remainingRequests !== undefined) {
    const bits: string[] = [];
    if (usage.usedRequests !== undefined && usage.usedRequests !== null) {
      bits.push(`usados ${usage.usedRequests}`);
    }
    if (usage.remainingRequests !== undefined && usage.remainingRequests !== null) {
      bits.push(`restam ${usage.remainingRequests}`);
    }
    parts.push(`pedidos ${bits.join(" · ")}`);
  }
  if (Array.isArray(usage.recentRecords)) {
    parts.push(`registros recentes: ${usage.recentRecords.length}`);
  }
  return parts.length > 0 ? `cota: ${parts.join(" · ")}` : "cota: servidor respondeu sem números de uso";
}

export function formatModelLine(modelId?: string | null, providerId?: string | null): string | null {
  const m = modelId?.trim() ?? "";
  const p = providerId?.trim() ?? "";
  if (m && p) return `modelo: ${m} · ${p}`;
  if (m) return `modelo: ${m}`;
  if (p) return `provedor: ${p}`;
  return null;
}

export function extractScreenshotPathFromEvidence(evidence: string | null): string | null {
  if (!evidence) return null;
  const match = evidence.match(/screenshot \(anexável ao chat\): ([^\n]+)/);
  return match ? match[1].trim() : null;
}

export async function computeConsentKeyClient(cfg: CreatingJConfig): Promise<string> {
  const raw = `v3-agente\n${cfg.provider ?? "creatingj"}\n${cfg.api_base_url.trim().replace(/\/+$/, "")}\n${(cfg.model_id ?? "").trim()}`;
  if (typeof crypto !== "undefined" && crypto.subtle) {
    const buf = new TextEncoder().encode(raw);
    const hash = await crypto.subtle.digest("SHA-256", buf);
    return Array.from(new Uint8Array(hash))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
  return raw;
}

export function buildConsentSummary(cfg: CreatingJConfig): string {
  const providerName = cfg.provider === "openai" ? "OpenAI-compatible" : "CreatingJ";
  const modelLabel = cfg.model_id?.trim() || "padrão do servidor";
  return [
    "Usar a IA do GrandoJ-IDEA?",
    "",
    `Provedor: ${providerName} (${cfg.api_base_url})`,
    `Modelo: ${modelLabel}`,
    "",
    "O que sai da máquina, somente quando você pedir uma ação: o texto da sua pergunta, o contexto que você escolher (seleção, arquivo atual ou erro) e os arquivos que você anexar com @ ou pelo botão de anexar (texto e documento extraído localmente; imagem png/jpeg/webp/gif como anexo de visão, até 4 de 5 MiB) — nunca o projeto inteiro, nunca ao digitar, nunca ao abrir o projeto.",
    "No CreatingJ também vão: modo do assistente (Padrão/Edu/Arquiteto), preferência de roteamento, projectId associado a este workspace (RAG/regras) e, ao pedir plano ao agente, a instrução + arquivos escolhidos.",
    "O servidor conversa e planeja, mas não executa comando, browser, e2e, desktop nem performance por você: proposta do agente só roda nesta máquina, com workspace confiável e sua confirmação.",
  ].join("\n");
}
