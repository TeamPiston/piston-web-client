"use client";

import { t } from "@/shared/i18n";
import {
  Component, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore,
  type ComponentProps, type ComponentType, type FormEvent, type KeyboardEvent, type ReactNode, type RefObject,
} from "react";
import { MoreHorizontal, Pencil, Plus, Trash2 } from "lucide-react";
import {
  getImagePromptLength, getTextPromptLength, MAX_IMAGE_PROMPT_LENGTH, MAX_TEXT_PROMPT_LENGTH,
} from "@/features/generate-3d-model";
import { PrintModelButton } from "@/features/print-artwork";
import { PublishArtworkButton } from "@/features/publish-artwork";
import { getChatMessageLength, MAX_CHAT_MESSAGE_LENGTH } from "@/features/send-chat-message";
import { Header } from "@/widgets/header";
import {
  canRecheckCreateApiTask,
  canSubmitCreateApiAction,
  createApiGenerationFlow,
  type CreateApiAction,
  type CreateApiState,
  type CreateApiTransport,
  type GetVerifiedCreateAccountScope,
} from "../model/create-api-generation-flow";
import { bindCreateApi, getCreateAccountScope } from "../model/create-api-session";
import { mergeCreateChatMessages } from "../model/create-chat-messages";
import {
  conversationOfModel, currentConversation, groupChatsByConversation, listConversations, moveBoundary, openConversation,
  readConversationMarkers, readConversationMeta, saveConversationMarkers, saveConversationMeta, type ConversationMeta,
  DRAFT_AFTER, draftConversation, FIRST_CONVERSATION,
} from "@/entities/chat";
import { readCreateIntent } from "../model/create-intent";
import type { ChatMessage, DesignVersion, ResolvedArtworkModelParams } from "../model/types";
import { useCreateAttachments } from "../model/use-create-attachments";
import { useCreateChatHistory, type GetCreateHistory } from "../model/use-create-chat-history";
import { ChatPanel } from "./components/chat-panel";
import { CreateStatusCard } from "./components/chat-message-cards";
import { CreateWorkspaceLayout } from "./components/create-workspace-layout";
import { HistorySidebarFrame } from "./components/history-sidebar";
import { GeneratedPreview, loadArtworkViewer, PreviewPanel } from "./components/preview-panel";
import { VersionHistory } from "./components/version-history";

const stoppedMessages = {
  get paused() { return t("상태 조회를 중단했습니다. 서버에서 모델 생성이 계속될 수 있습니다."); },
  get "registration-pending"() { return t("기존 작업의 상태를 아직 확인할 수 없습니다. 같은 작업의 상태를 다시 조회할 수 있습니다."); },
  get "not-found"() { return t("서버에서 작업을 찾을 수 없습니다. 작업이 만료됐거나 조회할 수 없는 상태일 수 있어요. 같은 작업을 다시 조회할 수 있으며, 확인 전에는 새 모델 생성이 제한됩니다."); },
  get "access-denied"() { return t("이 작업의 조회 권한을 확인할 수 없습니다. 새 생성 요청은 제한됩니다."); },
  get "reauth-required"() { return t("인증이 만료되었습니다. 같은 계정으로 다시 로그인한 뒤 기존 작업 상태를 조회해 주세요."); },
  get "lookup-failed"() { return t("상태 조회에 실패했습니다. 서버에서 모델 생성이 계속될 수 있습니다."); },
} satisfies Record<Extract<CreateApiState, { phase: "observing-stopped" }>["reason"], string>;

/** 다음 요청을 보내면 지워도 되는 끝난 요청(거절·실패)의 문구 키. */
function finishedFeedbackKey(state: CreateApiState) {
  if (state.phase === "rejected") return "rejected:" + state.message;
  if (state.phase === "failed") return "failed:" + state.taskId;
  return null;
}

function finishedFeedbackKeys(...states: CreateApiState[]) {
  return states.map(finishedFeedbackKey).filter((key): key is string => key !== null);
}

function describeState(state: CreateApiState, channel: "chat" | "meshy") {
  switch (state.phase) {
    case "idle":
      return null;
    case "restoring":
      return { role: "status", text: t("이 탭의 이전 요청 상태를 확인하는 중입니다.") };
    case "storage-unavailable":
      return { role: "alert", text: t("이전 요청 기록을 안전하게 확인하거나 저장할 수 없어 새 요청을 제한하고 있습니다.") };
    case "submitting":
      return {
        role: "status",
        text: state.kind === "chat" ? t("메시지를 보내는 중입니다.") : t("3D 모델 생성 요청을 보내는 중입니다."),
      };
    case "pending":
      return { role: "status", text: t("3D 모델을 생성하는 중입니다.") };
    case "waiting-to-resume":
      return { role: "status", text: t("이전 상태 조회가 끝나기를 기다리고 있습니다. 종료 후 5초 뒤에 다시 조회합니다.") };
    case "succeeded":
      // 답변과 모델이 화면에 바로 보이므로 따로 알리지 않는다.
      return null;
    case "failed":
      return { role: "alert", text: t("3D 모델 생성에 실패했습니다.") };
    case "observing-stopped":
      return { role: "alert", text: stoppedMessages[state.reason] };
    case "uncertain":
      return {
        role: "alert",
        text: (state.message ? state.message + " " : "") +
          (channel === "chat"
            ? t("이전 메시지가 접수됐는지 확인할 수 없습니다. 이미 접수됐다면 다시 보낼 때 중복될 수 있어요.")
            : t("이전 요청이 접수됐는지 확인할 수 없습니다. 다시 보내면 서버에서 이미 만든 작업이 있는지 확인해서 이어서 보여 줘요.")),
      };
    case "rejected":
      return { role: "alert", text: state.message };
  }
}

// 서버는 작업을 끝낸 직후에 답변을 저장하므로, 아직 없으면 정해진 횟수만 더 조회한다.
const REPLY_RECHECK_MS = 2000;
const REPLY_RECHECK_LIMIT = 2;
/** 중복 안내를 읽기 전에 두 번 누른 것은 다시 보내겠다는 뜻으로 보지 않는다. */
const RESEND_CONFIRM_MS = 1000;
const CHAT_LENGTH_HINT_FROM = MAX_CHAT_MESSAGE_LENGTH * 0.8;
/** 생성 하나에 남는 답변 수: 시작, 완료 또는 실패. */
const GENERATION_REPLY_COUNT = 2;

interface CompletedModelContext {
  sessionId: string;
  model: { id: string; name: string; status: "SUCCEEDED"; colored?: boolean };
}

interface ApiCreateWorkspaceProps {
  /** 화면에 들어올 때 지난 대화를 이어서 보여 주지 않고 빈 새 채팅으로 시작한다. */
  startWithNewChat?: boolean;
  transport?: CreateApiTransport;
  requestScope?: string;
  sessionId?: string;
  getVerifiedAccountScope?: GetVerifiedCreateAccountScope;
  getHistory?: GetCreateHistory;
  getModels?: (signal?: AbortSignal) => Promise<{ taskId: string; modelUrl: string; thumbnailUrl?: string; glbUrl?: string }[]>;
  ModelAction?: ComponentType<CompletedModelContext & {
    getCurrent: () => CompletedModelContext | null;
    preview: ReactNode;
    renderColorPreview?: (paint: { labels: Uint8Array; colors: string[] }) => ReactNode;
  }>;
}

