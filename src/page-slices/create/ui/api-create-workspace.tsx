"use client";

import {
  Component, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore,
  type ComponentProps, type ComponentType, type FormEvent, type KeyboardEvent, type ReactNode, type RefObject,
} from "react";
import { ChevronDown, Plus } from "lucide-react";
import { PrintModelButton } from "@/features/print-artwork";
import { PublishArtworkButton } from "@/features/publish-artwork";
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
  paused: "상태 조회를 중단했습니다. 서버에서 모델 생성이 계속될 수 있습니다.",
  "registration-pending": "기존 작업의 상태를 아직 확인할 수 없습니다. 같은 작업의 상태를 다시 조회할 수 있습니다.",
  "not-found": "서버에서 작업을 찾을 수 없습니다. 작업이 만료됐거나 조회할 수 없는 상태일 수 있어요. 같은 작업을 다시 조회할 수 있으며, 확인 전에는 새 모델 생성이 제한됩니다.",
  "access-denied": "이 작업의 조회 권한을 확인할 수 없습니다. 새 생성 요청은 제한됩니다.",
  "reauth-required": "인증이 만료되었습니다. 같은 계정으로 다시 로그인한 뒤 기존 작업 상태를 조회해 주세요.",
  "lookup-failed": "상태 조회에 실패했습니다. 서버에서 모델 생성이 계속될 수 있습니다.",
} satisfies Record<Extract<CreateApiState, { phase: "observing-stopped" }>["reason"], string>;

function describeState(state: CreateApiState) {
  switch (state.phase) {
    case "idle":
      return null;
    case "restoring":
      return { role: "status", text: "이 탭의 이전 요청 상태를 확인하는 중입니다." };
    case "storage-unavailable":
      return { role: "alert", text: "이전 요청 기록을 안전하게 확인하거나 저장할 수 없어 새 요청을 제한하고 있습니다." };
    case "submitting":
      return {
        role: "status",
        text: state.kind === "chat" ? "메시지를 보내는 중입니다." : "3D 모델 생성 요청을 보내는 중입니다.",
      };
    case "pending":
      return { role: "status", text: "3D 모델을 생성하는 중입니다." };
    case "waiting-to-resume":
      return { role: "status", text: "이전 상태 조회가 끝나기를 기다리고 있습니다. 종료 후 5초 뒤에 다시 조회합니다." };
    case "succeeded":
      return "reply" in state.result
        ? { role: "status", text: "메시지 답변을 받았습니다." }
        : { role: "status", text: "3D 모델 생성이 완료되었습니다." };
    case "failed":
      return { role: "alert", text: "3D 모델 생성에 실패했습니다." };
    case "observing-stopped":
      return { role: "alert", text: stoppedMessages[state.reason] };
    case "uncertain":
      return {
        role: "alert",
        text: (state.message ? state.message + " " : "") +
          "이전 요청이 접수됐는지 확인할 수 없습니다. 서버에서 처리 중일 수 있어 중복을 방지하기 위해 새 요청을 제한하고 있습니다. 입력 초기화로는 제한이 해제되지 않으니 관리자에게 문의해 주세요.",
      };
    case "rejected":
      return { role: "alert", text: state.message };
  }
}

interface CompletedModelContext {
  sessionId: string;
  model: { id: string; name: string; status: "SUCCEEDED"; colored?: boolean };
}

interface ApiCreateWorkspaceProps {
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

export function AuthenticatedApiCreateWorkspace({ userId, sessionId }: { userId: string; sessionId: string }) {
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
          {error ? "채팅과 모델 생성에 필요한 로그인 세션을 확인하지 못했어요." : "채팅과 모델 생성을 준비하는 중이에요."}
        </p>
      </>
    );
  }
  return <ApiCreateWorkspace {...connection} requestScope={connection.scope} sessionId={sessionId} ModelAction={CreateModelActions} />;
}

