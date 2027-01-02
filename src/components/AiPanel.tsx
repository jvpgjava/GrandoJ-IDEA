import {
  AlertTriangle,
  Bot,
  Check,
  CheckCircle2,
  ClipboardPaste,
  FileDiff,
  FolderGit2,
  History,
  KeyRound,
  LogOut,
  Paperclip,
  Play,
  Plus,
  RefreshCw,
  Send,
  Settings2,
  ShieldCheck,
  Slash,
  Sparkles,
  Square,
  X,
} from "lucide-react";
import { type ClipboardEvent, type KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import {
  ideClient,
  type AgentProposal,
  type AgentRunResponse,
  type AiAttachment,
  type AssistantMode,
  type CliHealthInfo,
  type ConversationSummary,
  type CreatingJConfig,
  type CreatingJProject,
  type DiagnosticItem,
  type RoutingPreference,
} from "../bridge/ideClient";
import {
  applyAllPendingHunks,
  applyDiffHunk,
  computeDiffHunks,
  extractCodeBlocks,
  rejectDiffHunk,
  stripCodeFences,
  type DiffHunk,
} from "../utils/aiDiff";
import {
  AI_CONTEXT_OPTIONS,
  ASSISTANT_MODES,
  ROUTING_PREFERENCES,
  SLASH_COMMANDS,
  buildAttachmentContextBlock,
  buildConsentSummary,
  classifyPathTag,
  computeConsentKeyClient,
  extractAtQuery,
  extractScreenshotPathFromEvidence,
  formatChipLabel,
  formatModelLine,
  formatUsageLine,
  rankWorkspaceFilesForAtPicker,
  validateAttachmentSetLimits,
  type AiContextKind,
} from "../utils/creatingj";

interface PreviewProposal {
  id: string;
  kind: "refactor" | "test" | "complete" | "patch";
  targetPath: string | null;
  baseContent: string;
  proposedCode: string;
  hunks: DiffHunk[];
  pendingApproval: boolean;
  decisionLabel?: string;
}

interface ChatItem {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  streaming?: boolean;
  cancelled?: boolean;
  error?: boolean;
  contextLabel?: string;
  attachmentLabels?: string[];
  meta?: string;
  preview?: PreviewProposal;
}

interface ArchivedLocalChat {
  title: string;
  conversationId: string;
  messages: ChatItem[];
}

export interface AiExternalAction {
  kind: "explain" | "explain_error" | "test" | "refactor" | "complete" | "agent";
  seq: number;
}

interface PendingAttachGate {
  rawPath: string;
  gate: "outside" | "untrusted" | "secret";
  summary: string;
  resolvedPath: string;
  confirmOutside: boolean;
}

interface AiPanelProps {
  workspaceRoot: string;
  workspaceTrusted: boolean;
  liteMode: boolean;
  workspaceFiles: string[];
  activePath: string | null;
  activeContent: string;
  activeSelection?: { text: string; startLine: number; endLine: number } | null;
  activeDiagnostic?: DiagnosticItem | null;
  onApplyCodeToActiveFile: (nextContent: string) => void;
  onOpenGeneratedTab?: (filename: string, content: string) => void;
  onRequestTrustWorkspace?: () => void;
  onStatusMessage: (msg: string) => void;
  externalAction?: AiExternalAction | null;
}

const SPINNER_FRAMES = ["●○○", "○●○", "○○●"];

const DEFAULT_CONFIG: CreatingJConfig = {
  provider: "creatingj",
  api_base_url: "https://api-creatingj.jgnx.com.br",
  web_app_url: "http://localhost:4200",
  access_token: "",
  refresh_token: "",
  user_email: null,
  client_id: "creatingj-jetbrains",
  model_id: "",
  max_context_bytes: 32768,
  assistant_mode: "DEFAULT",
  routing_preference: "AUTO",
  consented_keys: [],
  workspace_projects: {},
};

const SYSTEM_PROMPT_IDE =
  "Você é o assistente de programação dentro do GrandoJ-IDEA. Responda em português, direto e concreto, sem inventar API que não esteja no contexto.";

function nextItemId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function AiPanel({
  workspaceRoot,
  workspaceTrusted,
  liteMode,
  workspaceFiles,
  activePath,
  activeContent,
  activeSelection,
  activeDiagnostic,
  onApplyCodeToActiveFile,
  onOpenGeneratedTab,
  onRequestTrustWorkspace,
  onStatusMessage,
  externalAction,
}: AiPanelProps) {
  const [config, setConfig] = useState<CreatingJConfig>(DEFAULT_CONFIG);
  const [hasConsent, setHasConsent] = useState<boolean>(true);
  const [showConsentModal, setShowConsentModal] = useState(false);
  const [consentText, setConsentText] = useState("");
  const [showConfigDrawer, setShowConfigDrawer] = useState(false);
  const [view, setView] = useState<"chat" | "history">("chat");
  const [statusLabel, setStatusLabel] = useState<string>("Desconectado");

  // Auth form
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [loginError, setLoginError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  // Conversations & chat
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [localChats, setLocalChats] = useState<ArchivedLocalChat[]>([]);
  const [activeConvId, setActiveConvId] = useState<string>("");
  const [activeConvTitle, setActiveConvTitle] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatItem[]>([]);
  const [prompt, setPrompt] = useState("");
  const [contextKind, setContextKind] = useState<AiContextKind>("none");
  const [alwaysEdit, setAlwaysEdit] = useState(false);
  const [alwaysExecuteAgent, setAlwaysExecuteAgent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [spinnerIdx, setSpinnerIdx] = useState(0);
  const [error, setError] = useState<string | null>(null);

  // Attachments + @ picker + / menu
  const [attachments, setAttachments] = useState<AiAttachment[]>([]);
  const [attachPathInput, setAttachPathInput] = useState("");
  const [showAttachInput, setShowAttachInput] = useState(false);
  const [pendingAttachGate, setPendingAttachGate] = useState<PendingAttachGate | null>(null);
  const [secretConfirmText, setSecretConfirmText] = useState("");
  const [atQuery, setAtQuery] = useState<{ query: string; start: number; end: number } | null>(null);
  const [atSelectedIdx, setAtSelectedIdx] = useState(0);

  // CreatingJ Usage, Projects & Agent
  const [usageLine, setUsageLine] = useState<string | null>(null);
  const [usageError, setUsageError] = useState<string | null>(null);
  const [cliHealth, setCliHealth] = useState<CliHealthInfo | null>(null);
  const [projectsList, setProjectsList] = useState<CreatingJProject[] | null>(null);
  const [showProjectsModal, setShowProjectsModal] = useState(false);
  const [newProjectName, setNewProjectName] = useState("");
  const [showCreateProject, setShowCreateProject] = useState(false);
  const [agentGoalInput, setAgentGoalInput] = useState("");
  const [showAgentPrompt, setShowAgentPrompt] = useState(false);
  const [agentRun, setAgentRun] = useState<AgentRunResponse | null>(null);
  const [lastEvidence, setLastEvidence] = useState<string | null>(null);
  const [pendingRefactorId, setPendingRefactorId] = useState<string | null>(null);
  const [refactorFollowupText, setRefactorFollowupText] = useState("");

  const activeRequestIdRef = useRef<string | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const activeContentRef = useRef(activeContent);
  activeContentRef.current = activeContent;
  const lastExternalSeqRef = useRef<number>(0);

  const isCreatingJ = config.provider === "creatingj";
  const isLoggedIn = !isCreatingJ || Boolean(config.access_token.trim());
  const associatedProject = useMemo(() => {
    const map = config.workspace_projects ?? {};
    return map[workspaceRoot] ?? Object.values(map)[0] ?? null;
  }, [config.workspace_projects, workspaceRoot]);

  const atPickerItems = useMemo(() => {
    if (!atQuery) return [];
    return rankWorkspaceFilesForAtPicker(workspaceFiles, atQuery.query, 40);
  }, [atQuery, workspaceFiles]);

  const slashQuery = useMemo(() => {
    if (prompt.includes("\n")) return null;
    const match = prompt.match(/^\/(\S*)$/);
    return match ? match[1].toLowerCase() : null;
  }, [prompt]);

  const filteredSlashCommands = useMemo(() => {
    if (slashQuery === null) return [];
    return SLASH_COMMANDS.filter((c) => c.name.startsWith(slashQuery));
  }, [slashQuery]);

  // Initial config + CLI health load
  useEffect(() => {
    if (liteMode) return;
    ideClient
      .aiGetConfig()
      .then((loaded) => {
        setConfig(loaded);
        if (loaded.user_email) {
          setStatusLabel(loaded.user_email);
        } else if (loaded.access_token.trim()) {
          setStatusLabel("Conectado");
        }
      })
      .catch(() => {});
    ideClient
      .aiCliHealth()
      .then(setCliHealth)
      .catch(() => {});
  }, [liteMode]);

  // Check consent key whenever config changes
  useEffect(() => {
    let alive = true;
    computeConsentKeyClient(config).then((key) => {
      if (alive) {
        setHasConsent((config.consented_keys ?? []).includes(key));
      }
    });
    return () => {
      alive = false;
    };
  }, [config]);

  // Fetch usage when logged in to CreatingJ
  useEffect(() => {
    if (liteMode || !isCreatingJ || !isLoggedIn) return;
    ideClient
      .aiUsage()
      .then((u) => {
        setUsageLine(formatUsageLine(u));
        setUsageError(null);
      })
      .catch((err) => {
        setUsageError(err instanceof Error ? err.message : String(err));
      });
  }, [liteMode, isCreatingJ, isLoggedIn]);

  // Spinner animation during streaming
  useEffect(() => {
    if (!busy) return;
    const timer = window.setInterval(() => {
      setSpinnerIdx((i) => (i + 1) % SPINNER_FRAMES.length);
    }, 240);
    return () => window.clearInterval(timer);
  }, [busy]);

  // Subscribe to real-time Tauri SSE deltas
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    ideClient
      .aiListenStream((payload) => {
        if (!activeRequestIdRef.current || payload.requestId !== activeRequestIdRef.current) {
          return;
        }
        setMessages((prev) =>
          prev.map((m) =>
            m.id === payload.requestId
              ? { ...m, content: `${m.content}${payload.delta}` }
              : m,
          ),
        );
      })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      unlisten?.();
    };
  }, []);

  // Auto scroll chat
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, busy]);

  const pushSystemNote = (text: string, isError = false) => {
    setMessages((prev) => [
      ...prev,
      { id: nextItemId(), role: "system", content: text, error: isError },
    ]);
  };

  const ensureConsent = async (): Promise<boolean> => {
    const key = await computeConsentKeyClient(config);
    if ((config.consented_keys ?? []).includes(key)) {
      return true;
    }
    setConsentText(buildConsentSummary(config));
    setShowConsentModal(true);
    return false;
  };

  const handleConfirmConsent = async () => {
    try {
      const updated = await ideClient.aiRegisterConsent();
      setConfig(updated);
      setHasConsent(true);
      setShowConsentModal(false);
      pushSystemNote("Consentimento registrado. IA ligada nesta sessão.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handlePasswordLogin = async () => {
    setAuthBusy(true);
    setLoginError(null);
    setError(null);
    try {
      const updated = await ideClient.aiLoginPassword(loginEmail, loginPassword);
      setLoginPassword("");
      setConfig(updated);
      setStatusLabel(updated.user_email ?? "Conectado");
      onStatusMessage(`Login CreatingJ feito como ${updated.user_email ?? "usuário"}`);
      pushSystemNote(`Login feito como ${updated.user_email ?? "usuário"}`);
      const list = await ideClient.aiListConversations();
      setConversations(list);
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : String(err));
    } finally {
      setAuthBusy(false);
    }
  };

  const handlePkceLogin = async () => {
    setAuthBusy(true);
    setLoginError(null);
    setError(null);
    try {
      await ideClient.aiSaveConfig(config);
      onStatusMessage("Aguardando login PKCE no navegador (CreatingJ)...");
      const updated = await ideClient.aiPkceLogin();
      setConfig(updated);
      setStatusLabel(updated.user_email ? `${updated.user_email}` : "PKCE");
      onStatusMessage(`Autenticado no CreatingJ: ${updated.user_email ?? "OK"}`);
      const list = await ideClient.aiListConversations();
      setConversations(list);
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : String(err));
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLogout = async () => {
    try {
      await ideClient.aiCancelStream();
      const updated = await ideClient.aiLogout();
      setConfig(updated);
      setStatusLabel("Desconectado");
      setActiveConvId("");
      setActiveConvTitle(null);
      setUsageLine(null);
      setUsageError(null);
      setAgentRun(null);
      setLastEvidence(null);
      pushSystemNote("Logout feito; sessão apagada.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const saveAndTestConnection = async () => {
    setError(null);
    try {
      const saved = await ideClient.aiSaveConfig(config);
      setConfig(saved);
      const status = await ideClient.aiSystemStatus();
      setStatusLabel(`${status.service} (${status.status})`);
      onStatusMessage(`CreatingJ conectado: ${status.status}`);
      if (saved.access_token.trim()) {
        const list = await ideClient.aiListConversations();
        setConversations(list);
      }
    } catch (err) {
      setStatusLabel("Offline / Erro");
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const refreshUsage = async () => {
    try {
      const u = await ideClient.aiUsage();
      const line = formatUsageLine(u);
      setUsageLine(line);
      setUsageError(null);
      onStatusMessage(line);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setUsageError(msg);
      pushSystemNote(msg, true);
    }
  };

  const archiveCurrentConversation = () => {
    if (messages.length === 0) return;
    const firstUser = messages.find((m) => m.role === "user")?.content.slice(0, 48);
    const title = activeConvTitle ?? firstUser ?? "Conversa";
    setLocalChats((prev) => [
      { title, conversationId: activeConvId, messages },
      ...prev.slice(0, 14),
    ]);
  };

  const startNewConversation = () => {
    if (busy) {
      void ideClient.aiCancelStream(activeRequestIdRef.current ?? undefined);
      setBusy(false);
    }
    archiveCurrentConversation();
    setActiveConvId("");
    setActiveConvTitle(null);
    setMessages([]);
    setAttachments([]);
    setAtQuery(null);
    setView("chat");
    textareaRef.current?.focus();
  };

  const openHistoryView = async () => {
    setView("history");
    if (isCreatingJ && isLoggedIn) {
      try {
        const list = await ideClient.aiListConversations();
        setConversations(list);
      } catch (err) {
        pushSystemNote(err instanceof Error ? err.message : String(err), true);
      }
    }
  };

  const openServerConversation = async (conv: ConversationSummary) => {
    try {
      const hist = await ideClient.aiGetConversationHistory(conv.id);
      archiveCurrentConversation();
      setActiveConvId(hist.id);
      setActiveConvTitle(hist.title);
      setMessages(
        hist.messages.map((m) => ({
          id: nextItemId(),
          role: m.role,
          content: m.content,
        })),
      );
      setView("chat");
      textareaRef.current?.focus();
    } catch (err) {
      pushSystemNote(err instanceof Error ? err.message : String(err), true);
    }
  };

  const openArchivedChat = (chat: ArchivedLocalChat) => {
    archiveCurrentConversation();
    setActiveConvId(chat.conversationId);
    setActiveConvTitle(chat.title);
    setMessages(chat.messages);
    setView("chat");
    textareaRef.current?.focus();
  };

  const handleModeChange = async (mode: AssistantMode) => {
    try {
      const updated = await ideClient.aiSetAssistantMode(mode);
      setConfig(updated);
      const label = ASSISTANT_MODES.find((m) => m.id === mode)?.label ?? mode;
      onStatusMessage(`Modo do assistente: ${label}`);
    } catch (err) {
      pushSystemNote(err instanceof Error ? err.message : String(err), true);
    }
  };

  const handleRoutingChange = async (pref: RoutingPreference) => {
    try {
      const updated = await ideClient.aiSetRoutingPreference(pref);
      setConfig(updated);
      const label = ROUTING_PREFERENCES.find((r) => r.id === pref)?.label ?? pref;
      onStatusMessage(`Roteamento CreatingJ: ${label}`);
    } catch (err) {
      pushSystemNote(err instanceof Error ? err.message : String(err), true);
    }
  };

  const openProjectsSelector = async () => {
    if (!isLoggedIn) {
      setLoginError("Faça login no CreatingJ antes de listar projetos.");
      return;
    }
    try {
      const list = await ideClient.aiListProjects();
      setProjectsList(list);
      setShowProjectsModal(true);
    } catch (err) {
      pushSystemNote(err instanceof Error ? err.message : String(err), true);
    }
  };

  const handleSelectProject = async (project: CreatingJProject | null) => {
    try {
      const updated = await ideClient.aiAssociateWorkspaceProject(project);
      setConfig(updated);
      setShowProjectsModal(false);
      pushSystemNote(
        project
          ? `Projeto CreatingJ associado a este workspace: ${project.name}`
          : "Projeto CreatingJ desassociado deste workspace.",
      );
    } catch (err) {
      pushSystemNote(err instanceof Error ? err.message : String(err), true);
    }
  };

  const handleCreateProject = async () => {
    const clean = newProjectName.trim();
    if (!clean) return;
    try {
      const created = await ideClient.aiCreateProject(clean);
      const updated = await ideClient.aiAssociateWorkspaceProject(created);
      setConfig(updated);
      setNewProjectName("");
      setShowCreateProject(false);
      setShowProjectsModal(false);
      pushSystemNote(`Projeto criado e associado: ${created.name}`);
    } catch (err) {
      pushSystemNote(err instanceof Error ? err.message : String(err), true);
    }
  };

  // Attachments -------------------------------------------------------------

  const attachResolvedPath = async (
    rawPath: string,
    confirmOutside = false,
    confirmSecret = false,
  ): Promise<boolean> => {
    if (liteMode) {
      pushSystemNote("Modo Lite não tem IA nem anexos.", true);
      return false;
    }
    try {
      const outcome = await ideClient.aiReadAttachment(rawPath, confirmOutside, confirmSecret);
      if (outcome.status === "needs_confirmation") {
        setPendingAttachGate({
          rawPath,
          gate: outcome.gate as "outside" | "untrusted" | "secret",
          summary: outcome.summary,
          resolvedPath: outcome.resolved_path,
          confirmOutside: confirmOutside || outcome.gate !== "secret",
        });
        setSecretConfirmText("");
        return false;
      }
      const att = outcome.attachment;
      const limitErr = validateAttachmentSetLimits(attachments, att, config.provider);
      if (limitErr) {
        pushSystemNote(limitErr, true);
        return false;
      }
      setAttachments((prev) => [...prev, att]);
      setPendingAttachGate(null);
      setShowAttachInput(false);
      setAttachPathInput("");
      return true;
    } catch (err) {
      pushSystemNote(err instanceof Error ? err.message : String(err), true);
      return false;
    }
  };

  const handleChooseFromAtPicker = async (rel: string) => {
    if (atQuery) {
      const before = prompt.slice(0, atQuery.start);
      const after = prompt.slice(atQuery.end).replace(/^\s*/, "");
      setPrompt(before && after ? `${before}${after}` : `${before}${after}`);
    }
    setAtQuery(null);
    await attachResolvedPath(rel);
    textareaRef.current?.focus();
  };

  const handleAttachButton = async () => {
    const picked = await ideClient.pickFileDialog();
    if (picked) {
      await attachResolvedPath(picked);
      textareaRef.current?.focus();
      return;
    }
    setShowAttachInput((v) => !v);
  };

  const handlePasteClipboardImageBtn = async () => {
    try {
      const att = await ideClient.aiReadClipboardImage();
      const limitErr = validateAttachmentSetLimits(attachments, att, config.provider);
      if (limitErr) {
        pushSystemNote(limitErr, true);
        return;
      }
      setAttachments((prev) => [...prev, att]);
      pushSystemNote(`Print colado: ${formatChipLabel(att)}`);
    } catch (err) {
      pushSystemNote(err instanceof Error ? err.message : String(err), true);
    }
  };

  const handleTextareaPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.type.startsWith("image/")) {
        e.preventDefault();
        const file = item.getAsFile();
        if (!file) return;
        const mime = item.type;
        if (
          isCreatingJ &&
          !["image/png", "image/jpeg", "image/webp", "image/gif"].includes(mime)
        ) {
          pushSystemNote(
            `Imagem ${mime} não vai para o CreatingJ (aceita png/jpeg/webp/gif).`,
            true,
          );
          return;
        }
        const reader = new FileReader();
        reader.onload = () => {
          const dataUrl = typeof reader.result === "string" ? reader.result : "";
          const b64 = dataUrl.split(",")[1] ?? "";
          if (!b64) return;
          const ext = mime.split("/")[1]?.replace("jpeg", "jpg") ?? "png";
          const nextAtt: AiAttachment = {
            rel: `print-colado-${Date.now()}.${ext}`,
            name: `print-colado.${ext}`,
            kind: "image",
            size: file.size,
            bytes: file.size,
            secret: false,
            outside: false,
            truncated: false,
            dataBase64: b64,
            mime,
            meta: "print colado",
            clipboard: true,
          };
          const limitErr = validateAttachmentSetLimits(attachments, nextAtt, config.provider);
          if (limitErr) {
            pushSystemNote(limitErr, true);
          } else {
            setAttachments((prev) => [...prev, nextAtt]);
          }
        };
        reader.readAsDataURL(file);
        return;
      }
    }
  };

  // Core send + editor actions ----------------------------------------------

  const cycleContext = () => {
    const idx = AI_CONTEXT_OPTIONS.findIndex((c) => c.id === contextKind);
    const next = AI_CONTEXT_OPTIONS[(idx + 1) % AI_CONTEXT_OPTIONS.length];
    setContextKind(next.id);
    onStatusMessage(`Contexto IA: ${next.label}`);
  };

  const runAiRequest = async (opts: {
    kind: "chat" | "explain" | "explain_error" | "test" | "refactor" | "complete";
    userText: string;
    ctxOverride?: AiContextKind;
    instruction?: string;
  }) => {
    if (liteMode) {
      pushSystemNote("Modo Lite não carrega IA.", true);
      return;
    }
    if (!isLoggedIn) {
      setLoginError("Faça login com sua conta CreatingJ antes de enviar.");
      return;
    }
    if (busy) {
      pushSystemNote("Já há um pedido em andamento; use Cancelar.", true);
      return;
    }
    const consented = await ensureConsent();
    if (!consented) return;

    if (!workspaceTrusted) {
      const okTrust = window.confirm(
        `Workspace não confiável.\n\nEnviar este pedido (${opts.userText.slice(0, 80)}) para a IA mesmo assim?`,
      );
      if (!okTrust) {
        pushSystemNote("Envio cancelado (workspace não confiável).");
        return;
      }
    }

    const chosenCtx = opts.ctxOverride ?? contextKind;
    const baseSnapshot = activeContentRef.current;
    let ctxText = "";
    let ctxLabel = "";

    if (chosenCtx === "selection") {
      if (!activeSelection?.text) {
        pushSystemNote('Contexto "seleção" escolhido, mas nada está selecionado no editor.', true);
        return;
      }
      ctxLabel = `seleção L${activeSelection.startLine}-${activeSelection.endLine}`;
      ctxText = `\n\nContexto (seleção de ${activePath ?? "arquivo"}, linhas ${activeSelection.startLine}-${activeSelection.endLine}):\n\`\`\`\n${activeSelection.text.slice(0, 10000)}\n\`\`\``;
    } else if (chosenCtx === "file") {
      if (!activePath) {
        pushSystemNote('Contexto "arquivo atual" escolhido, mas nenhum arquivo está aberto.', true);
        return;
      }
      ctxLabel = activePath.split("/").pop() ?? activePath;
      ctxText = `\n\nContexto (arquivo ${activePath}):\n\`\`\`\n${baseSnapshot.slice(0, 10000)}\n\`\`\``;
    } else if (chosenCtx === "error") {
      if (!activeDiagnostic) {
        pushSystemNote('Contexto "erro atual" escolhido, mas não há diagnóstico ativo.', true);
        return;
      }
      ctxLabel = `erro L${activeDiagnostic.line}`;
      ctxText = `\n\nContexto (erro em ${activePath ?? "arquivo"} linha ${activeDiagnostic.line}): ${activeDiagnostic.message}`;
    }

    const attachContext = buildAttachmentContextBlock(attachments);
    const imageAttachments = attachments
      .filter((a) => a.kind === "image" && a.dataBase64 && a.mime)
      .map((a) => ({
        name: a.name,
        mime: a.mime ?? "image/png",
        dataBase64: a.dataBase64 ?? "",
      }));

    let bodyPrompt = "";
    if (opts.kind === "explain") {
      bodyPrompt = `${SYSTEM_PROMPT_IDE}\n\nExplique isto, o que faz (ou por que acontece) e o que observar:${ctxText}${attachContext}`;
    } else if (opts.kind === "explain_error") {
      bodyPrompt = `${SYSTEM_PROMPT_IDE}\n\nExplique este diagnóstico/erro e como corrigir:${ctxText}${attachContext}`;
    } else if (opts.kind === "test") {
      bodyPrompt = `${SYSTEM_PROMPT_IDE}\n\nEscreva testes unitários objetivos para o código abaixo. Responda somente com o código do teste em um bloco markdown:${ctxText}${attachContext}`;
    } else if (opts.kind === "refactor") {
      const instr = opts.instruction?.trim() || "melhore legibilidade e simplicidade sem mudar o comportamento";
      bodyPrompt = `${SYSTEM_PROMPT_IDE}\n\nRefatore o código abaixo: ${instr}. Responda somente com o código substituto atualizado em um bloco markdown:${ctxText}${attachContext}`;
    } else if (opts.kind === "complete") {
      bodyPrompt = `${SYSTEM_PROMPT_IDE}\n\nComplete o código abaixo mantendo estilo, tipagem e semântica do arquivo:${ctxText}${attachContext}`;
    } else {
      bodyPrompt =
        activeConvId && messages.length > 0
          ? `${opts.userText}${ctxText}${attachContext}`
          : `${SYSTEM_PROMPT_IDE}\n\n${opts.userText}${ctxText}${attachContext}`;
    }

    const attachmentLabels = attachments.map(formatChipLabel);
    const userItem: ChatItem = {
      id: nextItemId(),
      role: "user",
      content: opts.userText,
      contextLabel: ctxLabel || undefined,
      attachmentLabels: attachmentLabels.length > 0 ? attachmentLabels : undefined,
    };

    const reqId = `req-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    activeRequestIdRef.current = reqId;
    const assistantItem: ChatItem = {
      id: reqId,
      role: "assistant",
      content: "",
      streaming: true,
    };

    setMessages((prev) => [...prev, userItem, assistantItem]);
    if (opts.kind === "chat") {
      setAttachments([]);
    }
    setBusy(true);
    setError(null);

    try {
      let convId = activeConvId;
      if (!convId) {
        const titleHint = opts.userText.slice(0, 60) || activePath || "Sessão GrandoJ-IDEA";
        const created = await ideClient.aiCreateConversation(`GrandoJ — ${titleHint}`);
        setConversations((prev) => [created, ...prev]);
        convId = created.id;
        setActiveConvId(created.id);
        setActiveConvTitle(created.title);
      }

      const reply = await ideClient.aiSendMessage(convId, bodyPrompt, {
        requestId: reqId,
        projectId: associatedProject?.id ?? null,
        assistantMode: config.assistant_mode,
        routingPreference: config.routing_preference,
        attachments: imageAttachments,
        strictLength: attachments.length > 0,
      });

      const finalText = reply.content || "(resposta vazia)";
      const modelLine = formatModelLine(reply.modelId, reply.providerId);
      const tokenPart =
        reply.totalTokens !== undefined && reply.totalTokens !== null
          ? `${reply.totalTokens} tokens`
          : null;
      const meta = [modelLine, tokenPart].filter(Boolean).join(" · ") || undefined;

      // Build diff preview if assistant returned code for edit/test/refactor/complete
      let previewProposal: PreviewProposal | undefined;
      const blocks = extractCodeBlocks(finalText);
      const candidateCode =
        blocks.length > 0
          ? blocks[0].code
          : ["refactor", "test", "complete"].includes(opts.kind)
            ? stripCodeFences(finalText)
            : "";

      if (candidateCode.trim()) {
        if (opts.kind === "test") {
          previewProposal = {
            id: nextItemId(),
            kind: "test",
            targetPath: activePath,
            baseContent: baseSnapshot,
            proposedCode: candidateCode,
            hunks: [],
            pendingApproval: true,
          };
        } else if (activePath) {
          const proposedFull =
            chosenCtx === "selection" && activeSelection?.text && baseSnapshot.includes(activeSelection.text)
              ? baseSnapshot.replace(activeSelection.text, candidateCode)
              : candidateCode;
          const hunks = computeDiffHunks(baseSnapshot, proposedFull);
          if (alwaysEdit && hunks.length > 0) {
            const applied = applyAllPendingHunks(activeContentRef.current, hunks);
            if (applied.ok) {
              onApplyCodeToActiveFile(applied.nextText);
              pushSystemNote("✓ edição aplicada (sem perguntar nesta sessão)");
            } else {
              pushSystemNote(applied.message, true);
            }
          } else {
            previewProposal = {
              id: nextItemId(),
              kind: opts.kind === "refactor" ? "refactor" : opts.kind === "complete" ? "complete" : "patch",
              targetPath: activePath,
              baseContent: baseSnapshot,
              proposedCode: proposedFull,
              hunks,
              pendingApproval: true,
            };
          }
        }
      }

      setMessages((prev) =>
        prev.map((m) =>
          m.id === reqId
            ? {
                ...m,
                content: finalText,
                streaming: false,
                meta,
                preview: previewProposal,
              }
            : m,
        ),
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isCancelled = msg.toLowerCase().includes("cancelado");
      setMessages((prev) =>
        prev.map((m) =>
          m.id === reqId
            ? {
                ...m,
                streaming: false,
                cancelled: isCancelled,
                error: !isCancelled,
                content: m.content || (isCancelled ? "(resposta cancelada)" : `Erro: ${msg}`),
              }
            : m,
        ),
      );
    } finally {
      activeRequestIdRef.current = null;
      setBusy(false);
    }
  };

  // Respond to external editor shortcuts / command palette actions
  useEffect(() => {
    if (!externalAction || externalAction.seq === lastExternalSeqRef.current) return;
    lastExternalSeqRef.current = externalAction.seq;
    if (externalAction.kind === "agent") {
      setShowAgentPrompt(true);
      return;
    }
    const ctx: AiContextKind =
      externalAction.kind === "explain_error"
        ? "error"
        : activeSelection?.text
          ? "selection"
          : "file";
    const labels: Record<string, string> = {
      explain: "Explique a seleção ou arquivo atual.",
      explain_error: "Explique o erro/diagnóstico atual.",
      test: "Gere testes para este código.",
      refactor: "Refatore o código selecionado.",
      complete: "Complete o código atual.",
    };
    void runAiRequest({
      kind: externalAction.kind,
      userText: labels[externalAction.kind] ?? externalAction.kind,
      ctxOverride: ctx,
    });
  });

  // Preview hunk handlers ---------------------------------------------------

  const updateMessagePreview = (msgId: string, updater: (p: PreviewProposal) => PreviewProposal) => {
    setMessages((prev) =>
      prev.map((m) => (m.id === msgId && m.preview ? { ...m, preview: updater(m.preview) } : m)),
    );
  };

  const handleAcceptHunk = (msgId: string, hunkId: number) => {
    const msg = messages.find((m) => m.id === msgId);
    if (!msg?.preview) return;
    const res = applyDiffHunk(activeContentRef.current, msg.preview.hunks, hunkId);
    if (!res.ok) {
      pushSystemNote(res.message, true);
      return;
    }
    onApplyCodeToActiveFile(res.nextText);
    const allDone = res.nextHunks.every((h) => h.state !== "pending");
    updateMessagePreview(msgId, (p) => ({
      ...p,
      hunks: res.nextHunks,
      pendingApproval: !allDone,
      decisionLabel: allDone ? "✓ edição aplicada" : p.decisionLabel,
    }));
    pushSystemNote(res.message);
  };

  const handleRejectHunk = (msgId: string, hunkId: number) => {
    const msg = messages.find((m) => m.id === msgId);
    if (!msg?.preview) return;
    const res = rejectDiffHunk(msg.preview.hunks, hunkId);
    if (!res.ok) {
      pushSystemNote(res.message, true);
      return;
    }
    const allDone = res.nextHunks.every((h) => h.state !== "pending");
    updateMessagePreview(msgId, (p) => ({
      ...p,
      hunks: res.nextHunks,
      pendingApproval: !allDone,
      decisionLabel: allDone ? "✗ preview concluído" : p.decisionLabel,
    }));
    pushSystemNote(res.message);
  };

  const handleApprovalDecide = (
    msgId: string,
    choice: "yes" | "always" | "no" | "instruct",
  ) => {
    const msg = messages.find((m) => m.id === msgId);
    if (!msg?.preview) return;
    if (choice === "instruct") {
      setPendingRefactorId(msgId);
      setRefactorFollowupText("");
      return;
    }
    if (choice === "no") {
      updateMessagePreview(msgId, (p) => ({
        ...p,
        pendingApproval: false,
        decisionLabel: "✗ edição recusada",
      }));
      pushSystemNote("Edição recusada; nada foi aplicado.");
      return;
    }
    if (choice === "always") {
      setAlwaysEdit(true);
    }
    if (msg.preview.kind === "test" && onOpenGeneratedTab) {
      const baseName = activePath?.split("/").pop() ?? "codigo";
      onOpenGeneratedTab(`test_${baseName}`, msg.preview.proposedCode);
      updateMessagePreview(msgId, (p) => ({
        ...p,
        pendingApproval: false,
        decisionLabel: "✓ teste aberto em nova aba",
      }));
      return;
    }
    const res = applyAllPendingHunks(activeContentRef.current, msg.preview.hunks);
    if (!res.ok) {
      pushSystemNote(res.message, true);
      return;
    }
    onApplyCodeToActiveFile(res.nextText);
    updateMessagePreview(msgId, (p) => ({
      ...p,
      hunks: res.nextHunks,
      pendingApproval: false,
      decisionLabel: "✓ edição aceita",
    }));
    pushSystemNote(res.message);
  };

  // Agent handlers ----------------------------------------------------------

  const handleRequestAgentPlan = async () => {
    if (!associatedProject) {
      pushSystemNote(
        "Associe um projeto CreatingJ a este workspace antes do agente ([Projetos] ou [Criar projeto]).",
        true,
      );
      return;
    }
    const goal = agentGoalInput.trim() || prompt.trim();
    if (!goal) {
      setShowAgentPrompt(true);
      return;
    }
    const consented = await ensureConsent();
    if (!consented) return;

    setShowAgentPrompt(false);
    setAgentGoalInput("");
    setBusy(true);
    try {
      const workspaceFilesPayload = attachments
        .filter((a) => a.kind === "text" && typeof a.content === "string")
        .map((a) => ({ path: a.rel, content: a.content ?? "" }));
      const run = await ideClient.aiAgentRun(associatedProject.id, {
        goal,
        workspaceFiles: workspaceFilesPayload,
        includeProjectRag: true,
        ragTopK: 5,
      });
      setAgentRun(run);
      setLastEvidence(null);
      setMessages((prev) => [
        ...prev,
        { id: nextItemId(), role: "user", content: `Agente, planeje: ${goal}` },
        {
          id: nextItemId(),
          role: "system",
          content: `Plano recebido do servidor: ${run.proposals.length} proposta(s). Nada foi executado — aprove/rejeite ou [Executar aqui] nesta máquina, com confirmação.`,
        },
      ]);
    } catch (err) {
      pushSystemNote(err instanceof Error ? err.message : String(err), true);
    } finally {
      setBusy(false);
    }
  };

  const handleDecideServerProposal = async (proposal: AgentProposal, approved: boolean) => {
    if (!associatedProject || !agentRun?.id || !proposal.id) {
      pushSystemNote("Proposta sem identificação para decidir no servidor.", true);
      return;
    }
    try {
      await ideClient.aiAgentDecide(associatedProject.id, agentRun.id, proposal.id, approved);
      const label = approved ? "aprovada" : "rejeitada";
      setAgentRun((prev) =>
        prev
          ? {
              ...prev,
              proposals: prev.proposals.map((p) =>
                p.id === proposal.id ? { ...p, decision: label } : p,
              ),
            }
          : prev,
      );
      pushSystemNote(
        `Proposta #${proposal.stepIndex ?? "?"} ${label} no servidor${
          approved ? " — executar continua sendo aqui, com sua confirmação." : ""
        }`,
      );
    } catch (err) {
      pushSystemNote(err instanceof Error ? err.message : String(err), true);
    }
  };

  const handleExecuteProposalLocal = async (proposal: AgentProposal, skipConfirm = false) => {
    if (proposal.decision === "rejeitada") {
      pushSystemNote("Proposta rejeitada não executa; peça um plano novo se mudou de ideia.", true);
      return;
    }
    if (!workspaceTrusted) {
      pushSystemNote(
        "Workspace em Modo Seguro: confie no workspace antes de executar propostas locais.",
        true,
      );
      onRequestTrustWorkspace?.();
      return;
    }
    const targetDesc = proposal.command ?? proposal.targetPath ?? proposal.toolName;
    if (!skipConfirm && !alwaysExecuteAgent) {
      const ok = window.confirm(
        `Executar nesta máquina (não no servidor)?\n\n[${proposal.toolName}] ${targetDesc}\n\nWorkspace confiável, regra segura aplicável. A saída vira evidência local no chat.`,
      );
      if (!ok) {
        pushSystemNote("Execução cancelada por você; nada foi rodado.");
        return;
      }
    }
    try {
      const res = await ideClient.aiAgentExecuteLocal(proposal);
      setLastEvidence(res.evidence);
      pushSystemNote(res.evidence, !res.ok);
    } catch (err) {
      pushSystemNote(err instanceof Error ? err.message : String(err), true);
    }
  };

  const handleAttachEvidenceToChat = async () => {
    if (!lastEvidence) return;
    const shot = extractScreenshotPathFromEvidence(lastEvidence);
    if (shot) {
      await attachResolvedPath(shot);
    }
    setPrompt((prev) => (prev.trim() ? `${prev}\n\n${lastEvidence}` : lastEvidence));
    textareaRef.current?.focus();
  };

  // Slash & Send ------------------------------------------------------------

  const runSlashCommand = (name: string) => {
    setPrompt("");
    switch (name) {
      case "nova":
        startNewConversation();
        break;
      case "historico":
        void openHistoryView();
        break;
      case "explicar":
        void runAiRequest({
          kind: "explain",
          userText: "Explique a seleção ou arquivo atual.",
          ctxOverride: activeSelection?.text ? "selection" : activeDiagnostic ? "error" : "file",
        });
        break;
      case "teste":
        void runAiRequest({
          kind: "test",
          userText: "Gere um teste para este código.",
          ctxOverride: activeSelection?.text ? "selection" : "file",
        });
        break;
      case "refatorar":
        void runAiRequest({
          kind: "refactor",
          userText: "Refatore o código atual.",
          ctxOverride: activeSelection?.text ? "selection" : "file",
        });
        break;
      case "completar":
        void runAiRequest({
          kind: "complete",
          userText: "Complete o código atual.",
          ctxOverride: "file",
        });
        break;
      case "contexto":
        cycleContext();
        break;
      case "agente":
        setShowAgentPrompt(true);
        break;
      case "ajuda":
        pushSystemNote(
          "Enter envia · Shift+Enter quebra linha · @ anexa arquivo do projeto · Ctrl+V cola imagem · / comandos · 1/2/3 decidem edição ou agente",
        );
        break;
      default:
        pushSystemNote(`Comando desconhecido: /${name} (veja /ajuda)`, true);
    }
  };

  const handleComposerSend = async () => {
    if (atQuery && atPickerItems.length > 0) {
      void handleChooseFromAtPicker(atPickerItems[atSelectedIdx] ?? atPickerItems[0]);
      return;
    }
    const trimmed = prompt.trim();
    const slash = trimmed.match(/^\/(\S+)$/);
    if (slash) {
      runSlashCommand(slash[1].toLowerCase());
      return;
    }
    if (!trimmed && attachments.length === 0) {
      pushSystemNote("Escreva uma mensagem ou anexe um arquivo com @.");
      return;
    }
    const consented = await ensureConsent();
    if (!consented) {
      return;
    }
    const finalText = trimmed || "Veja o(s) arquivo(s) anexado(s).";
    setPrompt("");
    setAtQuery(null);
    void runAiRequest({ kind: "chat", userText: finalText });
  };

  const handleComposerKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (atQuery && atPickerItems.length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setAtSelectedIdx((i) => Math.min(atPickerItems.length - 1, i + 1));
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setAtSelectedIdx((i) => Math.max(0, i - 1));
        return;
      }
      if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) {
        e.preventDefault();
        void handleChooseFromAtPicker(atPickerItems[atSelectedIdx] ?? atPickerItems[0]);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setAtQuery(null);
        return;
      }
    }
    if (e.key === "Enter" && !e.shiftKey && !e.ctrlKey) {
      e.preventDefault();
      handleComposerSend();
    }
  };

  const handlePromptChange = (val: string, selStart: number | null) => {
    setPrompt(val);
    const pos = selStart ?? val.length;
    const match = extractAtQuery(val, pos);
    setAtQuery(match);
    setAtSelectedIdx(0);
  };

  const activeContextLabel =
    AI_CONTEXT_OPTIONS.find((c) => c.id === contextKind)?.label ?? "sem contexto";

  return (
    <div className="ai-panel">
      {/* Header enxuto estilo GrandoJ-TUI */}
      <div className="panel-header git-header ai-tui-header">
        <span className="ai-tui-title">
          <Sparkles size={13} className="ai-accent-icon" />
          <span>IA</span>
          {activeConvTitle ? <span className="ai-conv-subtitle"> · {activeConvTitle}</span> : null}
        </span>
        <div className="ai-header-actions">
          <span className={`ai-status-pill ${isLoggedIn ? "is-online" : ""}`}>
            {liteMode ? "Modo Lite" : statusLabel}
          </span>
          <button
            type="button"
            className={`mini-btn ${view === "history" ? "is-accent" : ""}`}
            title="Conversas anteriores (Histórico)"
            disabled={liteMode}
            onClick={() => (view === "history" ? setView("chat") : void openHistoryView())}
          >
            <History size={11} />
          </button>
          <button
            type="button"
            className="mini-btn"
            title="Nova conversa"
            disabled={liteMode}
            onClick={startNewConversation}
          >
            <Plus size={11} />
          </button>
          <button
            type="button"
            className={`mini-btn ${showConfigDrawer ? "is-accent" : ""}`}
            title="Configurações CreatingJ / Conta"
            disabled={liteMode}
            onClick={() => setShowConfigDrawer((v) => !v)}
          >
            <Settings2 size={11} />
          </button>
        </div>
      </div>

      {liteMode ? (
        <div className="ai-card-note">
          <strong>Modo Lite ativo</strong>
          <p>
            IA indisponível no modo Lite: o Lite não carrega IA. Edição, busca e explorador seguem
            leves.
          </p>
        </div>
      ) : (
        <>
          {/* Config drawer retrátil */}
          {showConfigDrawer ? (
            <div className="ai-config-box">
              <div className="ai-config-row">
                <select
                  aria-label="Provedor IA"
                  value={config.provider}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      provider: e.target.value === "openai" ? "openai" : "creatingj",
                    })
                  }
                >
                  <option value="creatingj">CreatingJ (Padrão)</option>
                  <option value="openai">OpenAI-compatible</option>
                </select>
                <input
                  type="text"
                  value={config.model_id}
                  onChange={(e) => setConfig({ ...config, model_id: e.target.value })}
                  placeholder="Modelo opcional (vazio = padrão servidor)"
                  aria-label="Modelo opcional"
                />
              </div>
              <input
                type="text"
                value={config.api_base_url}
                onChange={(e) => setConfig({ ...config, api_base_url: e.target.value })}
                placeholder="URL da API CreatingJ (https://api-creatingj.jgnx.com.br)"
                aria-label="URL da API CreatingJ"
              />
              <input
                type="text"
                value={config.web_app_url}
                onChange={(e) => setConfig({ ...config, web_app_url: e.target.value })}
                placeholder="URL Web CreatingJ (PKCE)"
                aria-label="URL Web CreatingJ"
              />
              <input
                type="password"
                value={config.access_token}
                onChange={(e) => setConfig({ ...config, access_token: e.target.value })}
                placeholder="Access Token CreatingJ (opcional se usar Email/PKCE)"
                aria-label="Access Token CreatingJ"
              />
              <div className="ai-config-actions">
                <button
                  type="button"
                  className="mini-btn is-accent"
                  disabled={authBusy}
                  onClick={() => void handlePkceLogin()}
                >
                  <KeyRound size={11} /> {authBusy ? "Autenticando..." : "Login PKCE"}
                </button>
                <button
                  type="button"
                  className="mini-btn"
                  disabled={authBusy || !config.refresh_token}
                  onClick={() => void ideClient.aiRefreshToken().then(setConfig)}
                >
                  <RefreshCw size={11} /> Renovar
                </button>
                <button
                  type="button"
                  className="mini-btn"
                  onClick={() => void saveAndTestConnection()}
                >
                  <CheckCircle2 size={11} /> Salvar &amp; Testar
                </button>
                {isLoggedIn && isCreatingJ ? (
                  <button
                    type="button"
                    className="mini-btn"
                    onClick={() => void handleLogout()}
                  >
                    <LogOut size={11} /> Sair
                  </button>
                ) : null}
              </div>
              <div className="ai-cli-health">
                Consentimento: {hasConsent ? "registrado" : "pendente"}
              </div>
              {cliHealth ? <div className="ai-cli-health">{cliHealth.statusLine}</div> : null}
            </div>
          ) : null}

          {/* Cartão de Login CreatingJ quando sem sessão */}
          {isCreatingJ && !isLoggedIn ? (
            <div className="ai-card-note">
              <strong>Faça login com sua conta CreatingJ para conversar.</strong>
              <p className="ai-muted-text">
                Sem login nenhuma chamada acontece; a senha nunca é salva.
              </p>
              {loginError ? <div className="git-error">{loginError}</div> : null}
              <div className="ai-login-form">
                <input
                  type="email"
                  value={loginEmail}
                  onChange={(e) => setLoginEmail(e.target.value)}
                  placeholder="Email CreatingJ"
                  aria-label="Email CreatingJ"
                />
                <input
                  type="password"
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  placeholder="Senha CreatingJ"
                  aria-label="Senha CreatingJ"
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void handlePasswordLogin();
                    }
                  }}
                />
                <div className="ai-config-actions">
                  <button
                    type="button"
                    className="mini-btn is-accent"
                    disabled={authBusy || !loginEmail.trim() || !loginPassword}
                    onClick={() => void handlePasswordLogin()}
                  >
                    <KeyRound size={11} /> {authBusy ? "Entrando..." : "Entrar"}
                  </button>
                  <button
                    type="button"
                    className="mini-btn"
                    disabled={authBusy}
                    onClick={() => void handlePkceLogin()}
                  >
                    Login PKCE (Navegador)
                  </button>
                </div>
              </div>
            </div>
          ) : null}

          {/* Consentimento explícito */}
          {showConsentModal ? (
            <div className="ai-consent-card">
              <pre className="ai-consent-text">{consentText}</pre>
              <div className="ai-config-actions">
                <button
                  type="button"
                  className="mini-btn is-accent"
                  onClick={() => void handleConfirmConsent()}
                >
                  <ShieldCheck size={11} /> Ligar a IA (Concordo)
                </button>
                <button
                  type="button"
                  className="mini-btn"
                  onClick={() => {
                    setShowConsentModal(false);
                    pushSystemNote("IA não ligada: consentimento recusado.");
                  }}
                >
                  Não ligar
                </button>
              </div>
            </div>
          ) : null}

          {/* View Histórico */}
          {view === "history" ? (
            <div className="ai-history-view">
              <div className="ai-history-toolbar">
                <button type="button" className="mini-btn" onClick={() => setView("chat")}>
                  ← Voltar
                </button>
                <button type="button" className="mini-btn is-accent" onClick={startNewConversation}>
                  + Nova conversa
                </button>
              </div>
              <div className="ai-history-list">
                {conversations.length === 0 && localChats.length === 0 ? (
                  <div className="task-empty">Nenhuma conversa ainda. Comece uma nova com [+].</div>
                ) : null}
                {conversations.map((conv) => (
                  <button
                    key={conv.id}
                    type="button"
                    className={`ai-history-item ${conv.id === activeConvId ? "is-active" : ""}`}
                    onClick={() => void openServerConversation(conv)}
                  >
                    <span>◷ {conv.title}</span>
                    {conv.updatedAt ? (
                      <small>{conv.updatedAt.slice(0, 10)}</small>
                    ) : null}
                  </button>
                ))}
                {localChats.map((lc, idx) => (
                  <button
                    key={`${lc.title}-${idx}`}
                    type="button"
                    className="ai-history-item"
                    onClick={() => openArchivedChat(lc)}
                  >
                    <span>◷ {lc.title}</span>
                    <small>nesta sessão</small>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <>
              {/* Ações rápidas do editor */}
              <div className="ai-quick-actions">
                <button
                  type="button"
                  className="mini-btn"
                  disabled={!activePath || busy}
                  onClick={() =>
                    void runAiRequest({
                      kind: "explain",
                      userText: "Explique a seleção ou arquivo atual.",
                      ctxOverride: activeSelection?.text ? "selection" : "file",
                    })
                  }
                >
                  Explicar
                </button>
                <button
                  type="button"
                  className="mini-btn"
                  disabled={!activeDiagnostic || busy}
                  onClick={() =>
                    void runAiRequest({
                      kind: "explain_error",
                      userText: "Explique o diagnóstico atual.",
                      ctxOverride: "error",
                    })
                  }
                >
                  Erro
                </button>
                <button
                  type="button"
                  className="mini-btn"
                  disabled={!activePath || busy}
                  onClick={() =>
                    void runAiRequest({
                      kind: "refactor",
                      userText: "Refatore o código selecionado.",
                      ctxOverride: activeSelection?.text ? "selection" : "file",
                    })
                  }
                >
                  Refatorar
                </button>
                <button
                  type="button"
                  className="mini-btn"
                  disabled={!activePath || busy}
                  onClick={() =>
                    void runAiRequest({
                      kind: "test",
                      userText: "Gere testes para este código.",
                      ctxOverride: activeSelection?.text ? "selection" : "file",
                    })
                  }
                >
                  Gerar Teste
                </button>
                <button
                  type="button"
                  className="mini-btn"
                  disabled={!activePath || busy}
                  onClick={() =>
                    void runAiRequest({
                      kind: "complete",
                      userText: "Complete o código atual.",
                      ctxOverride: "file",
                    })
                  }
                >
                  Completar
                </button>
              </div>

              {/* Barra CreatingJ: Modo, Roteamento, Projeto, Cota e Agente */}
              {isCreatingJ && isLoggedIn ? (
                <div className="ai-cj-controls">
                  <div className="ai-cj-row">
                    <span className="ai-cj-label">Modo:</span>
                    <div className="ai-pill-group">
                      {ASSISTANT_MODES.map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          className={`ai-pill-btn ${config.assistant_mode === m.id ? "is-active" : ""}`}
                          onClick={() => void handleModeChange(m.id)}
                        >
                          {config.assistant_mode === m.id ? "● " : "○ "}
                          {m.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="ai-cj-row">
                    <span className="ai-cj-label">Roteamento:</span>
                    <div className="ai-pill-group">
                      {ROUTING_PREFERENCES.map((r) => (
                        <button
                          key={r.id}
                          type="button"
                          className={`ai-pill-btn ${config.routing_preference === r.id ? "is-active" : ""}`}
                          onClick={() => void handleRoutingChange(r.id)}
                        >
                          {config.routing_preference === r.id ? "● " : "○ "}
                          {r.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="ai-cj-row ai-cj-project-row">
                    <span className="ai-cj-label">Projeto:</span>
                    <span className="ai-project-name">
                      {associatedProject ? associatedProject.name : "(nenhum associado)"}
                    </span>
                    <button
                      type="button"
                      className="mini-btn"
                      onClick={() => void openProjectsSelector()}
                    >
                      <FolderGit2 size={11} /> Projetos
                    </button>
                    <button
                      type="button"
                      className="mini-btn"
                      onClick={() => setShowCreateProject((v) => !v)}
                    >
                      + Projeto
                    </button>
                    <button
                      type="button"
                      className="mini-btn"
                      onClick={() => void refreshUsage()}
                    >
                      Uso/cota
                    </button>
                  </div>
                  {usageLine ? <div className="ai-usage-line">{usageLine}</div> : null}
                  {usageError ? <div className="git-error">{usageError}</div> : null}

                  <div className="ai-cj-row ai-cj-agent-row">
                    <span className="ai-cj-label">Agente:</span>
                    <button
                      type="button"
                      className="mini-btn is-accent"
                      disabled={busy}
                      onClick={() => setShowAgentPrompt((v) => !v)}
                    >
                      <Bot size={11} /> Pedir plano
                    </button>
                    {agentRun?.id ? (
                      <button
                        type="button"
                        className="mini-btn"
                        onClick={() => {
                          if (!associatedProject || !agentRun.id) return;
                          void ideClient
                            .aiAgentCancel(associatedProject.id, agentRun.id)
                            .then(() => {
                              setAgentRun((r) => (r ? { ...r, status: "CANCELADO" } : r));
                              pushSystemNote("Run do agente cancelado no servidor.");
                            })
                            .catch((e) =>
                              pushSystemNote(e instanceof Error ? e.message : String(e), true),
                            );
                        }}
                      >
                        Cancelar run
                      </button>
                    ) : null}
                    {lastEvidence ? (
                      <button
                        type="button"
                        className="mini-btn"
                        onClick={() => void handleAttachEvidenceToChat()}
                      >
                        Anexar evidência ao chat
                      </button>
                    ) : null}
                  </div>
                </div>
              ) : null}

              {/* Modal inline Projetos */}
              {showProjectsModal ? (
                <div className="ai-inline-modal">
                  <div className="ai-modal-head">
                    <span>Projetos CreatingJ</span>
                    <button
                      type="button"
                      className="mini-btn"
                      onClick={() => setShowProjectsModal(false)}
                    >
                      <X size={11} />
                    </button>
                  </div>
                  {associatedProject ? (
                    <button
                      type="button"
                      className="ai-picker-row"
                      onClick={() => void handleSelectProject(null)}
                    >
                      Desassociar ({associatedProject.name})
                    </button>
                  ) : null}
                  {(projectsList ?? []).length === 0 ? (
                    <div className="ai-muted-text">Nenhum projeto encontrado; crie um novo.</div>
                  ) : (
                    projectsList?.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        className={`ai-picker-row ${associatedProject?.id === p.id ? "is-selected" : ""}`}
                        onClick={() => void handleSelectProject(p)}
                      >
                        <span>{p.name}</span>
                        {associatedProject?.id === p.id ? <small>ativo</small> : null}
                      </button>
                    ))
                  )}
                </div>
              ) : null}

              {/* Form criar projeto */}
              {showCreateProject ? (
                <div className="ai-inline-modal">
                  <div className="ai-modal-head">
                    <span>Criar projeto CreatingJ</span>
                    <button
                      type="button"
                      className="mini-btn"
                      onClick={() => setShowCreateProject(false)}
                    >
                      <X size={11} />
                    </button>
                  </div>
                  <div className="ai-inline-form">
                    <input
                      type="text"
                      value={newProjectName}
                      onChange={(e) => setNewProjectName(e.target.value)}
                      placeholder="Nome do projeto CreatingJ..."
                    />
                    <button
                      type="button"
                      className="mini-btn is-accent"
                      onClick={() => void handleCreateProject()}
                    >
                      Criar
                    </button>
                  </div>
                </div>
              ) : null}

              {/* Form instrução do agente */}
              {showAgentPrompt ? (
                <div className="ai-inline-modal">
                  <div className="ai-modal-head">
                    <span>Instrução para o Agente (RAG + anexos)</span>
                    <button
                      type="button"
                      className="mini-btn"
                      onClick={() => setShowAgentPrompt(false)}
                    >
                      <X size={11} />
                    </button>
                  </div>
                  <div className="ai-inline-form">
                    <input
                      type="text"
                      value={agentGoalInput}
                      onChange={(e) => setAgentGoalInput(e.target.value)}
                      placeholder="Ex: verifique os testes e proponha correção..."
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          void handleRequestAgentPlan();
                        }
                      }}
                    />
                    <button
                      type="button"
                      className="mini-btn is-accent"
                      disabled={busy}
                      onClick={() => void handleRequestAgentPlan()}
                    >
                      Planejar
                    </button>
                  </div>
                </div>
              ) : null}

              {error ? <div className="git-error">{error}</div> : null}

              {/* Área de mensagens + propostas do agente */}
              <div className="ai-messages">
                {messages.length === 0 && !agentRun ? (
                  <div className="ai-empty-tui">
                    <div className="ai-empty-logo">GJ_</div>
                    <div className="ai-empty-title">Como posso ajudar?</div>
                    <div className="ai-empty-sub">Peça uma edição ou faça uma pergunta.</div>
                  </div>
                ) : null}

                {messages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`ai-bubble is-${msg.role} ${msg.error ? "is-error" : ""}`}
                  >
                    <div className="ai-role">
                      {msg.role === "user"
                        ? "▎ Você"
                        : msg.role === "assistant"
                          ? msg.streaming
                            ? `✦ IA · respondendo ${SPINNER_FRAMES[spinnerIdx]}`
                            : "✦ IA"
                          : "▎ Nota local"}
                    </div>

                    {msg.contextLabel ? (
                      <div className="ai-msg-chip">[contexto anexado: {msg.contextLabel}]</div>
                    ) : null}
                    {msg.attachmentLabels ? (
                      <div className="ai-msg-chip">
                        [anexos: {msg.attachmentLabels.join("; ")}]
                      </div>
                    ) : null}

                    <pre className="ai-text">
                      {msg.streaming && !msg.content
                        ? `pensando ${SPINNER_FRAMES[spinnerIdx]}`
                        : msg.content}
                      {msg.streaming && msg.content ? " ▍" : null}
                    </pre>

                    {/* Preview com diff por hunk + cartão de aprovação */}
                    {msg.preview ? (
                      <div className="ai-diff-box">
                        <div className="ai-diff-header">
                          <span>
                            <FileDiff size={11} />{" "}
                            {msg.preview.kind === "test"
                              ? "Teste gerado (aba nova)"
                              : `Proposta em ${msg.preview.targetPath ?? "arquivo"} (${msg.preview.hunks.length} hunk(s))`}
                          </span>
                          {msg.preview.pendingApproval ? (
                            <div className="ai-diff-buttons">
                              <button
                                type="button"
                                className="mini-btn is-accent"
                                onClick={() => handleApprovalDecide(msg.id, "yes")}
                              >
                                <Check size={11} />{" "}
                                {msg.preview.kind === "test" ? "Abrir em Nova Aba" : "1 Sim"}
                              </button>
                              {msg.preview.kind !== "test" ? (
                                <button
                                  type="button"
                                  className="mini-btn"
                                  onClick={() => handleApprovalDecide(msg.id, "always")}
                                >
                                  2 Sempre na sessão
                                </button>
                              ) : null}
                              <button
                                type="button"
                                className="mini-btn"
                                onClick={() => handleApprovalDecide(msg.id, "no")}
                              >
                                3 Não
                              </button>
                              {msg.preview.kind !== "test" ? (
                                <button
                                  type="button"
                                  className="mini-btn"
                                  onClick={() => handleApprovalDecide(msg.id, "instruct")}
                                >
                                  Dizer o que fazer…
                                </button>
                              ) : null}
                            </div>
                          ) : msg.preview.decisionLabel ? (
                            <span className="ai-decision-tag">{msg.preview.decisionLabel}</span>
                          ) : null}
                        </div>

                        {pendingRefactorId === msg.id ? (
                          <div className="ai-inline-form">
                            <input
                              type="text"
                              value={refactorFollowupText}
                              onChange={(e) => setRefactorFollowupText(e.target.value)}
                              placeholder="Nova instrução para refatorar..."
                            />
                            <button
                              type="button"
                              className="mini-btn is-accent"
                              onClick={() => {
                                const instr = refactorFollowupText.trim();
                                setPendingRefactorId(null);
                                if (!instr) return;
                                void runAiRequest({
                                  kind: "refactor",
                                  userText: `Refatorar: ${instr}`,
                                  instruction: instr,
                                  ctxOverride: activeSelection?.text ? "selection" : "file",
                                });
                              }}
                            >
                              Enviar
                            </button>
                          </div>
                        ) : null}

                        {msg.preview.hunks.map((hunk) => (
                          <div key={hunk.id} className="ai-hunk-block">
                            <div className="ai-hunk-bar">
                              <span>
                                Hunk {hunk.id}/{msg.preview?.hunks.length} (L{hunk.oldStart + 1}) ·{" "}
                                {hunk.state === "pending"
                                  ? "aguardando"
                                  : hunk.state === "accepted"
                                    ? "aceito"
                                    : "rejeitado"}
                              </span>
                              {hunk.state === "pending" ? (
                                <div className="ai-diff-buttons">
                                  <button
                                    type="button"
                                    className="mini-btn is-accent"
                                    onClick={() => handleAcceptHunk(msg.id, hunk.id)}
                                  >
                                    Aceitar hunk {hunk.id}
                                  </button>
                                  <button
                                    type="button"
                                    className="mini-btn"
                                    onClick={() => handleRejectHunk(msg.id, hunk.id)}
                                  >
                                    Rejeitar hunk {hunk.id}
                                  </button>
                                </div>
                              ) : null}
                            </div>
                            <pre className="ai-diff-preview">
                              {hunk.oldLines.map((l, idx) => (
                                <div key={`d-${idx}`} className="diff-line diff-del">
                                  - {l}
                                </div>
                              ))}
                              {hunk.newLines.map((l, idx) => (
                                <div key={`a-${idx}`} className="diff-line diff-add">
                                  + {l}
                                </div>
                              ))}
                            </pre>
                          </div>
                        ))}
                      </div>
                    ) : null}

                    {msg.meta ? <div className="ai-meta">{msg.meta}</div> : null}
                  </div>
                ))}

                {/* Propostas do Agente CreatingJ */}
                {agentRun ? (
                  <div className="ai-agent-run-box">
                    <div className="ai-agent-run-title">
                      Run do agente {agentRun.status ? `· ${agentRun.status}` : ""} (
                      {agentRun.proposals.length} proposta(s))
                    </div>
                    {agentRun.summary ? (
                      <div className="ai-muted-text">{agentRun.summary}</div>
                    ) : null}
                    {agentRun.proposals.map((prop, idx) => {
                      const detail = prop.command ?? prop.targetPath ?? prop.pattern ?? "";
                      return (
                        <div key={prop.id ?? idx} className="ai-proposal-card">
                          <div className="ai-proposal-head">
                            <strong>
                              {idx + 1}. {prop.stepIndex ? `#${prop.stepIndex} ` : ""}
                              {prop.toolName} {detail}
                            </strong>
                            {prop.decision ? (
                              <span className="ai-decision-tag">{prop.decision}</span>
                            ) : null}
                          </div>
                          {prop.rationale ? (
                            <div className="ai-proposal-line">motivo: {prop.rationale}</div>
                          ) : null}
                          <div className="ai-proposal-line">política: {prop.policyLine}</div>
                          <div className="ai-proposal-actions">
                            <button
                              type="button"
                              className="mini-btn is-accent"
                              onClick={() => void handleExecuteProposalLocal(prop, false)}
                            >
                              <Play size={11} /> 1 Sim — Executar aqui
                            </button>
                            <button
                              type="button"
                              className="mini-btn"
                              onClick={() => {
                                setAlwaysExecuteAgent(true);
                                void handleExecuteProposalLocal(prop, true);
                              }}
                            >
                              2 Sim, sessão
                            </button>
                            {prop.id ? (
                              <>
                                <button
                                  type="button"
                                  className="mini-btn"
                                  onClick={() => void handleDecideServerProposal(prop, true)}
                                >
                                  Aprovar no servidor
                                </button>
                                <button
                                  type="button"
                                  className="mini-btn"
                                  onClick={() => void handleDecideServerProposal(prop, false)}
                                >
                                  3 Rejeitar
                                </button>
                              </>
                            ) : null}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : null}

                <div ref={messagesEndRef} />
              </div>

              {/* Gate de confirmação para anexo fora do projeto / segredo */}
              {pendingAttachGate ? (
                <div className="ai-inline-modal is-warning">
                  <div className="ai-modal-head">
                    <span>
                      <AlertTriangle size={12} />{" "}
                      {pendingAttachGate.gate === "secret"
                        ? "Confirmação forte de segredo"
                        : "Confirmação de anexo"}
                    </span>
                    <button
                      type="button"
                      className="mini-btn"
                      onClick={() => setPendingAttachGate(null)}
                    >
                      <X size={11} />
                    </button>
                  </div>
                  <pre className="ai-consent-text">{pendingAttachGate.summary}</pre>
                  {pendingAttachGate.gate === "secret" ? (
                    <div className="ai-inline-form">
                      <input
                        type="text"
                        value={secretConfirmText}
                        onChange={(e) => setSecretConfirmText(e.target.value)}
                        placeholder='Digite "ANEXAR" para confirmar'
                      />
                      <button
                        type="button"
                        className="mini-btn is-accent"
                        disabled={secretConfirmText !== "ANEXAR"}
                        onClick={() =>
                          void attachResolvedPath(
                            pendingAttachGate.rawPath,
                            true,
                            true,
                          )
                        }
                      >
                        Anexar segredo
                      </button>
                    </div>
                  ) : (
                    <div className="ai-config-actions">
                      <button
                        type="button"
                        className="mini-btn is-accent"
                        onClick={() =>
                          void attachResolvedPath(
                            pendingAttachGate.rawPath,
                            true,
                            false,
                          )
                        }
                      >
                        Anexar mesmo assim
                      </button>
                      <button
                        type="button"
                        className="mini-btn"
                        onClick={() => setPendingAttachGate(null)}
                      >
                        Não anexar
                      </button>
                    </div>
                  )}
                </div>
              ) : null}

              {/* Campo anexar por caminho */}
              {showAttachInput ? (
                <div className="ai-inline-form">
                  <input
                    type="text"
                    value={attachPathInput}
                    onChange={(e) => setAttachPathInput(e.target.value)}
                    placeholder="Caminho do arquivo/documento/imagem (ex: src/App.tsx ou ~/doc.pdf)"
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && attachPathInput.trim()) {
                        e.preventDefault();
                        void attachResolvedPath(attachPathInput);
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="mini-btn is-accent"
                    onClick={() => void attachResolvedPath(attachPathInput)}
                  >
                    Anexar
                  </button>
                </div>
              ) : null}

              {/* Chips de anexos */}
              {attachments.length > 0 ? (
                <div className="ai-chips-bar">
                  {attachments.map((att, idx) => (
                    <span
                      key={`${att.rel}-${idx}`}
                      className={`ai-attach-chip ${att.secret ? "is-secret" : ""}`}
                    >
                      <span>{formatChipLabel(att)}</span>
                      <button
                        type="button"
                        aria-label={`Remover anexo ${att.rel}`}
                        onClick={() =>
                          setAttachments((prev) => prev.filter((_, i) => i !== idx))
                        }
                      >
                        <X size={10} />
                      </button>
                    </span>
                  ))}
                </div>
              ) : null}

              {/* Seletor @ acima do compositor */}
              {atQuery ? (
                <div className="ai-at-picker">
                  <div className="ai-picker-meta">
                    @ anexar arquivo do projeto: &quot;{atQuery.query}&quot; · ↑↓ escolhe · Enter/Tab
                    anexa
                  </div>
                  {atPickerItems.length === 0 ? (
                    <div className="ai-muted-text">
                      Nenhum arquivo do projeto casa com &quot;{atQuery.query}&quot; (respeita
                      .gitignore).
                    </div>
                  ) : (
                    atPickerItems.slice(0, 8).map((rel, i) => {
                      const tag = classifyPathTag(rel);
                      return (
                        <button
                          key={rel}
                          type="button"
                          className={`ai-picker-row ${i === atSelectedIdx ? "is-selected" : ""}`}
                          onClick={() => void handleChooseFromAtPicker(rel)}
                        >
                          <span>
                            {i === atSelectedIdx ? "› " : "  "}
                            {rel}
                          </span>
                          {tag ? <small className={`ai-tag is-${tag}`}>[{tag}]</small> : null}
                        </button>
                      );
                    })
                  )}
                </div>
              ) : null}

              {/* Menu / comandos acima do compositor */}
              {filteredSlashCommands.length > 0 && !atQuery ? (
                <div className="ai-slash-picker">
                  {filteredSlashCommands.map((cmd) => (
                    <button
                      key={cmd.name}
                      type="button"
                      className="ai-picker-row"
                      onClick={() => runSlashCommand(cmd.name)}
                    >
                      <span>
                        <strong>/{cmd.name}</strong> {cmd.desc}
                      </span>
                    </button>
                  ))}
                </div>
              ) : null}

              {/* Compositor arredondado estilo GrandoJ-TUI */}
              <div className="ai-composer-box">
                <textarea
                  ref={textareaRef}
                  rows={2}
                  value={prompt}
                  disabled={!isLoggedIn}
                  onChange={(e) => handlePromptChange(e.target.value, e.target.selectionStart)}
                  onKeyDown={handleComposerKeyDown}
                  onPaste={handleTextareaPaste}
                  placeholder={
                    !isLoggedIn
                      ? "Entre na conta CreatingJ para conversar..."
                      : busy
                        ? "Gerando resposta..."
                        : "Peça uma edição ou faça uma pergunta… (@ anexa, / comandos, Ctrl+V imagem)"
                  }
                />
                <div className="ai-composer-toolbar">
                  <div className="ai-composer-left">
                    <button
                      type="button"
                      className="mini-btn"
                      title="Anexar arquivo ou por caminho"
                      onClick={() => void handleAttachButton()}
                    >
                      <Paperclip size={11} /> Anexar
                    </button>
                    <button
                      type="button"
                      className="mini-btn"
                      title="Anexar arquivo do projeto (@)"
                      onClick={() => {
                        const next = prompt.trim() ? `${prompt} @` : "@";
                        setPrompt(next);
                        setAtQuery({ query: "", start: next.length - 1, end: next.length });
                        textareaRef.current?.focus();
                      }}
                    >
                      @ projeto
                    </button>
                    <button
                      type="button"
                      className="mini-btn"
                      title="Comandos /"
                      onClick={() => {
                        setPrompt("/");
                        textareaRef.current?.focus();
                      }}
                    >
                      <Slash size={10} />
                    </button>
                    <button
                      type="button"
                      className="mini-btn"
                      title="Colar print da área de transferência"
                      onClick={() => void handlePasteClipboardImageBtn()}
                    >
                      <ClipboardPaste size={11} /> Print
                    </button>
                    <button
                      type="button"
                      className={`mini-btn ${alwaysEdit ? "is-accent" : ""}`}
                      onClick={() => {
                        setAlwaysEdit((v) => !v);
                        pushSystemNote(
                          !alwaysEdit
                            ? "Edições da IA serão aplicadas sem perguntar nesta sessão."
                            : "A IA vai perguntar antes de editar.",
                        );
                      }}
                    >
                      {alwaysEdit ? "Editar sem perguntar" : "Perguntar antes de editar"}
                    </button>
                    <button
                      type="button"
                      className="mini-btn"
                      title="Trocar contexto anexado"
                      onClick={cycleContext}
                    >
                      Contexto: {activeContextLabel}
                    </button>
                  </div>

                  <div className="ai-composer-right">
                    {busy ? (
                      <button
                        type="button"
                        className="mini-btn is-danger"
                        onClick={() =>
                          void ideClient.aiCancelStream(activeRequestIdRef.current ?? undefined)
                        }
                      >
                        <Square size={10} /> Cancelar
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="mini-btn is-accent"
                        disabled={!isLoggedIn || (!prompt.trim() && attachments.length === 0)}
                        onClick={handleComposerSend}
                      >
                        <Send size={11} /> Enviar
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