export function AuthenticatedApiCreateWorkspace({ userId, sessionId, startWithNewChat }: { userId: string; sessionId: string; startWithNewChat?: boolean }) {
  const [connection, setConnection] = useState<(ReturnType<typeof bindCreateApi> & { scope: string }) | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let active = true;
    void getCreateAccountScope(userId).then((scope) => {
      if (active) setConnection({ scope, ...bindCreateApi(sessionId, scope) });
    }).catch(() => {
      if (active) setError(true);
    });
    return () => { active = false; };
  }, [sessionId, userId]);

  if (!connection) {
    return (
      <>
        <Header />
        <p role={error ? "alert" : "status"} className="mx-auto py-10 text-sm text-gray-600">
          {error ? t("채팅과 모델 생성에 필요한 로그인 세션을 확인하지 못했어요.") : t("채팅과 모델 생성을 준비하는 중이에요.")}
        </p>
      </>
    );
  }
  return <ApiCreateWorkspace {...connection} requestScope={connection.scope} sessionId={sessionId} ModelAction={CreateModelActions} startWithNewChat={startWithNewChat} />;
}

/** 완성된 모델의 출력하기와 Feed 공개 버튼. */
function CreateModelActions(props: ComponentProps<typeof PrintModelButton>) {
  // 출력 칸은 [출력 | 다운로드] 2열 격자라 두 버튼을 한 칸으로 묶는다.
  return (
    <div className="min-w-0">
      <PrintModelButton {...props} />
      <PublishArtworkButton meshyTaskId={props.model.id} />
    </div>
  );
}

export function ApiCreateWorkspace(props: ApiCreateWorkspaceProps) {
  return <ScopedApiCreateWorkspace key={JSON.stringify([props.sessionId, props.requestScope])} {...props} />;
}

class PreviewErrorBoundary extends Component<{ children: ReactNode; fallback: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}

function getChatScrollViewport(element: HTMLElement) {
  const document = element.ownerDocument;
  const root = document.scrollingElement;
  const view = document.defaultView;
  if (!root || !view) return null;

  let scroller = root;
  let top = 0;
  let bottom = document.documentElement.clientHeight;
  for (let ancestor: HTMLElement | null = element; ancestor && ancestor !== root; ancestor = ancestor.parentElement) {
    const { overflowY } = view.getComputedStyle(ancestor);
    if (overflowY === "visible") continue;

    const clipTop = ancestor.getBoundingClientRect().top + ancestor.clientTop;
    top = Math.max(top, clipTop);
    bottom = Math.min(bottom, clipTop + ancestor.clientHeight);
    if (scroller === root && /^(auto|scroll|overlay)$/.test(overflowY) && ancestor.scrollHeight > ancestor.clientHeight) {
      scroller = ancestor;
    }
  }

  const header = element.closest("main")?.parentElement?.querySelector(":scope > header");
  const headerBounds = header?.getBoundingClientRect();
  if (headerBounds && headerBounds.top <= top) top = Math.max(top, headerBounds.bottom);
  return { scroller, top, bottom };
}

function isVisibleInChatViewport(element: HTMLElement, viewport: { top: number; bottom: number }) {
  const bounds = element.getBoundingClientRect();
  return viewport.top < viewport.bottom && bounds.bottom > viewport.top && bounds.top < viewport.bottom;
}

interface ChatHistoryCommitProps {
  revision: number;
  olderPageNotice: string | null;
  hasAction: boolean;
  listRef: RefObject<HTMLDivElement | null>;
  actionRef: RefObject<HTMLButtonElement | null>;
  endRef: RefObject<HTMLParagraphElement | null>;
  children: ReactNode;
}

type ChatHistoryCommitSnapshot = {
  anchor: { chatId: string; top: number } | null;
  focusedAction: HTMLButtonElement | null;
};

// Read the old layout in React's before-mutation phase, after a pending scroll can no longer interleave with this commit.
class ChatHistoryCommit extends Component<ChatHistoryCommitProps, Record<string, never>, ChatHistoryCommitSnapshot | null> {
  getSnapshotBeforeUpdate(previous: ChatHistoryCommitProps): ChatHistoryCommitSnapshot | null {
    const { revision, olderPageNotice, hasAction, listRef, actionRef } = this.props;
    const action = actionRef.current;
    const focusedAction = !hasAction && action?.ownerDocument.activeElement === action ? action : null;
    const list = listRef.current;
    let anchor = null;
    // A wrapped older-page error can move every row when it appears or is hidden for a retry.
    const noticeChanged = olderPageNotice !== null && olderPageNotice !== previous.olderPageNotice &&
      Boolean(olderPageNotice || previous.olderPageNotice);
    if (list && (previous.revision !== revision || noticeChanged)) {
      const viewport = getChatScrollViewport(list);
      if (viewport) {
        for (const row of list.querySelectorAll<HTMLElement>("[data-chat-id]")) {
          const chatId = row.dataset.chatId;
          if (chatId && isVisibleInChatViewport(row, viewport)) {
            anchor = { chatId, top: row.getBoundingClientRect().top };
            break;
          }
        }
      }
    }
    return anchor || focusedAction ? { anchor, focusedAction } : null;
  }

  componentDidUpdate(
    _previous: ChatHistoryCommitProps,
    _state: Record<string, never>,
    snapshot: ChatHistoryCommitSnapshot | null,
  ) {
    if (!snapshot) return;
    const { anchor, focusedAction } = snapshot;
    const list = this.props.listRef.current;
    const row = anchor && list && Array.from(list.querySelectorAll<HTMLElement>("[data-chat-id]"))
      .find((element) => element.dataset.chatId === anchor.chatId);
    if (anchor && list && row) {
      const viewport = getChatScrollViewport(list);
      // The current scroller can differ from the original one. scrollBy clamps to its available range.
      const delta = row.getBoundingClientRect().top - anchor.top;
      if (delta !== 0) viewport?.scroller.scrollBy({ top: delta, behavior: "instant" });
    }

    const end = this.props.endRef.current;
    if (!focusedAction || !end) return;
    const document = end.ownerDocument;
    if (document.activeElement && document.activeElement !== document.body &&
      document.activeElement !== document.documentElement && document.activeElement !== focusedAction) return;

    const viewport = getChatScrollViewport(end);
    const target = row && viewport && !isVisibleInChatViewport(end, viewport) ? row : end;
    target.focus({ preventScroll: true });
  }

  render() {
    return this.props.children;
  }
}

interface PreviewRetryScope {
  sessionId?: string;
  requestScope?: string;
}

interface PreviewRetry {
  scope: PreviewRetryScope;
  modelId: string;
  stlUrl: string;
}

const DESKTOP_QUERY = "(min-width: 80rem)";
const isDesktopScreen = () => window.matchMedia?.(DESKTOP_QUERY).matches ?? false;
const isDesktopOnServer = () => false;
function subscribeDesktop(onChange: () => void) {
  const query = window.matchMedia?.(DESKTOP_QUERY);
  query?.addEventListener("change", onChange);
  return () => query?.removeEventListener("change", onChange);
}