/** 완성된 모델의 출력하기와 Feed 공개 버튼. */
function CreateModelActions(props: ComponentProps<typeof PrintModelButton>) {
  // 출력 칸은 [출력 | 다운로드] 2열 격자라 두 버튼을 한 칸으로 묶는다.
  return (
    <div className="min-w-0">
      <PrintModelButton {...props} />
      <PublishArtworkButton meshyTaskId={props.model.id} title={props.model.name} />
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

function ScopedApiCreateWorkspace({ transport, requestScope, sessionId, getVerifiedAccountScope, getHistory, getModels, ModelAction }: ApiCreateWorkspaceProps) {
  const [chatFlow] = useState(() => createApiGenerationFlow(transport, requestScope, sessionId, "chat"));
  const [meshyFlow] = useState(() => createApiGenerationFlow(transport, requestScope, sessionId, "meshy"));
  const chatState = useSyncExternalStore(chatFlow.subscribe, chatFlow.getSnapshot, chatFlow.getSnapshot);
  const meshyState = useSyncExternalStore(meshyFlow.subscribe, meshyFlow.getSnapshot, meshyFlow.getSnapshot);
  const messageList = useRef<HTMLDivElement>(null);
  const historyAction = useRef<HTMLButtonElement>(null);
  const historyEnd = useRef<HTMLParagraphElement>(null);
  const history = useCreateChatHistory(getHistory);
  const {
    appendInput, appendReply, acknowledgeModel, markInput, clearLocalInputs, refreshLatest,
    olderPageRevision, loading: historyLoading,
  } = history;
  const hasHistoryAction = history.hasMore || Boolean(history.error);
  const attachments = useCreateAttachments();
  const { resetAttachments } = attachments;
  const [kind, setKind] = useState<CreateApiAction["kind"]>("chat");
  const [draft, setDraft] = useState("");
  const [inputError, setInputError] = useState("");
  const pendingInputs = useRef<Partial<Record<"chat" | "meshy", { id: string; cleared: boolean }>>>({});
  const scrollToSubmission = useRef(false);
  const resetComposer = useCallback(() => {
    setDraft("");
    resetAttachments();
    setInputError("");
  }, [resetAttachments]);
  const [showHistory, setShowHistory] = useState(false);
  const [models, setModels] = useState<DesignVersion[]>([]);
  const [savedModelsRevision, setSavedModelsRevision] = useState(0);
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
  const chatFeedback = describeState(chatState);
  const meshyFeedback = describeState(meshyState);
  const feedback = [chatFeedback, meshyFeedback?.text === chatFeedback?.text ? null : meshyFeedback];
  const busy = chatState.phase === "submitting" || meshyState.phase === "submitting" ||
    meshyState.phase === "pending" || meshyState.phase === "waiting-to-resume";
  const chatEnabled = !!transport && canSubmitCreateApiAction(chatState);
  const meshyEnabled = !!transport && canSubmitCreateApiAction(meshyState);
  const canSelectAction = !busy && (chatEnabled || meshyEnabled);
  const submissionEnabled = !busy && (kind === "chat" ? chatEnabled : meshyEnabled);
  const hasImage = attachments.attachedImages.length > 0;
  const hasText = draft.trim().length > 0;
  const validInput = kind === "image" ? hasImage && !hasText : hasText && (kind !== "text" || !hasImage);
  const model = models.find(({ id }) => id === selectedModel);
  const modelActionContext = useMemo<CompletedModelContext | null>(() =>
    ModelAction && sessionId && modelActionEnabled && model?.stlUrl && actionModelIds.includes(model.id)
      ? { sessionId, model: { id: model.id, name: model.label, status: "SUCCEEDED", colored: Boolean(model.glbUrl) } }
      : null, [ModelAction, sessionId, modelActionEnabled, model, actionModelIds]);
  const isRetryingPreview = previewRetry !== null && previewRetry.modelId === model?.id &&
    previewRetry.stlUrl === model?.stlUrl && previewRetry.scope.sessionId === sessionId &&
    previewRetry.scope.requestScope === requestScope;
  const messages = useMemo(() => mergeCreateChatMessages(history.chats, history.pendingReplies, history.submittedInputs),
    [history.chats, history.pendingReplies, history.submittedInputs]);

  useLayoutEffect(() => {
    if (!scrollToSubmission.current) return;
    scrollToSubmission.current = false;
    messageList.current?.lastElementChild?.scrollIntoView({ block: "nearest" });
  }, [messages]);
  const stlUrl = model?.stlUrl ?? "";
  const glbUrl = model?.glbUrl;
  const modelParams = useMemo<Pick<ResolvedArtworkModelParams, "stlUrl" | "color" | "scale"> & { glbUrl?: string }>(() => ({
    stlUrl, glbUrl, color: "#9ca3af", scale: [1, 1, 1],
  }), [stlUrl, glbUrl]);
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
      if (controller.signal.aborted || !requestScope ||
        getVerifiedAccountScope?.("request") !== requestScope || saved.length === 0) return;

      const extras = new Map(saved.map(({ taskId, thumbnailUrl, glbUrl }) => [taskId, { thumbnailUrl, glbUrl }]));
      setModels((current) => [
        ...saved.filter(({ taskId }) => !current.some(({ id }) => id === taskId))
          .map(({ taskId, modelUrl }) => ({ id: taskId, stlUrl: modelUrl, description: "생성된 STL 모델", meta: "" })),
        ...current,
      ].map((version, index) => ({
        ...version, label: "버전 " + (index + 1),
        ...extras.get(version.id),
      })));

      if (modelActionEpoch.current !== actionEpoch) return;
      const eligibleIds = saved.map(({ taskId }) => taskId)
        .filter((id) => !previousConversationTasks.current.has(id));
      if (eligibleIds.length > 0 && canSubmitCreateApiAction(meshyFlow.getSnapshot())) {
        modelActionReady.current = true;
        setModelActionEnabled(true);
        setActionModelIds((ids) => [...new Set([...eligibleIds, ...ids])]);
      }
      if (!currentModelId.current) selectPreviewModel(saved[saved.length - 1].taskId);
    }).catch(() => {
      // 목록을 못 불러와도 새로 만드는 흐름은 그대로 쓸 수 있다.
    });
    return () => controller.abort();
  }, [getModels, getVerifiedAccountScope, meshyFlow, requestScope, selectPreviewModel, savedModelsRevision]);

  useEffect(() => {
    function updateInput(channel: "chat" | "meshy", state: CreateApiState) {
      const pending = pendingInputs.current[channel];
      if (!pending) return undefined;
      if (state.phase === "pending" || state.phase === "waiting-to-resume" || state.phase === "succeeded") {
        if (!pending.cleared) {
          pending.cleared = true;
          resetComposer();
        }
      }
      if (state.phase === "rejected" || state.phase === "uncertain" || state.phase === "failed") {
        markInput(pending.id, state.phase === "rejected"
          ? (channel === "chat" ? "채팅 요청에 실패했어요." : "전송하지 못했어요.")
          : state.phase === "uncertain" ? "접수 여부를 확인할 수 없어요." : "모델 생성에 실패했어요.");
      }
      if (state.phase === "succeeded" || state.phase === "rejected" ||
        state.phase === "uncertain" || state.phase === "failed") delete pendingInputs.current[channel];
      return pending.id;
    }
    const unsubscribeChat = chatFlow.subscribe(() => {
      const next = chatFlow.getSnapshot();
      const inputId = updateInput("chat", next);
      if (next.phase !== "succeeded" || !("reply" in next.result)) return;
      const { chatId, reply } = next.result;
      appendReply(chatId, reply, inputId);
      refreshLatest();
    });
    const unsubscribeMeshy = meshyFlow.subscribe(() => {
      const next = meshyFlow.getSnapshot();
      const inputId = updateInput("meshy", next);
      if (next.phase !== "succeeded" || !("modelUrl" in next.result)) return;
      const { taskId, modelUrl } = next.result;
      if (inputId && "origin" in next && next.origin === "created") acknowledgeModel(inputId, taskId);
      else if (inputId) markInput(inputId, "기존 생성 작업을 복구했어요.");
      if ("origin" in next && next.origin === "created" && !previousConversationTasks.current.has(taskId)) {
        modelActionReady.current = true;
        setModelActionEnabled(true);
        setActionModelIds((ids) => ids.includes(taskId) ? ids : [...ids, taskId]);
      }
      setModels((previous) => previous.some(({ id }) => id === taskId) ? previous : [...previous, {
        id: taskId, label: "버전 " + (previous.length + 1), description: "생성된 STL 모델", meta: "", stlUrl: modelUrl,
      }]);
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
  }, [acknowledgeModel, appendReply, chatFlow, markInput, meshyFlow, refreshLatest, resetComposer, selectPreviewModel]);

  useEffect(() => {
    const input = textarea.current;
    if (!input) return;
    input.style.height = "auto";
    input.style.height = Math.min(input.scrollHeight, 200) + "px";
    input.style.overflowY = input.scrollHeight > 200 ? "auto" : "hidden";
  }, [draft, kind]);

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
      const { clearStlModel } = await loadArtworkViewer();
      if (activePreviewRetry.current !== attempt || !isCurrent() || !button.isConnected) return;
      clearStlModel(attempt.stlUrl);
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
    let action: CreateApiAction;
    if (kind === "image") {
      if (!image || text) {
        setInputError("이미지로 3D 모델을 생성하려면 이미지 한 장만 첨부해 주세요.");
        return;
      }
      action = { kind, image };
    } else {
      if (!text || (kind === "text" && image)) {
        setInputError(kind === "text" ? "텍스트로 3D 모델을 생성하려면 설명만 입력해 주세요." : "채팅 메시지를 입력해 주세요.");
        return;
      }
      action = kind === "chat" ? { kind, message: text, image } : { kind, prompt: text };
    }

    const channel = kind === "chat" ? "chat" : "meshy";
    const flow = channel === "chat" ? chatFlow : meshyFlow;
    const submittedMessage: ChatMessage = {
      id: "local:" + crypto.randomUUID(),
      role: "user",
      content: action.kind === "image" ? "" : text,
      ...(image ? { images: [{ file: image, name: image.name || "첨부 이미지" }] } : {}),
    };
    if (!flow.submit(action)) return;
    pendingInputs.current[channel] = { id: submittedMessage.id, cleared: false };
    scrollToSubmission.current = true;
    appendInput(submittedMessage, action.kind);
    if (action.kind !== "chat") {
      modelActionEpoch.current += 1;
      invalidatePreviewRetry();
      modelActionReady.current = false;
      setModelActionEnabled(false);
    }
    setInputError("");
  }

  function handleComposerKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (!event.repeat && submissionEnabled) event.currentTarget.form?.requestSubmit();
  }

  function handleNewChat() {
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
    chatFlow.reset();
    meshyFlow.reset();
    setKind("chat");
    resetComposer();
    setShowHistory(false);
  }

  const historyControls = getHistory && (
    <div className="mx-auto mb-3 min-h-6 w-full max-w-[480px] shrink-0 text-sm text-gray-600">
      {hasHistoryAction ? (
        <button
          ref={historyAction}
          type="button"
          onClick={historyLoading ? undefined : history.error ? history.retry : history.loadMore}
          aria-disabled={historyLoading}
          aria-describedby={history.error && !historyLoading ? "create-chat-history-error" : undefined}
          className="rounded-lg border border-gray-200 bg-white px-3 py-2 font-medium text-gray-700 hover:border-[#5a7bff] hover:text-[#5a7bff] focus-visible:outline-2 focus-visible:outline-[#5a7bff] aria-disabled:cursor-wait aria-disabled:text-gray-500"
        >
          {history.error ? "다시 시도" : "이전 채팅 기록 더 보기"}
        </button>
      ) : (
        <p ref={historyEnd} tabIndex={-1} role={historyLoading || olderPageRevision > 0 ? "status" : undefined}>
          {historyLoading ? "채팅 기록을 불러오는 중이에요." : "이전 채팅 기록이 더 이상 없어요."}
        </p>
      )}
      {history.error && !historyLoading && (
        <p id="create-chat-history-error" role="alert">{history.error}</p>
      )}
      {hasHistoryAction && (
        <span role="status" className="sr-only">{historyLoading ? "채팅 기록을 불러오는 중이에요." : ""}</span>
      )}
    </div>
  );

  const composerControls = (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <label className="flex min-w-0 flex-wrap items-center gap-2 text-xs font-medium text-gray-600">
        작업 종류
        <span className="relative min-w-0 max-w-full">
          <select
            value={kind}
            className="min-h-9 max-w-full appearance-none rounded-lg border border-[#dcdfff] bg-[#f4f5ff] py-1 pl-3 pr-9 text-sm font-semibold text-[#465ce0] outline-none focus-visible:ring-2 focus-visible:ring-[#5a7bff] disabled:opacity-50"
          onChange={(event) => {
            const value = event.currentTarget.value;
            if (value === "chat" || value === "text" || value === "image") setKind(value);
            setInputError("");
          }}
        >
          <option value="chat">채팅</option>
          <option value="text">텍스트로 3D 생성</option>
          <option value="image">이미지로 3D 생성</option>
          </select>
          <ChevronDown aria-hidden="true" className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#465ce0]" />
        </span>
      </label>
      {(hasText || hasImage) && chatState.phase === "idle" && meshyState.phase === "idle" && <button type="button" onClick={resetComposer} className="ml-auto rounded-lg border border-gray-200 px-2 py-1 text-xs text-gray-600 hover:text-[#5a7bff]">입력 초기화</button>}
    </div>
  );

  const actionClass = "min-h-9 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 transition-colors hover:border-[#5a7bff] hover:text-[#5a7bff] focus-visible:outline-2 focus-visible:outline-[#5a7bff]";
  const canRecheck = canRecheckCreateApiTask(meshyState);
  const canResetInput = chatState.phase !== "idle" || meshyState.phase !== "idle";
  const status = (inputError || feedback.some(Boolean) || canResetInput) && (
    <CreateStatusCard busy={busy} actions={(busy || canRecheck || canResetInput) && <>
      {busy && <button type="button" onClick={() => { chatFlow.stop(); meshyFlow.stop(); }} className={actionClass}>대기 중단</button>}
      {canRecheck && (
        <button type="button" onClick={meshyFlow.recheck} className={actionClass}>
          {meshyState.phase === "observing-stopped" && meshyState.reason === "reauth-required"
            ? "재인증 후 상태 다시 조회" : "상태 다시 조회"}
        </button>
      )}
      {canResetInput && <button type="button" onClick={resetComposer} className={actionClass}>입력 초기화</button>}
    </>}>
      {inputError && <p role="alert" className="text-red-700">{inputError}</p>}
      {feedback.map((item) => item && (
        <p key={item.text} role={item.role} className={item.role === "alert" ? "text-red-700" : "font-medium text-gray-800"}>{item.text}</p>
      ))}
      {busy && <p className="text-xs text-gray-500">대기를 중단해도 서버에서 작업이 계속될 수 있어요.</p>}
    </CreateStatusCard>
  );

  return (
    <CreateWorkspaceLayout
      isBusy={busy}
      resultKey={model?.id}
      history={showHistory && (
        <HistorySidebarFrame onClose={() => setShowHistory(false)}>
          <button type="button" aria-label="새 작업" onClick={handleNewChat} className="mt-6 flex min-h-11 items-center justify-center gap-2 rounded-lg bg-[#5a7bff] px-3 text-sm font-semibold text-white hover:bg-[#4a6ee5]">
            <Plus aria-hidden="true" className="h-4 w-4" />새 작업
          </button>
          <p className="mt-3 text-xs leading-5 text-gray-600">서버 채팅 기록과 모델은 유지돼요. 이 화면에서만 보관 중인 전송 내용과 입력은 초기화됩니다.</p>
          <p className="mt-8 text-xs font-semibold text-gray-400">채팅 기록</p>
          <p className="mt-3 text-sm text-gray-700">불러온 채팅 기록 {history.chats.length}개</p>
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
            composerControls={composerControls}
            composerControlsDisabled={!canSelectAction}
            feedback={status}
            submissionDisabled={!submissionEnabled}
            submitDisabled={!validInput}
            inputMode={kind}
            onClearDraft={() => { setDraft(""); setInputError(""); }}
            onDraftChange={(value) => { setDraft(value); setInputError(""); attachments.clearAttachmentError(); }}
            onDrop={(event) => submissionEnabled && kind !== "text" ? attachments.handleDrop(event) : event.preventDefault()}
            onDragOver={attachments.handleDragOver}
            onFileChange={(event) => {
            if (submissionEnabled && kind !== "text") attachments.handleFileChange(event);
            else event.target.value = "";
          }}
            onInputKeyDown={handleComposerKeyDown}
            onPaste={(event) => { if (submissionEnabled && kind !== "text") attachments.handlePaste(event); }}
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
                <p role="alert">STL 미리보기를 불러오지 못했어요.</p>
                {model?.stlUrl && <button
                  type="button"
                  className="rounded-lg border border-gray-300 px-4 py-2 text-sm hover:bg-gray-50 disabled:cursor-wait disabled:opacity-60"
                  disabled={isRetryingPreview}
                  aria-busy={isRetryingPreview}
                  onClick={(event) => retryStlPreview(event.currentTarget, model)}
                >{isRetryingPreview ? "미리보기 다시 불러오는 중…" : "미리보기 다시 시도"}</button>}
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
          isGenerated={models.length > 0}
          selectedVersionId={selectedModel}
          onSelectVersion={selectPreviewModel}
          versions={models}
          showAutosave={false}
        />
      )}
    />
  );
}