function ScopedApiCreateWorkspace({ transport, requestScope, sessionId, getVerifiedAccountScope, getHistory, getModels, ModelAction, startWithNewChat = false }: ApiCreateWorkspaceProps) {
  const [chatFlow] = useState(() => createApiGenerationFlow(transport, requestScope, sessionId, "chat"));
  const [meshyFlow] = useState(() => createApiGenerationFlow(transport, requestScope, sessionId, "meshy"));
  const chatState = useSyncExternalStore(chatFlow.subscribe, chatFlow.getSnapshot, chatFlow.getSnapshot);
  const meshyState = useSyncExternalStore(meshyFlow.subscribe, meshyFlow.getSnapshot, meshyFlow.getSnapshot);
  const messageList = useRef<HTMLDivElement>(null);
  const historyAction = useRef<HTMLButtonElement>(null);
  const historyEnd = useRef<HTMLParagraphElement>(null);
  const history = useCreateChatHistory(getHistory);
  const {
    appendInput, appendReply, acknowledgeModel, confirmInput, markInput, clearLocalInputs, refreshLatest,
    olderPageRevision, loading: historyLoading,
  } = history;
  const [markers, setMarkers] = useState(() => {
    const saved = readConversationMarkers(requestScope);
    return startWithNewChat ? [...saved, draftConversation()] : saved;
  });
  const conversationId = currentConversation(markers);
  // 새 채팅의 시작점은 지난 기록을 받아야 정해진다. 그 전에는 전송을 잠깐 막는다.
  const isDraftBoundary = markers.at(-1)?.after === DRAFT_AFTER;
  const [generationReply, setGenerationReply] = useState<{ taskId: string; checksLeft: number } | null>(null);
  if (isDraftBoundary && !historyLoading && !history.error) {
    // 첫 조회가 실패한 채 생성했다면, 그 생성의 기록은 새 채팅에 남겨 둔다.
    setMarkers(openConversation(markers,
      history.chats.filter(({ jobId }) => !jobId || jobId !== generationReply?.taskId), conversationId));
  }
  const visibleChats = useMemo(() => {
    const owners = groupChatsByConversation(markers, history.chats);
    return history.chats.filter(({ chatId }) => owners.get(chatId) === conversationId);
  }, [history.chats, markers, conversationId]);
  const needsReplyRecheck = !!getHistory && !!generationReply && generationReply.checksLeft > 0 && !historyLoading &&
    history.chats.filter(({ role, jobId }) => role === "ASSISTANT" && jobId === generationReply.taskId).length < GENERATION_REPLY_COUNT;
  // 불러온 것 중 가장 오래된 메시지가 지금 대화라면, 이 대화의 앞부분이 더 있을 수 있다.
  const oldestIsVisible = history.chats.length === 0 || visibleChats[0] === history.chats[0];
  const hasHistoryAction = Boolean(history.error) || (history.hasMore && oldestIsVisible);
  const isHistoryComplete = !getHistory || history.isComplete;
  const [meta, setMeta] = useState(() => readConversationMeta(requestScope));
  const updateMeta = useCallback((change: (current: ConversationMeta) => ConversationMeta) => {
    setMeta((current) => {
      // 다른 탭이 그사이 남긴 생성 요청 기록을 덮어쓰지 않는다.
      const requests = { ...readConversationMeta(requestScope).requests, ...current.requests };
      const next = change({ ...current, requests });
      saveConversationMeta(requestScope, next);
      return next;
    });
  }, [requestScope]);
  const [menuId, setMenuId] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; title: string } | null>(null);
  const attachments = useCreateAttachments();
  const { resetAttachments, restoreImage } = attachments;
  const [draft, setDraft] = useState("");
  const [inputError, setInputError] = useState("");
  const pendingInputs = useRef<Partial<Record<"chat" | "meshy", { id: string; text: string; image?: File; conversationId: string }>>>({});
  const unconfirmedInput = useRef<{ id: string; text: string } | null>(null);
  const [resendWarning, setResendWarning] = useState<{ requestId: string; shownAt: number } | null>(null);
  const scrollToSubmission = useRef(false);
  const resetComposer = useCallback(() => {
    setDraft("");
    resetAttachments();
    setInputError("");
  }, [resetAttachments]);
  // 직접 여닫기 전에는 넓은 화면에서 항상 펼쳐 둔다.
  const [historyChoice, setShowHistory] = useState<boolean | null>(null);
  const isDesktop = useSyncExternalStore(subscribeDesktop, isDesktopScreen, isDesktopOnServer);
  const showHistory = historyChoice ?? isDesktop;
  const [models, setModels] = useState<DesignVersion[]>([]);
  const [savedModelsRevision, setSavedModelsRevision] = useState(0);
  const [savedModelsStatus, setSavedModelsStatus] = useState<"loading" | "ready" | "error" | "retrying">(getModels ? "loading" : "ready");
  // 이 대화의 요청에 서버가 기존 작업으로 답하면, 다른 대화에서 만든 모델이어도 지금 보여 준다.
  const [recoveredModel, setRecoveredModel] = useState<{ id: string; fromConflict: boolean } | null>(null);
  const [selectedModel, setSelectedModel] = useState("");
  const [cameraDistance, setCameraDistance] = useState(42);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const [previewAttempt, setPreviewAttempt] = useState(0);
  const [previewRetry, setPreviewRetry] = useState<PreviewRetry | null>(null);
  const activePreviewRetry = useRef<PreviewRetry | null>(null);
  const previewRetryScope = useRef<PreviewRetryScope | null>(null);
  const currentModelId = useRef("");
  const modelActionReady = useRef(false);
  const modelActionEpoch = useRef(0);
  const previousConversationTasks = useRef(new Set<string>());
  const [actionModelIds, setActionModelIds] = useState<string[]>([]);
  const [modelActionEnabled, setModelActionEnabled] = useState(false);
  const committedModelAction = useRef<(() => CompletedModelContext | null) | null>(null);
  // 끝난 요청(거절·실패)의 문구는 다음 요청을 보내거나 다른 모델이 보이면 지운다.
  // 저장소에서 다시 읽으면 상태 객체가 새로 만들어지므로 내용(키)으로 비교한다.
  const [staleFeedback, setStaleFeedback] = useState<readonly string[]>([]);
  const isStale = (state: CreateApiState) => staleFeedback.includes(finishedFeedbackKey(state) ?? "");
  const chatFeedback = isStale(chatState) ? null : describeState(chatState, "chat");
  const meshyFeedback = isStale(meshyState) ? null : describeState(meshyState, "meshy");
  const chatUnconfirmed = chatState.phase === "uncertain";
  const busy = chatState.phase === "submitting" || meshyState.phase === "submitting" ||
    meshyState.phase === "pending" || meshyState.phase === "waiting-to-resume";
  const chatEnabled = !!transport && canSubmitCreateApiAction(chatState);
  const meshyEnabled = !!transport && canSubmitCreateApiAction(meshyState, "meshy");
  const submissionEnabled = !busy && !(isDraftBoundary && historyLoading) && (chatEnabled || meshyEnabled || (!!transport && chatUnconfirmed));
  // 한도에 가까워진 긴 글에만 글자 수를 보여 준다. 3D 모델 요청은 한도가 달라 제외한다.
  const chatLength = getChatMessageLength(draft.trim());
  const showsChatLength = chatLength >= CHAT_LENGTH_HINT_FROM &&
    readCreateIntent(draft.trim(), attachments.attachedImages.length > 0) === "chat";
  const validInput = draft.trim().length > 0 || attachments.attachedImages.length > 0;
  // 버전은 지금 대화에서 만든 것만 보여 준다. 고른 것이 없으면 그 대화의 최신 버전을 보여 준다.
  const versions = useMemo(() => models
    .filter(({ id }) => id === recoveredModel?.id ||
      conversationOfModel(id, history.chats, markers, meta, isHistoryComplete) === conversationId)
    .map((version, index) => ({ ...version, label: t("버전 {0}", index + 1) })),
  [models, history.chats, markers, meta, isHistoryComplete, conversationId, recoveredModel]);
  // 이 대화의 앞부분을 아직 안 불러왔다면, 어느 대화인지 모르는 모델이 이 대화의 것일 수 있다.
  const oldestLoaded = history.chats[0] ? Date.parse(history.chats[0].createdAt) : DRAFT_AFTER;
  const mayHaveOlderChats = conversationId === FIRST_CONVERSATION ||
    markers.some(({ after, id }) => id === conversationId && after < oldestLoaded);
  const hasUnknownModel = mayHaveOlderChats && models.some(({ id }) => id !== recoveredModel?.id &&
    conversationOfModel(id, history.chats, markers, meta, isHistoryComplete) === null);
  const model = versions.find(({ id }) => id === selectedModel) ?? versions.at(-1);
  // 예: 진행 중이라 거절된 뒤 앞서 만들던 모델이 완성돼 보이면 거절 문구는 더 이상 맞지 않는다.
  const [feedbackModelId, setFeedbackModelId] = useState(model?.id);
  if (model?.id !== feedbackModelId) {
    setFeedbackModelId(model?.id);
    if (feedbackModelId !== undefined) setStaleFeedback(finishedFeedbackKeys(chatState, meshyState));
  }
  const activeModelId = model?.id ?? "";
  const showsOtherRequestModel = !!recoveredModel && recoveredModel.id === activeModelId && (recoveredModel.fromConflict ||
    conversationOfModel(activeModelId, history.chats, markers, meta, isHistoryComplete) !== conversationId);
  const feedback = [
    chatFeedback,
    chatUnconfirmed && resendWarning && !historyLoading
      ? { role: "alert", text: t("그래도 새 메시지를 보내려면 전송을 한 번 더 눌러 주세요.") } : null,
    meshyFeedback?.text === chatFeedback?.text ? null : meshyFeedback,
    showsOtherRequestModel ? { role: "status", text: t("지금 보이는 모델은 이전에 보낸 다른 요청으로 만든 모델이에요.") } : null,
  ];
  const modelActionContext = useMemo<CompletedModelContext | null>(() =>
    ModelAction && sessionId && modelActionEnabled && model?.stlUrl && actionModelIds.includes(model.id)
      ? { sessionId, model: { id: model.id, name: model.label, status: "SUCCEEDED", colored: Boolean(model.glbUrl) } }
      : null, [ModelAction, sessionId, modelActionEnabled, model, actionModelIds]);
  const isRetryingPreview = previewRetry !== null && previewRetry.modelId === model?.id &&
    previewRetry.stlUrl === model?.stlUrl && previewRetry.scope.sessionId === sessionId &&
    previewRetry.scope.requestScope === requestScope;
  const messages = useMemo(() => mergeCreateChatMessages(visibleChats, history.pendingReplies, history.submittedInputs),
    [visibleChats, history.pendingReplies, history.submittedInputs]);
  const conversations = listConversations(history.chats, markers,
    history.submittedInputs[0]?.message.content, meta);

  useEffect(() => {
    if (startWithNewChat && !isDraftBoundary) saveConversationMarkers(requestScope, markers);
  }, [startWithNewChat, isDraftBoundary, requestScope, markers]);

  useEffect(() => {
    if (!chatUnconfirmed || historyLoading || history.error) return;
    const lastChatId = chatFlow.unconfirmedChat()?.lastChatId;
    if (lastChatId === undefined) return;
    const lastIndex = history.chats.findIndex(({ chatId }) => chatId === lastChatId);
    if (lastChatId && lastIndex < 0) return;
    const input = unconfirmedInput.current;
    // 새로고침한 뒤에는 보낸 글이 없으므로, 보내기 전 마지막 채팅 뒤에 저장된 사용자 메시지로 확인한다.
    const saved = history.chats.slice(lastIndex + 1).find(({ role, jobId, message }) =>
      role === "USER" && !jobId && (!input || message === input.text));
    if (!saved || !chatFlow.releaseChat()) return;
    if (input) confirmInput(input.id, saved.chatId);
    unconfirmedInput.current = null;
  }, [chatFlow, chatUnconfirmed, confirmInput, history.chats, history.error, historyLoading]);

  useEffect(() => {
    if (!needsReplyRecheck) return;
    const timer = setTimeout(() => {
      setGenerationReply((current) => current && { ...current, checksLeft: current.checksLeft - 1 });
      refreshLatest();
    }, REPLY_RECHECK_MS);
    return () => clearTimeout(timer);
  }, [generationReply, needsReplyRecheck, refreshLatest]);

  useLayoutEffect(() => {
    if (!scrollToSubmission.current) return;
    scrollToSubmission.current = false;
    messageList.current?.lastElementChild?.scrollIntoView({ block: "nearest" });
  }, [messages]);
  const stlUrl = model?.stlUrl ?? "";
  const glbUrl = model?.glbUrl;
  const thumbnailUrl = model?.thumbnailUrl;
  const modelParams = useMemo<Pick<ResolvedArtworkModelParams, "stlUrl" | "color" | "scale"> & { glbUrl?: string; thumbnailUrl?: string }>(() => ({
    stlUrl, glbUrl, thumbnailUrl, color: "#9ca3af", scale: [1, 1, 1],
  }), [stlUrl, glbUrl, thumbnailUrl]);
  const handleZoom = useCallback((direction: "in" | "out") => {
    setCameraDistance((distance) =>
      direction === "in" ? Math.max(26, distance - 4) : Math.min(70, distance + 4));
  }, []);

  useLayoutEffect(() => {
    if (!modelActionContext) return;
    committedModelAction.current = () => (
      requestScope && getVerifiedAccountScope?.("request") === requestScope &&
      modelActionReady.current && modelActionContext.model.id === currentModelId.current
        ? modelActionContext : null
    );
    return () => { committedModelAction.current = null; };
  });

  const getCurrentModelAction = useCallback(() => committedModelAction.current?.() ?? null, []);
  const printAction = useMemo(() => ModelAction && modelActionContext ? (
    <ModelAction key={modelActionContext.model.id} {...modelActionContext}
      getCurrent={getCurrentModelAction}
      preview={<GeneratedPreview cameraDistance={42} modelParams={modelParams}>{null}</GeneratedPreview>}
      renderColorPreview={(paint) => (
        <GeneratedPreview cameraDistance={42} modelParams={{ ...modelParams, paint }}>{null}</GeneratedPreview>
      )}
    />
  ) : undefined, [ModelAction, modelActionContext, getCurrentModelAction, modelParams]);

  const invalidatePreviewRetry = useCallback(() => {
    if (!activePreviewRetry.current) return;
    activePreviewRetry.current = null;
    setPreviewRetry(null);
  }, []);

  const selectPreviewModel = useCallback((id: string) => {
    if (currentModelId.current !== id) {
      currentModelId.current = id;
      invalidatePreviewRetry();
    }
    setSelectedModel(id);
  }, [invalidatePreviewRetry]);

  useLayoutEffect(() => {
    if (currentModelId.current === activeModelId) return;
    currentModelId.current = activeModelId;
    activePreviewRetry.current = null;
  }, [activeModelId]);

  useLayoutEffect(() => {
    previewRetryScope.current = { sessionId, requestScope };
    return () => {
      previewRetryScope.current = null;
      activePreviewRetry.current = null;
    };
  }, [requestScope, sessionId]);

  useLayoutEffect(() => {
    chatFlow.setAccountVerifier(getVerifiedAccountScope);
    meshyFlow.setAccountVerifier(getVerifiedAccountScope);
    return () => {
      chatFlow.setAccountVerifier(undefined);
      meshyFlow.setAccountVerifier(undefined);
    };
  }, [chatFlow, meshyFlow, getVerifiedAccountScope]);

  useEffect(() => {
    if (!getModels) return;
    const controller = new AbortController();
    const actionEpoch = modelActionEpoch.current;
    // Restore saved versions and their thumbnail/GLB metadata without granting
    // a stale action after a new generation or a local conversation reset.
    void getModels(controller.signal).then((saved) => {
      if (controller.signal.aborted) return;
      if (!requestScope || getVerifiedAccountScope?.("request") !== requestScope) {
        setSavedModelsStatus((current) => current === "ready" ? current : "error");
        return;
      }
      setSavedModelsStatus("ready");
      if (saved.length === 0) return;

      const extras = new Map(saved.map(({ taskId, thumbnailUrl, glbUrl }) => [taskId, { thumbnailUrl, glbUrl }]));
      setModels((current) => [
        ...saved.filter(({ taskId }) => !current.some(({ id }) => id === taskId))
          .map(({ taskId, modelUrl }) => ({ id: taskId, stlUrl: modelUrl, description: t("생성된 STL 모델"), meta: "" })),
        ...current,
      ].map((version, index) => ({
        ...version, label: t("버전 ") + (index + 1),
        ...extras.get(version.id),
      })));

      if (modelActionEpoch.current !== actionEpoch) return;
      const eligibleIds = saved.map(({ taskId }) => taskId)
        .filter((id) => !previousConversationTasks.current.has(id));
      if (eligibleIds.length > 0 && canSubmitCreateApiAction(meshyFlow.getSnapshot(), "meshy")) {
        modelActionReady.current = true;
        setModelActionEnabled(true);
        setActionModelIds((ids) => [...new Set([...eligibleIds, ...ids])]);
      }
    }).catch(() => {
      // 목록을 못 불러와도 새로 만드는 흐름은 그대로 쓸 수 있다. 이미 받은 목록이 있으면 다시 읽기에 실패해도 남겨 둔다.
      if (!controller.signal.aborted) setSavedModelsStatus((current) => current === "ready" ? current : "error");
    });
    return () => controller.abort();
  }, [getModels, getVerifiedAccountScope, meshyFlow, requestScope, savedModelsRevision]);

  useEffect(() => {
    function updateInput(channel: "chat" | "meshy", state: CreateApiState) {
      const pending = pendingInputs.current[channel];
      if (!pending) return undefined;
      if (state.phase === "rejected") {
        setDraft((current) => current || pending.text);
        if (pending.image) restoreImage(pending.image);
      }
      if (state.phase === "rejected" || state.phase === "uncertain" || state.phase === "failed") {
        markInput(pending.id, state.phase === "rejected"
          ? (channel === "chat" ? t("채팅 요청에 실패했어요.") : t("전송하지 못했어요."))
          : state.phase === "uncertain" ? t("접수 여부를 확인할 수 없어요.") : t("모델 생성에 실패했어요."));
      }
      if (state.phase === "succeeded" || state.phase === "rejected" ||
        state.phase === "uncertain" || state.phase === "failed") delete pendingInputs.current[channel];
      return pending.id;
    }
    const unsubscribeChat = chatFlow.subscribe(() => {
      const next = chatFlow.getSnapshot();
      const pending = pendingInputs.current.chat;
      const inputId = updateInput("chat", next);
      if (next.phase === "uncertain" && pending) {
        unconfirmedInput.current = { id: pending.id, text: pending.text };
        // 메시지가 이미 저장됐으면 바로 이어서 보낼 수 있게 기록을 확인한다.
        refreshLatest();
      }
      if (next.phase !== "succeeded" || !("reply" in next.result)) return;
      const { chatId, reply } = next.result;
      appendReply(chatId, reply, inputId);
      refreshLatest();
    });
    let startedTask = "";
    const unsubscribeMeshy = meshyFlow.subscribe(() => {
      const next = meshyFlow.getSnapshot();
      const requestedIn = pendingInputs.current.meshy?.conversationId;
      const inputId = updateInput("meshy", next);
      // 상태 조회마다 pending이 다시 오므로 시작 답변은 작업마다 한 번만 조회한다.
      if (next.phase === "pending" && next.origin === "created" && inputId && startedTask !== next.taskId) {
        const { taskId } = next;
        startedTask = taskId;
        // 완료될 때는 다른 대화나 탭이 열려 있을 수 있어, 접수되자마자 요청한 대화를 남긴다.
        if (requestedIn) updateMeta((current) => current.requests[taskId]
          ? current : { ...current, requests: { ...current.requests, [taskId]: requestedIn } });
        acknowledgeModel(inputId, next.taskId);
        setGenerationReply({ taskId: next.taskId, checksLeft: 0 });
        refreshLatest();
      }
      const finishedTask = next.phase === "failed" ? next.taskId
        : next.phase === "succeeded" && "modelUrl" in next.result ? next.result.taskId : null;
      if (finishedTask) {
        setGenerationReply({ taskId: finishedTask, checksLeft: REPLY_RECHECK_LIMIT });
        refreshLatest();
      }
      if (next.phase !== "succeeded" || !("modelUrl" in next.result)) return;
      const { taskId, modelUrl } = next.result;
      if (inputId && "origin" in next && next.origin === "created") acknowledgeModel(inputId, taskId);
      else if (inputId) markInput(inputId, t("기존 생성 작업을 복구했어요."));
      if ("origin" in next && next.origin === "created" && !previousConversationTasks.current.has(taskId)) {
        modelActionReady.current = true;
        setModelActionEnabled(true);
        setActionModelIds((ids) => ids.includes(taskId) ? ids : [...ids, taskId]);
      }
      setModels((previous) => previous.some(({ id }) => id === taskId) ? previous : [...previous, {
        id: taskId, label: t("버전 ") + (previous.length + 1), description: t("생성된 STL 모델"), meta: "", stlUrl: modelUrl,
      }]);
      // 복구한 작업은 지금 대화에서 요청한 것인지 알 수 없으므로 이 대화의 모델로 저장하지 않는다.
      if (!("origin" in next && next.origin === "created")) setRecoveredModel({ id: taskId, fromConflict: !!inputId && startedTask !== taskId });
      selectPreviewModel(taskId);
      setCameraDistance(42);
      setSavedModelsRevision((revision) => revision + 1);
    });
    chatFlow.restore();
    meshyFlow.restore();
    return () => {
      unsubscribeChat();
      unsubscribeMeshy();
      chatFlow.stop();
      meshyFlow.stop();
    };
  }, [acknowledgeModel, appendReply, chatFlow, markInput, meshyFlow, refreshLatest, requestScope, restoreImage, selectPreviewModel, updateMeta]);

  useEffect(() => {
    const input = textarea.current;
    if (!input) return;
    input.style.height = "auto";
    input.style.height = Math.min(input.scrollHeight, 200) + "px";
    input.style.overflowY = input.scrollHeight > 200 ? "auto" : "hidden";
  }, [draft]);

  async function retryStlPreview(button: HTMLButtonElement, target: DesignVersion) {
    const scope = previewRetryScope.current;
    const { id: modelId, stlUrl } = target;
    if (!scope || scope.sessionId !== sessionId || scope.requestScope !== requestScope ||
      !requestScope || !stlUrl || activePreviewRetry.current || !button.isConnected) return;

    const isCurrent = () => previewRetryScope.current === scope && currentModelId.current === modelId &&
      getVerifiedAccountScope?.("request") === requestScope;
    if (!isCurrent()) return;

    const attempt: PreviewRetry = { scope, modelId, stlUrl };
    activePreviewRetry.current = attempt;
    setPreviewRetry(attempt);
    try {
      const { clearFailedGlbModel, clearStlModel } = await loadArtworkViewer();
      if (activePreviewRetry.current !== attempt || !isCurrent() || !button.isConnected) return;
      clearStlModel(attempt.stlUrl);
      if (target.glbUrl) clearFailedGlbModel(target.glbUrl);
      setPreviewAttempt((current) => current + 1);
    } catch {
      // Keep the current STL error visible so the user can try again.
    } finally {
      if (activePreviewRetry.current === attempt) {
        activePreviewRetry.current = null;
        if (previewRetryScope.current === scope) {
          setPreviewRetry((current) => current === attempt ? null : current);
        }
      }
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!submissionEnabled) return;
    const text = draft.trim();
    const image = attachments.attachedImages[0]?.file;
    if (!text && !image) return;
    const kind = readCreateIntent(text, Boolean(image));
    if (kind === "missing-subject") {
      setInputError(t("무엇을 만들지 함께 알려 주세요. 예: 손잡이가 있는 컵 만들어줘"));
      return;
    }
    let action: CreateApiAction;
    if (kind === "image") {
      const length = getImagePromptLength(text);
      if (length > MAX_IMAGE_PROMPT_LENGTH) {
        setInputError(t("사진과 함께 쓰는 글은 {0}자까지 보낼 수 있어요. 지금은 {1}자예요.", MAX_IMAGE_PROMPT_LENGTH, length));
        return;
      }
      action = { kind, image: image!, ...(text ? { prompt: text } : {}) };
    }
    else if (kind === "text") {
      const length = getTextPromptLength(text);
      if (length > MAX_TEXT_PROMPT_LENGTH) {
        setInputError(t("3D 모델을 만드는 글은 {0}자까지 보낼 수 있어요. 지금은 {1}자예요.", MAX_TEXT_PROMPT_LENGTH, length));
        return;
      }
      action = { kind, prompt: text };
    }
    else if (text) {
      const length = getChatMessageLength(text);
      if (length > MAX_CHAT_MESSAGE_LENGTH) {
        setInputError(t("채팅은 {0}자까지 보낼 수 있어요. 지금은 {1}자예요.", MAX_CHAT_MESSAGE_LENGTH, length));
        return;
      }
      action = { kind, message: text, image };
    }
    else return;

    const unconfirmed = kind === "chat" ? chatFlow.unconfirmedChat() : null;
    if (unconfirmed) {
      if (resendWarning?.requestId !== unconfirmed.id) {
        setInputError("");
        setResendWarning({ requestId: unconfirmed.id, shownAt: performance.now() });
        refreshLatest();
        return;
      }
      if (historyLoading || performance.now() - resendWarning.shownAt < RESEND_CONFIRM_MS || !chatFlow.releaseChat()) return;
      unconfirmedInput.current = null;
    } else if (!(kind === "chat" ? chatEnabled : meshyEnabled)) {
      setInputError(kind === "chat"
        ? t("이전 메시지의 접수 여부를 확인할 수 없어 지금은 새 메시지를 보낼 수 없어요.")
        : t("이전 3D 생성 요청이 끝나지 않아 지금은 새 모델을 만들 수 없어요."));
      return;
    }

    const channel = kind === "chat" ? "chat" : "meshy";
    const flow = channel === "chat" ? chatFlow : meshyFlow;
    const submittedMessage: ChatMessage = {
      id: "local:" + crypto.randomUUID(),
      role: "user",
      content: text,
      ...(image ? { images: [{ file: image, name: image.name || t("첨부 이미지") }] } : {}),
    };
    // 방금 받은 기록일 때만, 나중에 접수 여부를 확인할 기준으로 남긴다.
    const lastChatId = getHistory && !historyLoading && !history.error ? history.chats.at(-1)?.chatId ?? "" : undefined;
    if (!flow.submit(action, lastChatId)) return;
    // 보낸 채널은 새 상태가 되므로, 다른 채널의 끝난 문구만 지운다(같은 채널의 다음 거절은 다시 보여야 한다).
    setStaleFeedback(finishedFeedbackKeys(channel === "chat" ? meshyState : chatState));
    if (kind === "chat") setResendWarning(null);
    pendingInputs.current[channel] = { id: submittedMessage.id, text, image, conversationId };
    // 답변을 기다리지 않고 보내는 즉시 입력란을 비운다.
    resetComposer();
    scrollToSubmission.current = true;
    appendInput(submittedMessage, action.kind);
    if (action.kind !== "chat") {
      modelActionEpoch.current += 1;
      invalidatePreviewRetry();
      modelActionReady.current = false;
      setModelActionEnabled(false);
    }
  }

  function handleComposerKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (!event.repeat && submissionEnabled) event.currentTarget.form?.requestSubmit();
  }

  // 전송 중에 바꾸면 접수 여부를 알 수 없게 되어 새 요청이 막힌다.
  const canSwitchConversation = !historyLoading &&
    chatState.phase !== "submitting" && meshyState.phase !== "submitting";

  function showConversation(id: string) {
    const next = openConversation(markers, history.chats, id);
    saveConversationMarkers(requestScope, next);
    setMarkers(next);
    handleLeaveChat();
    // 다시 연 대화의 완성된 버전은 출력·공개를 이어서 할 수 있다. 아직 모르는 모델은 이 대화의 버전으로 밝혀진 뒤에만 보인다.
    const owned = models.map((item) => item.id).filter((taskId) =>
      [id, null].includes(conversationOfModel(taskId, history.chats, next, meta, isHistoryComplete)));
    if (owned.length > 0 && canSubmitCreateApiAction(meshyFlow.getSnapshot(), "meshy")) {
      for (const taskId of owned) previousConversationTasks.current.delete(taskId);
      modelActionReady.current = true;
      setModelActionEnabled(true);
      setActionModelIds(owned);
    }
    // 방금 보낸 요청이 아직 목록에 없으면, 서버에서 확인해 경계를 그 뒤로 옮긴다.
    if (history.submittedInputs.length === 0 || !getHistory) return;
    void getHistory({ size: 30 }).then((page) => setMarkers((previous) => {
      const adjusted = moveBoundary(previous, page.chats, id);
      saveConversationMarkers(requestScope, adjusted);
      return adjusted;
    })).catch(() => {
      // 확인하지 못하면 누른 시점의 경계를 그대로 쓴다.
    });
  }

  function handleNewChat() {
    if (!canSwitchConversation) return;
    // 지금 대화에 메시지도 모델도 없으면 새 구분을 만들지 않고 입력만 비운다.
    if (visibleChats.length + history.submittedInputs.length + versions.length > 0) showConversation("chat-" + crypto.randomUUID());
    else handleLeaveChat();
  }

  function saveTitle() {
    if (!renaming) return;
    const { id, title } = renaming;
    setRenaming(null);
    updateMeta((current) => {
      const titles = { ...current.titles };
      if (title.trim()) titles[id] = title.trim();
      else delete titles[id];
      return { ...current, titles };
    });
  }

  function hideConversation(id: string) {
    setMenuId(null);
    updateMeta((current) => ({ ...current, hidden: [...new Set([...current.hidden, id])] }));
    if (id === conversationId) showConversation("chat-" + crypto.randomUUID());
  }

  useEffect(() => {
    if (!menuId) return;
    const close = (event: PointerEvent) => {
      if (!(event.target as Element).closest?.("[data-conversation-menu]")) setMenuId(null);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [menuId]);

  function handleLeaveChat() {
    modelActionEpoch.current += 1;
    invalidatePreviewRetry();
    for (const item of models) previousConversationTasks.current.add(item.id);
    const active = meshyFlow.getSnapshot();
    if ("taskId" in active) previousConversationTasks.current.add(active.taskId);
    modelActionReady.current = false;
    setModelActionEnabled(false);
    setActionModelIds([]);
    pendingInputs.current = {};
    clearLocalInputs();
    setGenerationReply(null);
    chatFlow.reset();
    meshyFlow.reset();
    resetComposer();
    setRecoveredModel(null);
    selectPreviewModel("");
    setShowHistory(null);
  }

  const historyControls = getHistory && (
    <div className="mx-auto mb-3 min-h-6 w-full max-w-[560px] shrink-0 text-sm text-gray-600">
      {hasHistoryAction ? (
        <button
          ref={historyAction}
          type="button"
          onClick={historyLoading ? undefined : history.error ? history.retry : history.loadMore}
          aria-disabled={historyLoading}
          aria-describedby={history.error && !historyLoading ? "create-chat-history-error" : undefined}
          className="rounded-lg border border-gray-200 bg-white px-3 py-2 font-medium text-gray-700 hover:border-[#5a7bff] hover:text-[#5a7bff] focus-visible:outline-2 focus-visible:outline-[#5a7bff] aria-disabled:cursor-wait aria-disabled:text-gray-500"
        >
          {history.error ? t("다시 시도") : t("이전 채팅 기록 더 보기")}
        </button>
      ) : (
        <p ref={historyEnd} tabIndex={-1} role={historyLoading || olderPageRevision > 0 ? "status" : undefined}
          className={historyLoading ? undefined : "sr-only"}>
          {historyLoading ? t("채팅 기록을 불러오는 중이에요.") : t("이전 채팅 기록이 더 이상 없어요.")}
        </p>
      )}
      {history.error && !historyLoading && (
        <p id="create-chat-history-error" role="alert">{history.error}</p>
      )}
      {hasHistoryAction && (
        <span role="status" className="sr-only">{historyLoading ? t("채팅 기록을 불러오는 중이에요.") : ""}</span>
      )}
    </div>
  );

  const actionClass = "min-h-9 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 transition-colors hover:border-[#5a7bff] hover:text-[#5a7bff] focus-visible:outline-2 focus-visible:outline-[#5a7bff]";
  const canRecheck = canRecheckCreateApiTask(meshyState);
  const modelsFailed = savedModelsStatus === "error" || savedModelsStatus === "retrying";
  function retrySavedModels() {
    if (savedModelsStatus !== "error") return;
    setSavedModelsStatus("retrying");
    setSavedModelsRevision((revision) => revision + 1);
  }
  const status = (inputError || modelsFailed || feedback.some(Boolean)) && (
    <CreateStatusCard busy={busy} actions={(busy || canRecheck || modelsFailed) && <>
      {busy && <button type="button" onClick={() => { chatFlow.stop(); meshyFlow.stop(); }} className={actionClass}>{t("대기 중단")}</button>}
      {canRecheck && (
        <button type="button" onClick={meshyFlow.recheck} className={actionClass}>
          {meshyState.phase === "observing-stopped" && meshyState.reason === "reauth-required"
            ? t("재인증 후 상태 다시 조회") : t("상태 다시 조회")}
        </button>
      )}
      {modelsFailed && (
        <button type="button" onClick={retrySavedModels} aria-disabled={savedModelsStatus === "retrying"}
          aria-describedby="create-saved-models-error" className={actionClass}>
          {savedModelsStatus === "retrying" ? t("다시 불러오는 중…") : t("다시 시도")}
        </button>
      )}
    </>}>
      {inputError && <p role="alert" className="text-red-700">{inputError}</p>}
      {feedback.map((item) => item && (
        <p key={item.text} role={item.role} className={item.role === "alert" ? "text-red-700" : "font-medium text-gray-800"}>{item.text}</p>
      ))}
      {modelsFailed && (
        <p id="create-saved-models-error" role="alert" className="text-red-700">{t("저장된 모델을 불러오지 못했어요. 새 모델은 지금처럼 만들 수 있어요.")}</p>
      )}
      {busy && <p className="text-xs text-gray-500">{t("대기를 중단해도 서버에서 작업이 계속될 수 있어요.")}</p>}
    </CreateStatusCard>
  );

  return (
    <CreateWorkspaceLayout
      isBusy={busy}
      resultKey={model?.id}
      onDismissHistory={() => setShowHistory(false)}
      historyOpen={showHistory}
      // 한 번 여닫은 뒤에는 닫히는 움직임이 보이도록 목록을 남겨 둔다.
      history={(showHistory || historyChoice !== null) && (
        <HistorySidebarFrame>
          <button type="button" aria-label={t("새 채팅")} onClick={handleNewChat} disabled={!canSwitchConversation} className="flex min-h-12 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-[#5a7bff] px-3 text-base font-semibold text-white hover:bg-[#4a6ee5] disabled:cursor-wait disabled:opacity-60">
            <Plus aria-hidden="true" className="h-5 w-5" />{t("새 채팅")}</button>
          <ul className="mt-6 min-h-0 flex-1 space-y-1 overflow-y-auto">
            {conversations.map((conversation) => {
              const current = conversation.id === conversationId;
              const menuOpen = menuId === conversation.id;
              return (
                <li
                  key={conversation.id}
                  data-conversation-menu={menuOpen ? "" : undefined}
                  className={"group relative flex items-center rounded-lg " + (current ? "bg-[#f4f5ff]" : "hover:bg-gray-100")}
                  onKeyDown={(event) => {
                    if (event.key !== "Escape" || !menuOpen) return;
                    event.stopPropagation();
                    setMenuId(null);
                  }}
                >
                  {renaming?.id === conversation.id ? (
                    <input
                      autoFocus
                      aria-label={t("채팅 이름")}
                      value={renaming.title}
                      maxLength={60}
                      onFocus={(event) => event.currentTarget.select()}
                      onChange={(event) => setRenaming({ id: conversation.id, title: event.currentTarget.value })}
                      onBlur={saveTitle}
                      onKeyDown={(event) => {
                        if (event.nativeEvent.isComposing) return;
                        if (event.key === "Enter") saveTitle();
                        if (event.key === "Escape") { event.stopPropagation(); setRenaming(null); }
                      }}
                      className="m-0.5 min-w-0 flex-1 rounded-md border border-[#5a7bff] bg-white px-2.5 py-1.5 text-sm text-gray-950 outline-none"
                    />
                  ) : (
                    <>
                      <button
                        type="button"
                        aria-current={current ? "true" : undefined}
                        onClick={() => { if (!current) showConversation(conversation.id); }}
                        disabled={!canSwitchConversation}
                        className={"min-w-0 flex-1 truncate rounded-lg py-2 pl-3 pr-1 text-left text-sm disabled:cursor-wait " +
                          (current ? "font-semibold text-gray-950" : "text-gray-700")}
                      >
                        {conversation.title}
                      </button>
                      <button
                        type="button"
                        aria-label={t("{0} 메뉴", conversation.title)}
                        aria-haspopup="menu"
                        aria-expanded={menuOpen}
                        onClick={() => setMenuId(menuOpen ? null : conversation.id)}
                        className={"mr-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-gray-500 transition-opacity hover:bg-gray-200 hover:text-gray-950 focus-visible:opacity-100 " +
                          (menuOpen || current ? "opacity-100" : "xl:opacity-0 xl:group-hover:opacity-100")}
                      >
                        <MoreHorizontal aria-hidden="true" className="h-4 w-4" />
                      </button>
                    </>
                  )}
                  {menuOpen && (
                    <div
                      role="menu"
                      ref={(element) => element?.scrollIntoView?.({ block: "nearest" })}
                      className="absolute right-1 top-full z-10 mt-1 w-40 rounded-xl border border-gray-200 bg-white p-1 shadow-lg motion-safe:animate-[menu-in_0.14s_ease-out]"
                    >
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => { setMenuId(null); setRenaming({ id: conversation.id, title: conversation.title }); }}
                        className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-gray-700 hover:bg-gray-100"
                      >
                        <Pencil aria-hidden="true" className="h-4 w-4" />{t("이름 바꾸기")}</button>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => hideConversation(conversation.id)}
                        disabled={!canSwitchConversation}
                        className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-red-600 hover:bg-red-50 disabled:cursor-wait disabled:opacity-60"
                      >
                        <Trash2 aria-hidden="true" className="h-4 w-4" />{t("채팅 삭제")}</button>
                    </div>
                  )}
                </li>
              );
            })}
            {history.hasMore && !oldestIsVisible && (
              <li>
                <button type="button" onClick={history.loadMore} className="w-full rounded-lg px-3 py-2 text-left text-xs font-medium text-gray-500 hover:bg-gray-100">{t("이전 채팅 더 보기")}</button>
              </li>
            )}
          </ul>
        </HistorySidebarFrame>
      )}
      chat={(
        <ChatHistoryCommit
          revision={olderPageRevision}
          olderPageNotice={history.olderPageNotice}
          hasAction={hasHistoryAction}
          listRef={messageList}
          actionRef={historyAction}
          endRef={historyEnd}
        >
          <ChatPanel
            {...attachments}
            draft={draft}
            draftTextareaRef={textarea}
            isGenerated={!!model}
            isLoading={busy}
            showLoadingCard={false}
            isPrintBlocked={false}
            messages={messages}
            historyControls={historyControls}
            messageListRef={messageList}
            historyMenuExpanded={showHistory}
            hint={showsChatLength
              ? t("채팅 글자 수 {0}/{1}", chatLength, MAX_CHAT_MESSAGE_LENGTH)
              : attachments.attachedImages.length > 0
              ? t("사진으로 3D 모델을 만들면 모양은 사진을 따르고, 글은 색과 질감에만 반영돼요")
              : t("‘손잡이가 있는 컵 만들어줘’처럼 요청하면 3D 모델을 만들어요")}
            feedback={status}
            submissionDisabled={!submissionEnabled}
            submitDisabled={!validInput}
            onDraftChange={(value) => { setDraft(value); setInputError(""); attachments.clearAttachmentError(); }}
            onDrop={(event) => submissionEnabled ? attachments.handleDrop(event) : event.preventDefault()}
            onDragOver={attachments.handleDragOver}
            onFileChange={(event) => {
            if (submissionEnabled) attachments.handleFileChange(event);
            else event.target.value = "";
          }}
            onInputKeyDown={handleComposerKeyDown}
            onPaste={(event) => { if (submissionEnabled) attachments.handlePaste(event); }}
            onRemoveAttachment={attachments.handleRemoveAttachment}
            onSubmit={handleSubmit}
            onToggleHistory={() => setShowHistory(!showHistory)}
          />
        </ChatHistoryCommit>
      )}
      preview={(
        <>
          <PreviewErrorBoundary key={model?.id + ":" + previewAttempt} fallback={(
              <section className="flex min-h-[720px] flex-col items-center justify-center gap-3 px-6 text-center xl:min-h-0">
                <p role="alert">{t("STL 미리보기를 불러오지 못했어요.")}</p>
                {model?.stlUrl && <button
                  type="button"
                  className="rounded-lg border border-gray-300 px-4 py-2 text-sm hover:bg-gray-50 disabled:cursor-wait disabled:opacity-60"
                  disabled={isRetryingPreview}
                  aria-busy={isRetryingPreview}
                  onClick={(event) => retryStlPreview(event.currentTarget, model)}
                >{isRetryingPreview ? t("미리보기 다시 불러오는 중…") : t("미리보기 다시 시도")}</button>}
              </section>
            )}>
              <PreviewPanel
                cameraDistance={cameraDistance}
                isGenerated={!!model}
                isPrintBlocked
                isPrintCheckFailed={false}
                isPrintStatusChecking={false}
                modelParams={modelParams}
                printSuccessPhase="hidden"
                recoverPreviewErrors={false}
                onZoom={handleZoom}
                printAction={printAction}
              />
            </PreviewErrorBoundary>
        </>
      )}
      versions={(
        <VersionHistory
          isGenerated={versions.length > 0}
          selectedVersionId={activeModelId}
          onSelectVersion={selectPreviewModel}
          versions={versions}
          emptyMessage={savedModelsStatus === "error" ? t("저장된 모델을 불러오지 못했어요.")
            : savedModelsStatus !== "ready" ? t("저장된 모델을 불러오는 중이에요.")
            : hasUnknownModel ? t("어느 채팅에서 만들었는지 아직 확인하지 못한 모델이 있어요. 이전 채팅 기록을 불러오면 확인할 수 있어요.") : undefined}
          showAutosave={false}
        />
      )}
    />
  );
}
