import { i18n } from "./lib/i18n-stub.mjs";
import assert from "node:assert/strict";
import { randomUUID, webcrypto } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { Script } from "node:vm";
import ts from "typescript";
import { memo } from "react";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const modelPath = "src/page-slices/create/model/create-api-generation-flow.ts";
const uiPath = "src/page-slices/create/ui/api-create-workspace.tsx";
const pagePath = "src/page-slices/create/ui/create-page.tsx";
const allowed = new Set([
  modelPath, uiPath, pagePath,
  "src/page-slices/create/model/create-api-request-storage.ts",
  "src/page-slices/create/model/create-api-session.ts",
  "src/page-slices/create/model/use-create-attachments.ts",
  "src/page-slices/create/model/use-create-chat-history.ts",
  "src/page-slices/create/model/create-chat-messages.ts",
  "src/page-slices/create/model/create-intent.ts",
  "src/entities/chat/model/conversations.ts",
  "src/page-slices/create/ui/components/chat-message-image.tsx",
  "src/page-slices/create/ui/components/create-workspace-layout.tsx",
  "src/page-slices/create/ui/components/history-sidebar.tsx",
  "src/shared/ui/stl-model.ts",
  "src/page-slices/create/ui/components/chat-panel.tsx",
  "src/page-slices/create/ui/components/chat-message-cards.tsx",
  "src/page-slices/create/ui/components/preview-panel.tsx",
  "src/page-slices/create/ui/components/version-history.tsx",
  "src/features/send-chat-message/api/send-chat-message.ts",
  "src/entities/chat/api/chat-history.ts",
  "src/shared/api/index.ts", "src/shared/api/client.ts", "src/shared/api/auth.ts", "src/shared/api/server-message.ts",
  "src/shared/lib/account-password-policy.ts",
  "src/entities/chat/model/chat-input-error.ts",
  "src/features/generate-3d-model/api/generate-model.ts",
]);
const compiled = new Map();
const networkAttempts = [];
const sessionKey = "piston-api-session";
const sessionRecord = (id) => JSON.stringify({ id, accessToken: "fixture-token-" + id, refreshToken: "fixture-refresh-" + id });

test.afterEach(() => {
  assert.deepEqual(networkAttempts.splice(0), [], "No request can reach the real transport");
});
const tick = () => new Promise((done) => setImmediate(done));
const taskId = "fixture-task";
const url = "https://storage.invalid/fixture.stl";
const textAction = { kind: "text", prompt: "파란 컵 만들어줘" };
const image = new File(["fixture"], "fixture.png", { type: "image/png" });

const scope = "fixture-account";
const storageKey = "piston:create-api:pending:v1:" + scope;
const chatStorageKey = storageKey + ":chat";
const meshyStorageKey = storageKey + ":meshy";

function memoryStorage() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  };
}

function harness({ mock = false, authenticated = false, storage = memoryStorage(),
  auth = { account: scope, reauthenticatedAccount: null }, localStorage = memoryStorage(),
  fetchResponse, getHistory, prepareLayout, loadViewerModule } = {}) {
  const getVerifiedAccountScope = (purpose) =>
    purpose === "reauthentication" ? auth.reauthenticatedAccount : auth.account;
  const loaded = new Map();
  // Observe the actual module-owned lookup map without exporting it from production code.
  const lookupMaps = [];
  class TrackedLookupMap extends Map {
    constructor(...args) {
      super(...args);
      lookupMaps.push(this);
    }
  }
  const timers = new Map();
  const slots = [];
  const effects = new Map();
  const pendingEffects = [];
  const phases = ["layout", "passive"];
  let time = 0;
  let nextTimer = 0;
  let cursor = 0;
  let mounted = true;
  let scopedKey;
  let historyCommit;
  let nextHistoryCommit;
  const memoProps = new Map();
  const jsxs = (type, props, key) => ({ type, props, key });
  function renderPanels(tree) {
    if (Array.isArray(tree)) return tree.map(renderPanels);
    if (!tree?.props) return tree;
    const { type, props } = tree;
    if (type?.name === "ChatHistoryCommit") {
      nextHistoryCommit = { type, props };
      return renderPanels(props.children);
    }
    // Keep rendering memoized components for the existing DOM contract tests,
    // but record their actual default comparison inputs for bailout regressions.
    if (type?.$$typeof === Symbol.for("react.memo")) {
      assert.equal(type.compare, null, "Use React's default shallow prop comparison");
      memoProps.set(type.type.name, props);
      return renderPanels(type.type(props));
    }
    if (typeof type === "function" && ["ChatMarkdown", "CreateWorkspaceLayout", "HistorySidebarFrame", "CreateStatusCard", "ChatPanel", "GeneratedPreview", "PreviewPanel", "VersionHistory"].includes(type.name)) {
      return renderPanels(type(props));
    }
    return { ...tree, props: { ...props, children: renderPanels(props.children) } };
  }

  function registerEffect(phase, setup, dependencies) {
    const index = cursor++;
    const previous = effects.get(index);
    if (!previous || !dependencies || !previous.dependencies || dependencies.length !== previous.dependencies.length ||
      dependencies.some((value, position) => !Object.is(value, previous.dependencies[position]))) {
      pendingEffects.push({ index, phase, setup, dependencies });
    }
  }

  function unmount() {
    for (const phase of phases) {
      for (const effect of effects.values()) {
        if (effect.phase === phase) effect.cleanup?.();
      }
    }
    slots.length = 0;
    historyCommit = undefined;
    effects.clear();
    mounted = false;
  }

  function renderScoped(entry, commit = true) {
    if (!mounted || scopedKey !== entry.key) {
      assert(commit, "Uncommitted renders in this harness must reuse the mounted scope");
      if (mounted) unmount();
      scopedKey = entry.key;
      mounted = true;
    }
    cursor = 0;
    nextHistoryCommit = undefined;
    memoProps.clear();
    const tree = renderPanels(entry.type(entry.props));
    if (commit) {
      const previousProps = historyCommit?.props;
      let snapshot = null;
      if (nextHistoryCommit) {
        historyCommit ??= new nextHistoryCommit.type();
        historyCommit.props = nextHistoryCommit.props;
        if (previousProps) snapshot = historyCommit.getSnapshotBeforeUpdate(previousProps);
      }
      prepareLayout?.(tree);
      if (previousProps && nextHistoryCommit) historyCommit.componentDidUpdate(previousProps, {}, snapshot);
      for (const phase of phases) {
        for (const { index, phase: kind, setup, dependencies } of pendingEffects) {
          if (phase !== kind) continue;
          effects.get(index)?.cleanup?.();
          effects.set(index, { phase, dependencies, cleanup: setup() });
        }
      }
    }
    pendingEffects.length = 0;
    return tree;
  }
  const react = {
    Component: class {},
    memo,
    Suspense: "Suspense",
    lazy: () => "ArtworkModelPreview",
    useState(initial) {
      assert(mounted);
      const index = cursor++;
      if (!(index in slots)) slots[index] = typeof initial === "function" ? initial() : initial;
      return [slots[index], (next) => {
        assert(mounted, "state update after unmount");
        slots[index] = typeof next === "function" ? next(slots[index]) : next;
      }];
    },
    useRef(value) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = { current: value };
      return slots[index];
    },
    useEffect: (setup, dependencies) => registerEffect("passive", setup, dependencies),
    useLayoutEffect: (setup, dependencies) => registerEffect("layout", setup, dependencies),
    useSyncExternalStore(_subscribe, getSnapshot) { return getSnapshot(); },
    useMemo(calculate, deps) {
      const index = cursor++;
      const previous = slots[index];
      if (!previous || deps.length !== previous.deps.length ||
          deps.some((value, i) => !Object.is(value, previous.deps[i]))) {
        slots[index] = { value: calculate(), deps };
      }
      return slots[index].value;
    },
    useCallback(callback, deps) {
      if (!deps) return callback;
      const index = cursor++;
      const previous = slots[index];
      if (!previous || deps.some((value, i) => value !== previous.deps[i])) {
        slots[index] = { callback, deps };
      }
      return slots[index].callback;
    },
  };
  class FixtureStlLoader {}
  const stubs = {
    "@react-three/fiber": { useLoader: { clear(loader, modelUrl) {
      assert(FixtureStlLoader.prototype.isPrototypeOf(loader.prototype));
      clearedModels.push(modelUrl);
    } } },
    "three/examples/jsm/loaders/STLLoader.js": { STLLoader: FixtureStlLoader },
    react,
    "react/jsx-runtime": { jsx: jsxs, jsxs, Fragment: "fragment" },
    "next/navigation": { useRouter: () => ({ push: () => assert.fail("Unexpected navigation") }) },
    "@/shared/ui": { PistonLogo: "PistonLogo" },
    "@/shared/ui/stl-loading": { StlLoading: "StlLoading" },
    "./stl-download": {},
    "@/widgets/header": { Header: "Header", LoginRequiredModal: "LoginRequiredModal" },
    "@/features/print-artwork": { PrintModelButton: "PrintModelButton" },
    "@/features/publish-artwork": { PublishArtworkButton: "PublishArtworkButton" },

    "@/entities/session": { useAuth: () => typeof authenticated === "object" ? authenticated : { isLoggedIn: authenticated } },
    "lucide-react": new Proxy({}, { get: (_, name) => String(name) }),
    "next/image": { default: "Image" },
    get "@/features/stl-viewer"() {
      const viewer = {
        ArtworkModelPreview: "ArtworkModelPreview",
        clearFailedGlbModel: (modelUrl) => clearedGlbModels.push(modelUrl),
        clearStlModel: (modelUrl) => load("src/shared/ui/stl-model.ts").clearStlModel(modelUrl),
      };
      return loadViewerModule ? loadViewerModule(viewer) : viewer;
    },
    "@/shared/ui/demo-notice": { DemoNotice: "DemoNotice" },
    "@/shared/mock/mock-data": { isMockModeEnabled: () => mock },
    "./create-workspace": { default: "MockCreateWorkspace" },
    "./chat-markdown": { ChatMarkdown: function ChatMarkdown({ content }) { return jsxs("p", { children: content }); } },
  };
  const aliases = {
    "@/shared/api": "src/shared/api/index.ts",
    "@/shared/lib/account-password-policy": "src/shared/lib/account-password-policy.ts",
    "@/shared/api/auth": "src/shared/api/auth.ts",
    "@/features/send-chat-message": "src/features/send-chat-message/api/send-chat-message.ts",
    "@/entities/chat": "src/entities/chat/model/chat-input-error.ts",
    "@/features/generate-3d-model": "src/features/generate-3d-model/api/generate-model.ts",
  };

  function load(path) {
    assert(allowed.has(path), "Unexpected module: " + path);
    if (loaded.has(path)) return loaded.get(path);
    if (!compiled.has(path)) {
      const result = ts.transpileModule(readFileSync(resolve(root, path), "utf8"), {
        fileName: path,
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
      }).outputText;
      compiled.set(path, new Script("(function(require, exports) {\n" + result + "\n})", { filename: path }));
    }
    const exports = {};
    loaded.set(path, exports);
    const entry = compiled.get(path).runInNewContext({
      ...(path === modelPath ? { Map: TrackedLookupMap } : {}),
      AbortController, AbortSignal, Event, URL, URLSearchParams, Headers, File, FormData, TextEncoder, queueMicrotask,
      crypto: { randomUUID, subtle: webcrypto.subtle },
      window: {
        sessionStorage: storage, localStorage,
        navigator: { locks: { request: (_name, _options, run) => Promise.resolve().then(run) } },
      },
      document: { addEventListener() {}, removeEventListener() {} },
      performance: { now: () => time },
      process: { env: { NEXT_PUBLIC_API_BASE_URL: "https://blocked.invalid" } },
      fetch: (...args) => {
        if (fetchResponse) return fetchResponse(...args);
        networkAttempts.push(args[0]);
        assert.fail("Live network must never run");
      },
      setTimeout(callback, delay) {
        timers.set(++nextTimer, { callback, due: time + delay });
        return nextTimer;
      },
      clearTimeout(id) { timers.delete(id); },
    });
    entry((specifier) => {
      if (specifier === "@/shared/i18n") return i18n;
      if (specifier === "@/entities/chat") return {
        ...load(aliases["@/entities/chat"]), ...load("src/entities/chat/api/chat-history.ts"),
        ...load("src/entities/chat/model/conversations.ts"),
      };
      if (Object.hasOwn(stubs, specifier)) return stubs[specifier];
      if (Object.hasOwn(aliases, specifier)) return load(aliases[specifier]);
      assert(specifier.startsWith("."), "Unexpected import: " + specifier);
      const prefix = relative(root, resolve(root, dirname(path), specifier)).replaceAll("\\", "/");
      return load(allowed.has(prefix + ".tsx") ? prefix + ".tsx" : prefix + ".ts");
    }, exports);
    return exports;
  }

  const calls = [];
  const clearedModels = [];
  const clearedGlbModels = [];
  const transport = Object.fromEntries(["sendChatMessage", "generateTextTo3D", "generateImageTo3D", "getMeshyTaskStatus"]
    .map((method) => [method, (input, { signal }) => new Promise((resolve, reject) => {
      calls.push({ method, input, signal, resolve, reject });
    })]));
  return {
    calls, transport, storage, auth, clearedModels, clearedGlbModels,
    memoProps: (name) => memoProps.get(name),
    fallbackReplyIds() {
      // Canonical history rows use chatId; temporary assistant rows use id.
      // Inspect state values (not derived memoized message props) to detect retained copies.
      return slots.flatMap((slot) => Array.isArray(slot) ? slot : Array.from(slot?.pendingReplies ?? []))
        .filter((message) => message?.role === "assistant" && typeof message.id === "string")
        .map(({ id }) => id);
    },
    createIntent: () => load("src/page-slices/create/model/create-intent.ts"),
    conversations: () => load("src/entities/chat/model/conversations.ts"),
    bindApi: (id, account) => load("src/page-slices/create/model/create-api-session.ts").bindCreateApi(id, account),
    renderBoundWorkspace(bound, requestScope = scope, sessionId = "session-a", ModelAction) {
      return renderScoped(load(uiPath).ApiCreateWorkspace({ ...bound, requestScope, sessionId, ModelAction }));
    },
    flow(enabled = true, requestScope = scope, restore = true, authSessionId) {
      const flow = load(modelPath).createApiGenerationFlow(enabled ? transport : undefined, requestScope, authSessionId);
      flow.setAccountVerifier(getVerifiedAccountScope);
      if (restore) flow.restore();
      return flow;
    },
    chatInputError() {
      return new (load(aliases["@/entities/chat"]).ChatInputError)("message", "Synthetic invalid input");
    },
    timers: () => timers.size,
    lookupCount() {
      assert.equal(lookupMaps.length, 1, "The generation module owns the lookup coordination map");
      return lookupMaps[0].size;
    },
    advance(ms) {
      const end = time + ms;
      while (timers.size) {
        const next = [...timers].sort((a, b) => a[1].due - b[1].due)[0];
        if (next[1].due > end) break;
        timers.delete(next[0]);
        time = next[1].due;
        next[1].callback();
      }
      time = end;
    },
    preflightError() {
      return new (load(aliases["@/shared/api"]).ApiAuthPreflightError)("Synthetic auth rejection");
    },
    error(status, kind = "http") {
      return new (load(aliases["@/shared/api"]).ApiError)("Synthetic failure", status, null, kind);
    },
    conflict(id) {
      return new (load(aliases["@/features/generate-3d-model"]).MeshyTaskConflictError)(this.error(409), id);
    },
    renderWorkspace(injected = transport, requestScope = scope, verifier = getVerifiedAccountScope, commit = true, sessionId, printSimulation) {
      const ModelAction = printSimulation ? function FixtureModelAction() { return null; } : undefined;
      return renderScoped(load(uiPath).ApiCreateWorkspace({
        transport: injected, requestScope, sessionId, getVerifiedAccountScope: verifier, getHistory, ModelAction,
      }), commit);
    },
    renderPage() {
      cursor = 0;
      return load(pagePath).default();
    },
    unmount,
  };
}

function find(tree, predicate) {
  if (Array.isArray(tree)) {
    for (const child of tree) {
      const match = find(child, predicate);
      if (match) return match;
    }
  } else if (tree && typeof tree === "object") {
    if (predicate(tree)) return tree;
    return find(tree.props?.children, predicate);
  }
}

const element = (tree, type) => find(tree, (item) => item.type === type)?.props;
const role = (tree, name) => find(tree, ({ props }) => props.role === name)?.props;
const button = (tree, name) => find(tree, ({ type, props }) => type === "button" && props.children === name)?.props;
const shape = (value) => JSON.parse(JSON.stringify(value));
const formEvent = () => ({ preventDefault() {} });
function openNewWork(render) {
  find(render(), ({ props }) => props["aria-label"] === "대화 메뉴 열기").props.onClick();
  const control = find(render(), ({ props }) => props["aria-label"] === "새 채팅").props;
  control.onClick();
}

function chooseText(h) {
  element(h.renderWorkspace(), "textarea").onChange({ currentTarget: { value: textAction.prompt } });
}

async function accept(h, flow, conflict = false) {
  assert.equal(flow.submit(textAction), true);
  if (conflict) h.calls[0].reject(h.conflict(taskId));
  else h.calls[0].resolve({ taskId });
  await tick();
}

test("signed-out API route opens the existing login gate without a composer or requests", () => {
  const h = harness();
  const ui = h.renderPage();
  assert.equal(element(ui, "LoginRequiredModal").isOpen, true);
  assert.equal(element(ui, "form"), undefined);
  assert.equal(element(ui, "button"), undefined);
  assert.equal(element(ui, "a"), undefined);
  assert.equal(h.calls.length, 0);
  assert.equal(h.timers(), 0);
});

test("Mock route keeps the existing workspace and unauthenticated login gate", () => {
  assert.equal(harness({ mock: true, authenticated: true }).renderPage().type, "MockCreateWorkspace");
  assert.equal(element(harness({ mock: true }).renderPage(), "LoginRequiredModal").isOpen, true);
});

test("verified API route selects the keyed workspace and restoring auth does not mount it", () => {
  const auth = { isLoggedIn: true, user: { userId: "7" }, apiSessionId: "session-a", isRestoring: true };
  const h = harness({ authenticated: auth });
  assert.match(role(h.renderPage(), "status").children, /로그인 상태를 확인/);
  auth.isRestoring = false;
  const tree = h.renderPage();
  assert.equal(tree.type.name, "AuthenticatedApiCreateWorkspace");
  assert.equal(tree.key, JSON.stringify(["session-a", "7"]));
  const otherAccount = harness({ authenticated: { ...auth, user: { userId: "8" } } }).renderPage();
  assert.notEqual(otherAccount.key, tree.key, "Account identity must also isolate the bound workspace");
  assert.equal(tree.props.userId, "7");
  assert.equal(h.calls.length, 0);
});

function apiHarness(respond, prepareLayout, respondModels = () => Response.json([])) {
  const localStorage = memoryStorage();
  localStorage.setItem(sessionKey, sessionRecord("session-a"));
  const requests = [];
  const modelListRequests = [];
  const h = harness({ localStorage, prepareLayout, fetchResponse(address, options) {
    const url = new URL(address);
    assert.equal(url.origin, "https://blocked.invalid");
    if (url.pathname === "/meshy/tasks") {
      assert.equal(options.method, "GET");
      assert.match(options.headers.get("Authorization"), /^Bearer fixture-token-/);
      modelListRequests.push({ url, options });
      return respondModels(url, options);
    }
    assert.match(url.pathname, /^\/(?:chats\/messages|meshy\/(?:text-to-3d|image-to-3d|tasks\/[a-z-]+))$/);
    requests.push({ url, options });
    return respond(url, options);
  } });
  const bound = h.bindApi("session-a", scope);
  const render = () => h.renderBoundWorkspace(bound);
  return { h, bound, localStorage, requests, modelListRequests, render };
}

async function settleReplyRechecks(h, render) {
  for (let index = 0; index < 5; index++) {
    render();
    h.advance(2000);
    await tick();
  }
  render();
  assert.equal(h.timers(), 0);
}

const historyRow = (id) => ({
  chatId: String(id), role: id % 2 === 0 ? "ASSISTANT" : "USER", message: "History " + id,
  imageUrl: null, jobId: null, createdAt: new Date(Date.UTC(2026, 0, 1, 10, id)).toISOString(),
});
const historyRows = (first, count) => Array.from({ length: count }, (_, index) => historyRow(first + index));
const moreHistoryLabel = "이전 채팅 기록 더 보기";

function assertStableMemoProps(before, after) {
  assert(before && after, "Expected a React.memo boundary");
  assert.deepEqual(Object.keys(after), Object.keys(before));
  for (const key of Object.keys(before)) {
    assert(Object.is(after[key], before[key]), "Unexpected changed memo prop: " + key);
  }
}

test("draft edits preserve API message-list and empty-preview memo inputs while pagination updates rows", async () => {
  const { h, render, requests } = apiHarness((url, options) => {
    assert.equal(options.method, "GET");
    return Response.json(url.searchParams.has("cursor")
      ? { hasNext: false, nextCursor: null, chats: historyRows(1, 10) }
      : { hasNext: true, nextCursor: "11", chats: historyRows(11, 30) });
  });
  render();
  await tick();
  let tree = render();
  const list = h.memoProps("ChatMessageList");
  const preview = h.memoProps("PreviewPanel");
  assert.equal(list.messages.length, 30);
  assert.equal(preview.isGenerated, false);
  for (const draft of ["안", "안녕", "안녕하세요", ""]) {
    element(tree, "textarea").onChange({ currentTarget: { value: draft } });
    tree = render();
    assert.equal(element(tree, "textarea").value, draft);
    assertStableMemoProps(list, h.memoProps("ChatMessageList"));
    assertStableMemoProps(preview, h.memoProps("PreviewPanel"));
  }
  assert.equal(requests.length, 1, "Typing alone must not dispatch a request");
  button(tree, moreHistoryLabel).onClick();
  await tick();
  render();
  const expanded = h.memoProps("ChatMessageList");
  assert.notEqual(expanded.messages, list.messages);
  assert.deepEqual(Array.from(expanded.messages, ({ id }) => id), Array.from({ length: 40 }, (_, i) => String(i + 1)));
  assertStableMemoProps(preview, h.memoProps("PreviewPanel"));
  assert.equal(requests.length, 2);
  h.unmount();
});

test("draft edits preserve a generated API preview while zoom and model changes update it", async () => {
  const f = previewRetryFixture();
  await f.finishGeneration(f.startGeneration(), "first");
  let tree = f.render();
  const first = f.h.memoProps("PreviewPanel");
  assert.equal(first.isGenerated, true);
  assert.equal(first.modelParams.stlUrl, f.modelUrl("first"));
  element(tree, "textarea").onChange({ currentTarget: { value: "New unsent draft" } });
  tree = f.render();
  assertStableMemoProps(first, f.h.memoProps("PreviewPanel"));
  first.onZoom("in");
  f.render();
  const zoomed = f.h.memoProps("PreviewPanel");
  assert.equal(zoomed.cameraDistance, 38);
  assert.equal(zoomed.modelParams, first.modelParams);
  await f.finishGeneration(f.startGeneration(), "second");
  f.render();
  const second = f.h.memoProps("PreviewPanel");
  assert.equal(second.modelParams.stlUrl, f.modelUrl("second"));
  assert.equal(second.cameraDistance, 42);
  assert.notEqual(second.modelParams, first.modelParams);
  f.h.unmount();
});

function fixtureChatLayout({ inner = true, innerHeight = 320, headerHeight = 0, errorHeight = () => 0 } = {}) {
  const scrollCalls = [];
  function scrollBy({ top, behavior }) {
    scrollCalls.push({ target: this, top, behavior });
    this.scrollTop = Math.max(0, Math.min(this.scrollTop + top, this.scrollHeight - this.clientHeight));
  }
  const documentElement = { clientHeight: Math.max(420, innerHeight + 180), scrollHeight: 10000, scrollTop: 0, scrollBy };
  const body = {};
  const document = {
    scrollingElement: documentElement, documentElement, body, activeElement: body,
    defaultView: { getComputedStyle: (element) => ({ overflowY: element.overflowY ?? "visible" }) },
  };
  const header = { getBoundingClientRect: () => ({ top: 0, bottom: headerHeight }) };
  const main = { parentElement: { querySelector: () => header } };
  let rows = [];
  let noticeHeight = 0;
  let actionRef, endRef;
  const focusable = (measure) => ({
    ownerDocument: document,
    getBoundingClientRect: measure,
    closest: () => main,
    focus(options) {
      assert.equal(options.preventScroll, true);
      document.activeElement = this;
    },
  });
  const action = { ownerDocument: document };
  const end = focusable(() => ({ top: 70 - documentElement.scrollTop, bottom: 90 - documentElement.scrollTop }));
  const list = {
    ownerDocument: document, overflowY: "auto",
    scrollTop: 0, clientTop: 0, scrollBy,
    closest: () => main,
    getBoundingClientRect: () => ({ top: 100 + noticeHeight - documentElement.scrollTop }),
    querySelectorAll: () => rows,
  };
  return {
    prepareLayout(tree) {
      const notice = find(tree, ({ props }) => props.id === "create-chat-history-error");
      noticeHeight = notice ? errorHeight(notice.props.children) : 0;
      const listProps = find(tree, ({ props }) => props.ref && props.className?.includes("[overflow-anchor:none]"))?.props;
      const newActionRef = find(tree, ({ type, props }) => type === "button" && props.ref &&
        (props.children === moreHistoryLabel || props.children === "다시 시도"))?.props.ref;
      const newEndRef = find(tree, ({ type, props }) => type === "p" && props.ref && props.tabIndex === -1)?.props.ref;
      if (actionRef && actionRef !== newActionRef) {
        actionRef.current = null;
        if (document.activeElement === action) document.activeElement = body;
      }
      if (endRef && endRef !== newEndRef) endRef.current = null;
      actionRef = newActionRef;
      endRef = newEndRef;
      if (actionRef) actionRef.current = action;
      if (endRef) endRef.current = end;
      if (listProps) listProps.ref.current = list;
      const children = listProps?.children.flat().filter((child) => child?.props?.["data-chat-id"]) ?? [];
      list.scrollHeight = children.length * 65;
      list.clientHeight = inner ? innerHeight - noticeHeight : list.scrollHeight;
      rows = Array.from(children, ({ props }, index) => ({
        dataset: { chatId: props["data-chat-id"] },
        ...focusable(() => {
          const top = list.getBoundingClientRect().top + index * 65 - list.scrollTop;
          return { top, bottom: top + 65 };
        }),
      }));
    },
    scroller: inner ? list : documentElement,
    scrollCalls, document, action, end,
    ids: () => Array.from(rows, ({ dataset }) => dataset.chatId),
    position: (id) => rows.find(({ dataset }) => dataset.chatId === id)?.getBoundingClientRect().top,
  };
}

test("older history is reachable with the menu closed and preserves the current visible chat after a 30-to-40 prepend", async () => {
  const layout = fixtureChatLayout();
  let finishOlder;
  const { requests, render } = apiHarness((url, { method }) => {
    assert.equal(method, "GET");
    assert.equal(url.searchParams.get("size"), "30");
    if (!url.searchParams.has("cursor")) {
      return Response.json({ hasNext: true, nextCursor: "11", chats: historyRows(11, 30) });
    }
    assert.equal(url.searchParams.get("cursor"), "11");
    return new Promise((resolve) => { finishOlder = resolve; });
  }, layout.prepareLayout);

  render();
  await tick();
  const initial = render();
  assert.equal(layout.scroller.scrollTop, 0);
  assert.equal(layout.ids().length, 30);
  const menu = find(initial, ({ props }) => props["aria-label"] === "대화 메뉴 열기").props;
  assert.equal(menu["aria-expanded"], false);
  const more = button(initial, moreHistoryLabel);
  assert(more);
  menu.onClick();
  assert.equal(find(render(), ({ props }) => props.id === menu["aria-controls"]).props.inert, false);
  find(render(), ({ props }) => props["aria-label"] === "대화 메뉴 열기").props.onClick();
  more.onClick();
  more.onClick();
  assert.equal(requests.length, 2, "Double activation before a render still sends one older-page read");
  assert.equal(button(render(), moreHistoryLabel)["aria-disabled"], true);

  layout.scroller.scrollTop = 34;
  finishOlder(Response.json({ hasNext: false, nextCursor: null, chats: [...historyRows(1, 10), historyRow(11)].reverse() }));
  await tick();
  // These final gestures happen after the response, while the committed DOM still contains 30 rows.
  layout.scroller.scrollTop = 67;
  layout.scroller.scrollTop = 82;
  const previousPosition = layout.position("12");
  const final = render();
  assert.deepEqual(layout.ids(), historyRows(1, 40).map(({ chatId }) => chatId));
  assert.equal(layout.position("12"), previousPosition);
  assert.equal(layout.scroller.scrollTop, 732);
  render();
  assert.deepEqual(layout.scrollCalls.map(({ top }) => top), [650]);
  assert.equal(button(final, moreHistoryLabel), undefined);
  assert(find(final, ({ props }) => props.children === "이전 채팅 기록이 더 이상 없어요."));
  more.onClick();
  assert.equal(requests.length, 2);
});

test("the same page restores into a newly overflowing list and clamps at the end of the range", async () => {
  for (const innerHeight of [1950, 2050]) {
    const layout = fixtureChatLayout({ innerHeight, headerHeight: 150 });
    const { render } = apiHarness((url) => Response.json(url.searchParams.has("cursor")
      ? { hasNext: false, nextCursor: null, chats: historyRows(1, 10) }
      : { hasNext: true, nextCursor: "11", chats: historyRows(11, 30) }), layout.prepareLayout);
    render();
    await tick();
    const initial = render();
    const before = layout.position("11");
    assert(layout.scroller.scrollHeight <= layout.scroller.clientHeight);
    button(initial, moreHistoryLabel).onClick();
    await tick();
    render();
    assert.equal(layout.scroller.scrollTop, 2600 - innerHeight);
    assert.equal(layout.position("11"), before + innerHeight - 1950);
    assert.deepEqual(layout.scrollCalls.map(({ target, top }) => [target === layout.scroller, top]), [[true, 650]]);
    assert.equal(layout.document.scrollingElement.scrollTop, 0);
  }
});

test("pagination keeps one focused action through failure and retry, then focuses the terminal notice", async () => {
  const layout = fixtureChatLayout();
  let olderReads = 0;
  const { render } = apiHarness((url) => {
    if (!url.searchParams.has("cursor")) {
      return Response.json({ hasNext: true, nextCursor: "11", chats: historyRows(11, 30) });
    }
    if (++olderReads === 1) return new Response(null, { status: 503 });
    return Response.json({ hasNext: false, nextCursor: null, chats: historyRows(1, 10) });
  }, layout.prepareLayout);
  render();
  await tick();
  const more = button(render(), moreHistoryLabel);
  layout.document.activeElement = more.ref.current;
  more.onClick();
  assert.equal(button(render(), moreHistoryLabel).ref.current, layout.action);
  await tick();
  const failed = render();
  const retry = button(failed, "다시 시도");
  assert.equal(retry.ref, more.ref);
  assert.equal(layout.document.activeElement, retry.ref.current);
  assert.equal(retry["aria-describedby"], "create-chat-history-error");
  retry.onClick();
  const retrying = button(render(), "다시 시도");
  assert.equal(retrying.ref.current, layout.action);
  assert.equal(retrying["aria-disabled"], true);
  assert.equal(layout.document.activeElement, layout.action);
  await tick();
  render();
  assert.equal(more.ref.current, null);
  assert.equal(layout.document.activeElement, layout.end);
});

test("an initial load retry keeps focus until the empty history status is shown", async () => {
  const layout = fixtureChatLayout();
  let reads = 0;
  const { render } = apiHarness(() => ++reads === 1 ? new Response(null, { status: 503 })
    : Response.json({ hasNext: false, nextCursor: null, chats: [] }), layout.prepareLayout);
  render();
  await tick();
  const retry = button(render(), "다시 시도");
  layout.document.activeElement = retry.ref.current;
  retry.onClick();
  assert.equal(button(render(), "다시 시도").ref.current, layout.document.activeElement);
  await tick();
  render();
  assert.equal(layout.document.activeElement, layout.end);
  assert.deepEqual(layout.scrollCalls, []);
});

test("a terminal page respects a new focus target and keeps mobile focus on a visible row", async () => {
  for (const movesFocus of [false, true]) {
    const layout = fixtureChatLayout({ inner: false, headerHeight: 65 });
    let finishOlder;
    const { render } = apiHarness((url) => url.searchParams.has("cursor")
      ? new Promise((resolve) => { finishOlder = resolve; })
      : Response.json({ hasNext: true, nextCursor: "11", chats: historyRows(11, 30) }), layout.prepareLayout);
    render();
    await tick();
    const more = button(render(), moreHistoryLabel);
    layout.document.activeElement = more.ref.current;
    more.onClick();
    const otherControl = {};
    if (movesFocus) layout.document.activeElement = otherControl;
    finishOlder(Response.json({ hasNext: false, nextCursor: null, chats: historyRows(1, 10) }));
    await tick();
    render();
    assert.equal(layout.position("11"), 100);
    assert.equal(layout.scroller.scrollTop, 650);
    if (movesFocus) assert.equal(layout.document.activeElement, otherControl);
    else assert.equal(layout.document.activeElement.dataset.chatId, "11");
  }
});

test("pending pagination cannot scroll or focus a remounted or different-account workspace", async () => {
  for (const changeAccount of [false, true]) {
    const layout = fixtureChatLayout();
    let finishOlder, olderSignal;
    const h = harness({ prepareLayout: layout.prepareLayout, getHistory: ({ cursor, signal }) => {
      if (cursor) {
        olderSignal = signal;
        return new Promise((resolve) => { finishOlder = resolve; });
      }
      return Promise.resolve({ hasNext: true, nextCursor: "11", chats: historyRows(11, 30) });
    } });
    h.renderWorkspace();
    await tick();
    const more = button(h.renderWorkspace(), moreHistoryLabel);
    layout.document.activeElement = more.ref.current;
    more.onClick();
    const newScope = changeAccount ? "other-account" : scope;
    if (!changeAccount) h.unmount();
    h.renderWorkspace(h.transport, newScope);
    assert(olderSignal.aborted);
    finishOlder({ hasNext: false, nextCursor: null, chats: historyRows(1, 10) });
    await tick();
    const newTree = h.renderWorkspace(h.transport, newScope);
    assert(button(newTree, moreHistoryLabel));
    assert.equal(layout.ids().length, 30);
    assert.deepEqual(layout.scrollCalls, []);
    assert.equal(layout.document.activeElement, layout.document.body);
  }
});

test("older-page errors and repeated retries keep the reading position with wrapped notices", async () => {
  for (const inner of [false, true]) {
    let noticeHeight = 20;
    const layout = fixtureChatLayout({ inner, errorHeight: () => noticeHeight, headerHeight: 65 });
    const pages = [new Response(null, { status: 503 }), new Response(null, { status: 503 }),
      Response.json({ hasNext: false, nextCursor: null, chats: historyRows(1, 10) })];
    const { render, requests } = apiHarness((url) => url.searchParams.has("cursor")
      ? pages.shift()
      : Response.json({ hasNext: true, nextCursor: "11", chats: historyRows(11, 30) }), layout.prepareLayout);
    render();
    await tick();
    const more = button(render(), moreHistoryLabel);
    layout.scroller.scrollTop = 115;
    layout.document.activeElement = more.ref.current;
    const before = layout.position("14");
    more.onClick();
    await tick();
    const failed = render();
    assert.equal(layout.position("14"), before, "The first error notice must not displace the reader");
    assert.equal(button(failed, "다시 시도").ref.current, layout.document.activeElement);

    noticeHeight = 60;
    button(failed, "다시 시도").onClick();
    assert.equal(button(render(), "다시 시도")["aria-disabled"], true);
    assert.equal(layout.position("14"), before, "Hiding the error during retry must not shift the row");
    await tick();
    const failedAgain = render();
    assert.equal(layout.position("14"), before, "A wrapped notice must not shift the row");
    assert.equal(button(failedAgain, "다시 시도").ref.current, layout.document.activeElement);

    button(failedAgain, "다시 시도").onClick();
    render();
    assert.equal(layout.position("14"), before);
    await tick();
    const final = render();
    assert.equal(layout.position("14"), before);
    assert.equal(layout.ids().length, 40);
    assert.equal(button(final, moreHistoryLabel), undefined);
    assert.notEqual(layout.document.activeElement, layout.document.body);
    render();
    assert.deepEqual(layout.scrollCalls.map(({ top }) => top), [20, -20, 60, -60, 650]);
    assert.deepEqual(requests.map(({ url }) => url.searchParams.get("cursor")), [null, "11", "11", "11"]);
  }
});

test("a fast retry combines removal of the error and prepending rows in one scroll correction", async () => {
  const layout = fixtureChatLayout({ inner: false, errorHeight: () => 60, headerHeight: 65 });
  let olderReads = 0;
  const { render } = apiHarness((url) => {
    if (!url.searchParams.has("cursor")) {
      return Response.json({ hasNext: true, nextCursor: "11", chats: historyRows(11, 30) });
    }
    if (++olderReads === 1) return new Response(null, { status: 503 });
    return Response.json({ hasNext: false, nextCursor: null, chats: historyRows(1, 10) });
  }, layout.prepareLayout);
  render();
  await tick();
  const more = button(render(), moreHistoryLabel);
  layout.scroller.scrollTop = 115;
  const before = layout.position("14");
  more.onClick();
  await tick();
  button(render(), "다시 시도").onClick();
  await tick();
  render();
  assert.equal(layout.position("14"), before);
  assert.deepEqual(layout.scrollCalls.map(({ top }) => top), [60, 590]);
});

test("invalid continuation retries the same cursor and empty or duplicate pages advance without adding rows", async () => {
  const layout = fixtureChatLayout();
  const pages = [
    { chats: historyRows(11, 30), hasNext: true, nextCursor: "11" },
    { chats: [], hasNext: true, nextCursor: "11" },
    { chats: [], hasNext: true, nextCursor: "9" },
    { chats: [historyRow(11)], hasNext: true, nextCursor: "8" },
    { chats: historyRows(1, 10), hasNext: false, nextCursor: null },
  ];
  const { render, requests } = apiHarness(() => Response.json(pages.shift()), layout.prepareLayout);
  render();
  await tick();
  for (const label of [moreHistoryLabel, "다시 시도", moreHistoryLabel]) {
    button(render(), label).onClick();
    await tick();
    render();
    assert.equal(layout.ids().length, 30);
  }
  button(render(), moreHistoryLabel).onClick();
  await tick();
  render();
  assert.deepEqual(layout.ids(), historyRows(1, 40).map(({ chatId }) => chatId));
  assert.deepEqual(requests.map(({ url }) => url.searchParams.get("cursor")), [null, "11", "11", "9", "8"]);
});

test("a nonempty first page without a continuation shows the end of history immediately", async () => {
  const { render, requests } = apiHarness(() =>
    Response.json({ hasNext: false, nextCursor: null, chats: historyRows(1, 2) }));
  render();
  await tick();
  const final = render();
  assert.equal(button(final, moreHistoryLabel), undefined);
  assert(find(final, ({ props }) => props.children === "이전 채팅 기록이 더 이상 없어요."));
  assert.equal(requests.length, 1);
});

test("a failed older-page read leaves the mobile document position alone and retries the same cursor", async () => {
  const layout = fixtureChatLayout({ inner: false });
  let olderCalls = 0;
  const { requests, render } = apiHarness((url, { method }) => {
    assert.equal(method, "GET");
    if (!url.searchParams.has("cursor")) {
      return Response.json({ hasNext: true, nextCursor: "11", chats: historyRows(11, 30) });
    }
    assert.equal(url.searchParams.get("cursor"), "11");
    if (++olderCalls === 1) return new Response(null, { status: 503 });
    return Response.json({ hasNext: false, nextCursor: null, chats: historyRows(2, 9) });
  }, layout.prepareLayout);

  render();
  await tick();
  const initial = render();
  layout.scroller.scrollTop = 61;
  const previousPosition = layout.position("11");
  const more = button(initial, moreHistoryLabel);
  more.onClick();
  await tick();
  const failed = render();
  assert.equal(layout.position("11"), previousPosition);
  assert.equal(layout.scroller.scrollTop, 61);
  assert.equal(layout.ids().length, 30);
  assert(find(failed, ({ props }) => props.role === "alert" && JSON.stringify(props.children).includes("채팅 기록을 불러오지 못했어요")));
  button(failed, "다시 시도").onClick();
  await tick();
  const final = render();
  assert.deepEqual(layout.ids(), historyRows(2, 39).map(({ chatId }) => chatId));
  assert.match(find(final, ({ props }) => props["data-chat-id"] === "2").props.className, /justify-start/);
  assert.equal(layout.position("11"), previousPosition);
  assert.equal(layout.scroller.scrollTop, 646);
  assert.equal(requests.length, 3);
});

test("authenticated chat history requests older cursor pages and user submission sends one billable multipart POST", async () => {
  const row = (chatId, message) => ({
    chatId, role: "USER", message, imageUrl: null, jobId: null, createdAt: "2026-01-01T10:00:00Z",
  });
  const { requests, render } = apiHarness((url, options) => {
    assert.equal(options.headers.get("Authorization"), "Bearer fixture-token-session-a");
    if (options.method === "POST") {
      assert(options.body instanceof FormData);
      assert.equal(options.headers.get("Content-Type"), null);
      assert.equal(options.body.get("message"), "Synthetic question");
      assert.equal(options.body.get("image"), image);
      return Response.json({ chatId: "4", jobId: null, reply: "Synthetic answer" }, { status: 201 });
    }
    assert.equal(url.searchParams.get("size"), "30");
    if (url.searchParams.has("cursor")) {
      assert.equal(url.searchParams.get("cursor"), "cursor/older+");
      return Response.json({ hasNext: false, nextCursor: null, chats: [row("1", "Older message")] });
    }
    return Response.json({ hasNext: true, nextCursor: "cursor/older+", chats: [row("2", "Latest message")] });
  });

  render();
  await tick();
  element(render(), "textarea").onChange({ currentTarget: { value: "Synthetic question" } });
  element(render(), "input").onChange({ target: { files: [image], value: "" } });
  const form = element(render(), "form");
  form.onSubmit(formEvent());
  form.onSubmit(formEvent());
  await tick();
  assert(find(render(), ({ props }) => props.children === "Synthetic answer"));
  button(render(), moreHistoryLabel).onClick();
  await tick();
  const visible = JSON.stringify(render());
  assert(visible.indexOf("Older message") < visible.indexOf("Latest message"));
  assert.deepEqual(requests.map(({ options }) => options.method), ["GET", "POST", "GET", "GET"]);
});

test("bound image generation waits between GETs and enables STL only on server success", async () => {
  let statuses = 0;
  const { h, requests, render } = apiHarness((target, options) => {
    if (target.pathname === "/chats/messages") {
      return Response.json({ hasNext: false, nextCursor: null, chats: [] });
    }
    if (options.method === "POST") {
      assert.equal(target.pathname, "/meshy/image-to-3d");
      assert.equal(options.body.get("image"), image);
      assert.equal(options.headers.get("Content-Type"), null);
      return Response.json({ taskId }, { status: 202 });
    }
    assert.equal(target.pathname, "/meshy/tasks/" + taskId);
    return Response.json(++statuses === 1 ? { taskId, status: "PENDING" } : { taskId, status: "SUCCEEDED", modelUrl: url });
  });
  render();
  await tick();
  element(render(), "input").onChange({ target: { files: [image], value: "" } });
  element(render(), "form").onSubmit(formEvent());
  await tick();
  h.advance(4999);
  assert.deepEqual(requests.map(({ url }) => url.pathname), ["/chats/messages", "/meshy/image-to-3d", "/chats/messages"]);
  h.advance(1);
  await tick();
  assert.equal(statuses, 1);
  assert.equal(element(render(), "ArtworkModelPreview"), undefined);
  h.advance(4999);
  assert.equal(statuses, 1);
  h.advance(1);
  await tick();
  assert.equal(element(render(), "ArtworkModelPreview").stlUrl, url);
  assert.equal(button(render(), "미리보기 전용").disabled, true);
  await settleReplyRechecks(h, render);
  const generation = requests.filter(({ url }) => url.pathname !== "/chats/messages");
  assert.deepEqual(generation.map(({ options }) => options.method), ["POST", "GET", "GET"]);
  assert.equal(requests.length - generation.length, 5, "initial, start, completion and two bounded history reads");
});

test("the bound API cannot send with a replacement session or surface a late successful response", async () => {
  let started, respond;
  const hasStarted = new Promise((resolve) => { started = resolve; });
  const { bound, localStorage, requests } = apiHarness(() => new Promise((resolve) => {
    respond = resolve;
    started();
  }));
  assert.equal(bound.getVerifiedAccountScope("reauthentication", "session-a"), null);
  assert.equal(bound.getVerifiedAccountScope("reauthentication", "old-session"), scope);
  const pending = bound.transport.generateTextTo3D({ prompt: "Synthetic request" });
  await hasStarted;
  localStorage.setItem(sessionKey, sessionRecord("session-b"));
  respond(Response.json({ taskId }, { status: 202 }));
  await assert.rejects(pending, { status: 401 });
  const count = requests.length;
  assert.equal(count, 1);
  await assert.rejects(bound.transport.generateTextTo3D({ prompt: "Another request" }), { status: 401 });
  assert.equal(requests.length, count);
  assert(requests.every(({ options }) => options.headers.get("Authorization") === "Bearer fixture-token-session-a"));
});

test("a real 409 decoder resumes the existing task without another paid POST", async () => {
  const { h, requests, render } = apiHarness((target, options) => {
    if (target.pathname === "/chats/messages") return Response.json({ hasNext: false, nextCursor: null, chats: [] });
    if (options.method === "POST") return Response.json({ message: "Existing fixture task", taskId }, { status: 409 });
    assert.equal(target.pathname, "/meshy/tasks/" + taskId);
    return Response.json({ taskId, status: "FAILED", failureReason: "Synthetic failure" });
  });
  render();
  await tick();
  element(render(), "textarea").onChange({ currentTarget: { value: textAction.prompt } });
  element(render(), "form").onSubmit(formEvent());
  await tick();
  h.advance(5000);
  await tick();
  assert.match(role(render(), "alert").children, /생성에 실패/);
  assert.equal(element(render(), "ArtworkModelPreview"), undefined);
  await settleReplyRechecks(h, render);
  assert.deepEqual(requests.map(({ url, options }) => [options.method, url.pathname]),
    [["GET", "/chats/messages"], ["POST", "/meshy/text-to-3d"], ["GET", "/meshy/tasks/" + taskId],
      ...Array(3).fill(["GET", "/chats/messages"])]);
});

test("changing the bound session aborts history and keeps late old-account messages out of the UI", async () => {
  let resolveOld;
  const { h, localStorage, requests, render } = apiHarness((_, options) => {
    if (options.headers.get("Authorization") === "Bearer fixture-token-session-a") {
      return new Promise((resolve) => { resolveOld = resolve; });
    }
    return Response.json({ hasNext: false, nextCursor: null, chats: [] });
  });
  render();
  await tick();
  assert.equal(requests.length, 1);
  localStorage.setItem(sessionKey, sessionRecord("session-b"));
  const other = h.bindApi("session-b", "another-account");
  h.renderBoundWorkspace(other, "another-account", "session-b");
  await tick();
  assert.equal(requests[0].options.signal.aborted, true);
  resolveOld(Response.json({ hasNext: false, nextCursor: null, chats: [{
    chatId: "99", role: "USER", message: "Old account message", imageUrl: null, jobId: null, createdAt: "2026-01-01T10:00:00Z",
  }] }));
  await tick();
  assert.equal(JSON.stringify(h.renderBoundWorkspace(other, "another-account", "session-b")).includes("Old account message"), false);
  assert.equal(requests.length, 2);
});

test("a saved 401 records the rejected session and only a new authenticated session can resume it", async () => {
  const { h, bound, localStorage } = apiHarness(() => assert.fail("Injected flow should not use HTTP"));
  const first = h.flow(true, scope, true, "session-a");
  first.setAccountVerifier(bound.getVerifiedAccountScope);
  await accept(h, first);
  h.advance(5000);
  h.calls[1].reject(h.error(401));
  await tick();
  const saved = JSON.parse(h.storage.getItem(storageKey));
  assert.equal(saved.authSessionId, "session-a");
  assert.equal(first.recheck(), false);
  assert.equal(h.timers(), 0);

  localStorage.setItem(sessionKey, sessionRecord("session-b"));
  const next = h.flow(true, scope, true, "session-b");
  next.setAccountVerifier(h.bindApi("session-b", scope).getVerifiedAccountScope);
  assert.equal(next.recheck(), true);
  h.advance(5000);
  assert.deepEqual(h.calls.map(({ method }) => method), ["generateTextTo3D", "getMeshyTaskStatus", "getMeshyTaskStatus"]);
  h.calls[2].resolve({ taskId, status: "PENDING" });
  await tick();
  assert.equal(JSON.parse(h.storage.getItem(storageKey)).authSessionId, undefined);
  next.stop();
});

test("a flow without a transport rejects direct submissions and schedules nothing", () => {
  const h = harness();
  const flow = h.flow(false);
  assert.equal(flow.submit(textAction), false);
  assert.equal(flow.getSnapshot().phase, "idle");
  assert.equal(h.calls.length, 0);
  assert.equal(h.timers(), 0);
});

test("one explicit chat submission makes one call, keeps the input File, and never generates a model", async () => {
  const h = harness();
  const flow = h.flow();
  assert.equal(flow.submit({ kind: "chat", message: "Fixture message", image }), true);
  assert.deepEqual(shape(flow.getSnapshot()), { phase: "submitting", kind: "chat" });
  assert.deepEqual(h.calls.map(({ method }) => method), ["sendChatMessage"]);
  assert.equal(h.calls[0].input.image, image);
  h.calls[0].resolve({ chatId: "fixture-chat", jobId: null, reply: "Fixture reply" });
  await tick();
  assert.equal(flow.getSnapshot().result.reply, "Fixture reply");
  h.advance(10000);
  assert.equal(h.calls.length, 1);
});

test("a text action stores the accepted task ID and waits 5000 ms before its first GET", async () => {
  const h = harness();
  const flow = h.flow();
  await accept(h, flow);
  assert.equal(h.calls[0].method, "generateTextTo3D");
  assert.deepEqual(shape(h.calls[0].input), { prompt: textAction.prompt });
  assert.equal(flow.getSnapshot().phase, "pending");
  assert.equal(flow.getSnapshot().taskId, taskId);
  h.advance(4999);
  assert.equal(h.calls.length, 1);
  h.advance(1);
  assert.equal(h.calls[1].method, "getMeshyTaskStatus");
  assert.equal(h.calls[1].input, taskId);
  assert.equal(h.calls[0].signal, h.calls[1].signal);
});

test("an image action passes the original File and sends no other kind of POST", async () => {
  const h = harness();
  const flow = h.flow();
  assert.equal(flow.submit({ kind: "image", image }), true);
  assert.deepEqual(h.calls.map(({ method }) => method), ["generateImageTo3D"]);
  assert.equal(h.calls[0].input.image, image);
  h.calls[0].resolve({ taskId });
  await tick();
  assert.equal(flow.getSnapshot().taskId, taskId);
});

test("a slow GET never overlaps and PENDING schedules the next GET after completion", async () => {
  const h = harness();
  const flow = h.flow();
  await accept(h, flow);
  h.advance(5000);
  h.advance(30000);
  assert.equal(h.calls.length, 2);
  assert.equal(h.timers(), 0);
  h.calls[1].resolve({ taskId, status: "PENDING" });
  await tick();
  h.advance(4999);
  assert.equal(h.calls.length, 2);
  h.advance(1);
  assert.equal(h.calls.length, 3);
  assert.equal(flow.getSnapshot().phase, "pending");
});

for (const [status, extra] of [
  ["SUCCEEDED", { modelUrl: url }],
  ["FAILED", { failureReason: "Fixture failure" }],
]) {
  test(status + " is terminal and leaves no polling timer", async () => {
    const h = harness();
    const flow = h.flow();
    await accept(h, flow);
    h.advance(5000);
    h.calls[1].resolve({ taskId, status, ...extra });
    await tick();
    assert.equal(flow.getSnapshot().phase, status.toLowerCase());
    if (status === "SUCCEEDED") assert.equal(flow.getSnapshot().result.modelUrl, url);
    else assert.equal(flow.getSnapshot().failureReason, extra.failureReason);
    h.advance(20000);
    assert.equal(h.timers(), 0);
    assert.equal(h.calls.length, 2);
  });
}

test("409 with an existing ID observes that ID and never repeats POST", async () => {
  const h = harness();
  const flow = h.flow();
  await accept(h, flow, true);
  assert.equal(flow.getSnapshot().taskId, taskId);
  h.advance(5000);
  assert.deepEqual(h.calls.map(({ method }) => method), ["generateTextTo3D", "getMeshyTaskStatus"]);
  assert.equal(h.calls[1].input, taskId);
});

test("409 with null is uncertain and does not allow retry or polling", async () => {
  const h = harness();
  const flow = h.flow();
  flow.submit(textAction);
  h.calls[0].reject(h.conflict(null));
  await tick();
  h.advance(20000);
  assert.equal(flow.getSnapshot().phase, "uncertain");
  assert.equal(flow.submit(textAction), false);
  assert.equal(flow.recheck(), false);
  assert.equal(h.calls.length, 1);
});

test("the first recovered 404 offers one manual GET retry for the same ID", async () => {
  const h = harness();
  const flow = h.flow();
  await accept(h, flow, true);
  h.advance(5000);
  h.calls[1].reject(h.error(404));
  await tick();
  assert.equal(flow.getSnapshot().reason, "registration-pending");
  h.advance(20000);
  assert.equal(h.calls.length, 2);
  assert.equal(flow.recheck(), true);
  assert.equal(flow.recheck(), false);
  h.advance(4999);
  assert.equal(h.calls.length, 2);
  h.advance(1);
  assert.equal(h.calls[2].input, taskId);
  h.calls[2].resolve({ taskId, status: "SUCCEEDED", modelUrl: url });
  await tick();
  assert.equal(flow.getSnapshot().phase, "succeeded");
  assert.deepEqual(h.calls.map(({ method }) => method), ["generateTextTo3D", "getMeshyTaskStatus", "getMeshyTaskStatus"]);
});

test("a regular or repeated 404 is not treated as a queue registration race", async () => {
  for (const recovered of [false, true]) {
    const h = harness();
    const flow = h.flow();
    await accept(h, flow, recovered);
    h.advance(5000);
    h.calls[1].reject(h.error(404));
    await tick();
    if (recovered) {
      assert.equal(flow.recheck(), true);
      h.advance(5000);
      h.calls[2].reject(h.error(404));
      await tick();
    }
    assert.equal(flow.getSnapshot().reason, "not-found");
    assert.equal(flow.submit(textAction), false);
    const count = h.calls.length;
    h.advance(15000);
    assert.equal(h.calls.length, count);
    assert.equal(flow.recheck(), true);
    h.advance(5000);
    assert.equal(h.calls.at(-1).method, "getMeshyTaskStatus");
    assert.equal(h.calls.at(-1).input, taskId);
  }
});

test("GET network errors permit explicit same-ID recheck but do not restart POST", async () => {
  const h = harness();
  const flow = h.flow();
  await accept(h, flow);
  h.advance(5000);
  h.calls[1].reject(h.error(0, "network"));
  await tick();
  assert.equal(flow.getSnapshot().reason, "lookup-failed");
  h.advance(60000);
  assert.equal(h.calls.length, 2);
  assert.equal(flow.recheck(), true);
  h.advance(5000);
  assert.equal(h.calls[2].method, "getMeshyTaskStatus");
  assert.equal(h.calls[2].input, taskId);
});

test("post-transport failures keep the saved request uncertain", async () => {
  for (const [status, kind, phase] of [[0, "network", "uncertain"], [202, "response", "uncertain"],
    [408, "http", "uncertain"], [409, "http", "uncertain"], [500, "http", "uncertain"], [401, "http", "uncertain"]]) {
    const h = harness();
    const flow = h.flow();
    flow.submit(textAction);
    h.calls[0].reject(h.error(status, kind));
    await tick();
    assert.equal(flow.getSnapshot().phase, phase);
    assert.equal(JSON.parse(h.storage.getItem(storageKey)).status, "uncertain");
    assert.equal(flow.submit(textAction), false);
    h.advance(20000);
    assert.equal(h.calls.length, 1);
  }
});

test("the synchronous submit handler blocks double-clicks before a render", () => {
  const h = harness();
  chooseText(h);
  const form = element(h.renderWorkspace(), "form");
  form.onSubmit(formEvent());
  form.onSubmit(formEvent());
  assert.equal(h.calls.length, 1);
  assert.equal(element(h.renderWorkspace(), "textarea").disabled, true);
});

test("Enter repeat is ignored and shifts or IME composition do not submit", () => {
  const h = harness();
  chooseText(h);
  const tree = h.renderWorkspace();
  const submit = element(tree, "form").onSubmit;
  const keydown = element(tree, "textarea").onKeyDown;
  const event = {
    key: "Enter", shiftKey: false, repeat: false, nativeEvent: { isComposing: false },
    currentTarget: { form: { requestSubmit: () => submit(formEvent()) } }, preventDefault() {},
  };
  keydown({ ...event, shiftKey: true });
  keydown({ ...event, nativeEvent: { isComposing: true } });
  keydown({ ...event, repeat: true });
  assert.equal(h.calls.length, 0);
  keydown(event);
  keydown({ ...event, repeat: true });
  assert.equal(h.calls.length, 1);
});

test("an image sent with a generation request goes to image-to-3D", () => {
  const h = harness();
  h.renderWorkspace();
  element(h.renderWorkspace(), "input").onChange({ target: { files: [image], value: "" } });
  element(h.renderWorkspace(), "textarea").onChange({ currentTarget: { value: "이걸로 만들어줘" } });
  element(h.renderWorkspace(), "form").onSubmit(formEvent());
  assert.deepEqual(h.calls.map((call) => call.method), ["generateImageTo3D"]);
  assert.equal(h.calls[0].input.image, image);
});

test("stopping clears the timer and aborts an in-flight GET, ignoring its late reply", async () => {
  const h = harness();
  const flow = h.flow();
  await accept(h, flow);
  flow.stop();
  assert.equal(h.timers(), 0);
  assert.equal(h.calls[0].signal.aborted, true);
  assert.equal(flow.recheck(), true);
  h.advance(5000);
  flow.stop();
  assert.equal(h.calls[1].signal.aborted, true);
  h.calls[1].resolve({ taskId, status: "SUCCEEDED", modelUrl: url });
  await tick();
  assert.equal(flow.getSnapshot().phase, "observing-stopped");
});

test("stopping while awaiting POST marks the acceptance as uncertain and ignores the stale task ID", async () => {
  const h = harness();
  const flow = h.flow();
  flow.submit(textAction);
  flow.stop();
  assert.equal(h.calls[0].signal.aborted, true);
  h.calls[0].resolve({ taskId });
  await tick();
  assert.equal(flow.getSnapshot().phase, "uncertain");
  assert.equal(h.timers(), 0);
});

test("new conversation keeps a saved task locked and ignores the cancelled GET's late response", async () => {
  const h = harness();
  const flow = h.flow();
  await accept(h, flow);
  h.advance(5000);
  flow.reset();
  assert.equal(h.calls[1].signal.aborted, true);
  assert.equal(flow.getSnapshot().taskId, taskId);
  assert.equal(flow.submit({ kind: "chat", message: "New conversation" }), false);
  h.calls[1].resolve({ taskId, status: "SUCCEEDED", modelUrl: url });
  await tick();
  assert.equal(flow.getSnapshot().phase, "observing-stopped");
  assert.equal(JSON.parse(h.storage.getItem(storageKey)).taskId, taskId);
  assert.equal(h.timers(), 0);
});

test("unmount cleanup aborts both pending requests and timers without handling late responses", async () => {
  for (const startGet of [false, true]) {
    const h = harness();
    chooseText(h);
    element(h.renderWorkspace(), "form").onSubmit(formEvent());
    h.calls[0].resolve({ taskId });
    await tick();
    if (startGet) h.advance(5000);
    h.unmount();
    assert.equal(h.timers(), 0);
    assert.equal(h.calls.at(-1).signal.aborted, true);
    if (startGet) {
      h.calls[1].resolve({ taskId, status: "PENDING" });
      await tick();
    }
    h.advance(15000);
    assert.equal(h.calls.length, startGet ? 2 : 1);
  }
});

test("UI announces successful generation and renders STL preview without enabling output", async () => {
  const h = harness();
  chooseText(h);
  element(h.renderWorkspace(), "form").onSubmit(formEvent());
  assert.match(role(h.renderWorkspace(), "status").children, /요청을 보내는 중/);
  h.calls[0].resolve({ taskId });
  await tick();
  assert.match(role(h.renderWorkspace(), "status").children, /생성하는 중/);
  h.advance(5000);
  h.calls[1].resolve({ taskId, status: "SUCCEEDED", modelUrl: url });
  await tick();
  const ui = h.renderWorkspace();
  assert.equal(role(ui, "status"), undefined, "the finished model itself is the success feedback");
  assert.equal(element(ui, "a").href, url);
  assert.equal(element(ui, "ArtworkModelPreview").stlUrl, url);
  assert.equal(button(ui, "출력하기"), undefined);
  assert.equal(button(ui, "미리보기 전용").disabled, true);
  assert.equal(button(ui, "미리보기 전용").onClick, undefined);
  assert.deepEqual(h.calls.map(({ method }) => method), ["generateTextTo3D", "getMeshyTaskStatus"]);
});

test("the empty preview says what a generated model can do, and a preview-only model keeps its own notice", async () => {
  const h = harness();
  const shown = (pattern) => !!find(h.renderWorkspace(), ({ props }) => typeof props.children === "string" && pattern.test(props.children));
  assert.equal(shown(/^모델을 만들면 출력하거나 Feed에 공개할 수 있어요\.$/), true);
  assert.equal(shown(/미리보기와 다운로드만 제공해요/), false);
  chooseText(h);
  element(h.renderWorkspace(), "form").onSubmit(formEvent());
  h.calls[0].resolve({ taskId });
  await tick();
  h.advance(5000);
  h.calls[1].resolve({ taskId, status: "SUCCEEDED", modelUrl: url });
  await tick();
  assert.equal(shown(/모델을 만들면 출력하거나/), false);
  assert.equal(shown(/미리보기와 다운로드만 제공해요/), true);
});

test("UI distinguishes terminal failure, uncertainty, and a recoverable stopped lookup", async () => {
  for (const outcome of ["failed", "uncertain", "stopped"]) {
    const h = harness();
    chooseText(h);
    element(h.renderWorkspace(), "form").onSubmit(formEvent());
    if (outcome === "failed") h.calls[0].resolve({ taskId });
    else h.calls[0].reject(h.conflict(outcome === "stopped" ? taskId : null));
    await tick();
    if (outcome !== "uncertain") {
      h.advance(5000);
      if (outcome === "stopped") h.calls[1].reject(h.error(404));
      else h.calls[1].resolve({ taskId, status: "FAILED" });
      await tick();
    }
    const ui = h.renderWorkspace();
    assert.match(role(ui, "alert").children, {
      failed: /생성에 실패/, uncertain: /접수됐는지 확인할 수 없습니다/, stopped: /같은 작업의 상태를 다시 조회/,
    }[outcome]);
    assert.equal(!!button(ui, "상태 다시 조회"), outcome === "stopped");
  }
});


test("a finished generation's failure text disappears once the next request is sent", async () => {
  const h = harness();
  const shown = (pattern) => !!find(h.renderWorkspace(), ({ props }) => typeof props.children === "string" && pattern.test(props.children));
  chooseText(h);
  element(h.renderWorkspace(), "form").onSubmit(formEvent());
  h.calls[0].resolve({ taskId });
  await tick();
  h.advance(5000);
  h.calls[1].resolve({ taskId, status: "FAILED" });
  await tick();
  // 입력창 아래 빨간 안내만 본다. 미리보기의 "모델 생성에 실패했어요"는 그 버전의 상태라 남는다.
  assert.equal(shown(/^3D 모델 생성에 실패했습니다\.$/), true);
  element(h.renderWorkspace(), "textarea").onChange({ currentTarget: { value: "다음 질문" } });
  element(h.renderWorkspace(), "form").onSubmit(formEvent());
  await tick();
  assert.equal(h.calls.length, 3);
  assert.equal(shown(/^3D 모델 생성에 실패했습니다\.$/), false);
});

test("remount restores a still-unconfirmed chat and blocks a duplicate POST in the same tab", () => {
  const h = harness();
  element(h.renderWorkspace(), "textarea").onChange({ currentTarget: { value: "Original chat" } });
  element(h.renderWorkspace(), "form").onSubmit(formEvent());
  assert.equal(h.calls.length, 1);
  h.unmount();
  assert.equal(h.calls[0].signal.aborted, true);

  let tree = h.renderWorkspace();
  assert.match(role(tree, "status").children, /이전 요청 상태를 확인/);
  assert.equal(element(tree, "textarea").disabled, true);
  tree = h.renderWorkspace();
  assert.match(role(tree, "alert").children, /접수됐는지 확인할 수 없습니다.*중복될 수 있어요/);
  element(h.renderWorkspace(), "textarea").onChange({ currentTarget: { value: "Another chat" } });
  element(h.renderWorkspace(), "form").onSubmit(formEvent());
  assert.equal(JSON.parse(h.storage.getItem(chatStorageKey)).kind, "chat");
  assert.equal(h.calls.length, 1);
});

test("a fresh page restores an unknown Meshy request and never replays POST", async () => {
  const first = harness();
  const flow = first.flow();
  flow.submit(textAction);
  flow.stop();

  const reloaded = harness({ storage: first.storage });
  const restored = reloaded.flow(true, scope, false);
  assert.equal(restored.getSnapshot().phase, "restoring");
  assert.equal(restored.submit(textAction), false);
  restored.restore();
  assert.equal(restored.getSnapshot().phase, "uncertain");
  restored.reset();
  assert.equal(restored.submit(textAction), false);
  assert.equal(restored.recheck(), false);

  first.calls[0].resolve({ taskId });
  await tick();
  assert.equal(JSON.parse(first.storage.getItem(storageKey)).status, "uncertain");
  assert.equal(first.calls.length + reloaded.calls.length, 1);
});

test("a fresh page resumes a saved Meshy ID with GET only and clears the lock on a terminal response", async () => {
  for (const terminal of [{ status: "SUCCEEDED", modelUrl: url }, { status: "FAILED", failureReason: "Synthetic error" }]) {
    const first = harness();
    const flow = first.flow();
    await accept(first, flow, true);
    flow.stop();
    const reloaded = harness({ storage: first.storage });
    const restored = reloaded.flow();
    assert.equal(restored.getSnapshot().taskId, taskId);
    assert.equal(restored.submit(textAction), false);
    assert.equal(restored.recheck(), true);
    reloaded.advance(5000);
    assert.deepEqual(reloaded.calls.map(({ method, input }) => [method, input]), [["getMeshyTaskStatus", taskId]]);
    reloaded.calls[0].resolve({ taskId, ...terminal });
    await tick();
    assert.equal(restored.getSnapshot().phase, terminal.status.toLowerCase());
    assert.equal(first.storage.getItem(storageKey), null);
    assert.equal(restored.submit(textAction), true);
  }
});

test("switching routes does not poll or create a replacement after a regular 404", async () => {
  const h = harness();
  const flow = h.flow();
  await accept(h, flow);
  h.advance(5000);
  h.calls[1].reject(h.error(404));
  await tick();
  const reopened = harness({ storage: h.storage });
  const restored = reopened.flow();
  assert.equal(restored.getSnapshot().reason, "not-found");
  reopened.advance(15000);
  assert.equal(reopened.calls.length, 0);
  assert.equal(restored.submit(textAction), false);
  assert.equal(restored.recheck(), true);
  reopened.advance(5000);
  assert.deepEqual(reopened.calls.map(({ method, input }) => [method, input]), [["getMeshyTaskStatus", taskId]]);
});

test("scope changes reset the composer and isolate saved requests; a missing scope fails closed", () => {
  const h = harness();
  chooseText(h);
  element(h.renderWorkspace(), "form").onSubmit(formEvent());
  const alternateScope = "different-opaque-scope";
  let tree = h.renderWorkspace(h.transport, alternateScope);
  assert.equal(element(tree, "textarea").disabled, true);
  tree = h.renderWorkspace(h.transport, alternateScope);
  assert.equal(element(tree, "textarea").disabled, false);
  assert.equal(element(tree, "textarea").value, "");
  h.renderWorkspace();
  assert.match(role(h.renderWorkspace(), "alert").children, /접수됐는지 확인할 수 없습니다/);
  assert.equal(h.calls[0].signal.aborted, true);
  const noScope = h.flow(true, "");
  assert.equal(noScope.getSnapshot().phase, "storage-unavailable");
  assert.equal(noScope.submit(textAction), false);
  assert.equal(h.calls.length, 1);
});

test("a second stale flow checks the storage claim again before it can send", () => {
  const h = harness();
  const first = h.flow();
  const second = h.flow();
  assert.equal(first.submit(textAction), true);
  assert.equal(second.submit(textAction), false);
  assert.equal(second.getSnapshot().phase, "uncertain");
  assert.equal(h.calls.length, 1);
});

test("storage read, write and schema failures block dispatch instead of discarding the lock", () => {
  const invalid = [
    "{broken", '{"version":2}', JSON.stringify({
      version: 1, status: "accepted", kind: "chat", id: "fixture-claim", startedAt: 1, taskId,
    }),
  ];
  for (const raw of invalid) {
    const h = harness();
    h.storage.setItem(storageKey, raw);
    const flow = h.flow();
    assert.equal(flow.getSnapshot().phase, "storage-unavailable");
    assert.equal(flow.submit(textAction), false);
    assert.equal(h.storage.getItem(storageKey), raw);
    assert.equal(h.calls.length, 0);
  }

  for (const method of ["getItem", "setItem"]) {
    const storage = { ...memoryStorage(), [method]: () => { throw new Error("Synthetic storage denial"); } };
    const h = harness({ storage });
    const flow = h.flow();
    assert.equal(flow.submit(textAction), false);
    assert.equal(flow.getSnapshot().phase, "storage-unavailable");
    assert.equal(h.calls.length, 0);
  }
});

test("the request is recorded before transport with metadata only; a chat success releases it", async () => {
  const storage = memoryStorage();
  const h = harness({ storage });
  const send = h.transport.sendChatMessage;
  h.transport.sendChatMessage = (...params) => {
    const raw = storage.getItem(storageKey);
    assert.ok(raw);
    const record = JSON.parse(raw);
    assert.deepEqual(Object.keys(record).sort(), ["id", "kind", "startedAt", "status", "version"]);
    assert.equal(record.version, 1);
    assert.equal(record.kind, "chat");
    assert.equal(record.status, "uncertain");
    assert.doesNotMatch(raw, /sensitive|fixture.png|token|Authorization|modelUrl/);
    return send(...params);
  };
  const flow = h.flow();
  assert.equal(flow.submit({ kind: "chat", message: "sensitive fixture text", image }), true);
  assert.equal(h.calls[0].input.image, image);
  h.calls[0].resolve({ chatId: "id", jobId: null, reply: "answer" });
  await tick();
  assert.equal(flow.getSnapshot().phase, "succeeded");
  assert.equal(storage.getItem(storageKey), null);
});

test("a definite pre-transport validation error releases the local claim", async () => {
  const h = harness();
  h.transport.sendChatMessage = async () => { throw h.chatInputError(); };
  const flow = h.flow();
  assert.equal(flow.submit({ kind: "chat", message: "" }), true);
  await tick();
  assert.equal(flow.getSnapshot().phase, "rejected");
  assert.equal(h.storage.getItem(storageKey), null);
  assert.equal(h.calls.length, 0);
  assert.equal(flow.submit(textAction), true);
});

test("a storage write failure after acceptance keeps an unconfirmed record and never starts GET", async () => {
  const storage = memoryStorage();
  const h = harness({ storage });
  const flow = h.flow();
  flow.submit(textAction);
  storage.setItem = () => { throw new Error("Quota exceeded"); };
  h.calls[0].resolve({ taskId });
  await tick();
  assert.equal(flow.getSnapshot().phase, "storage-unavailable");
  assert.equal(JSON.parse(storage.getItem(storageKey)).status, "uncertain");
  h.advance(10000);
  assert.equal(h.calls.length, 1);
  assert.equal(flow.submit(textAction), false);
});

test("after abort, same-ID GET waits for real settlement and then five seconds", async () => {
  for (const rejected of [false, true]) {
    const h = harness();
    const flow = h.flow();
    await accept(h, flow);
    h.advance(5000);
    flow.stop();
    assert.equal(h.calls[1].signal.aborted, true);
    assert.equal(flow.recheck(), true);
    assert.equal(flow.recheck(), false);
    assert.equal(flow.getSnapshot().phase, "waiting-to-resume");
    h.advance(60000);
    assert.equal(h.timers(), 0);
    assert.equal(h.calls.length, 2);

    if (rejected) h.calls[1].reject(h.error(404));
    else h.calls[1].resolve({ taskId, status: "SUCCEEDED", modelUrl: url });
    await tick();
    assert.equal(flow.getSnapshot().phase, "pending");
    h.advance(4999);
    assert.equal(h.calls.length, 2);
    h.advance(1);
    assert.deepEqual(h.calls.map(({ method }) => method), ["generateTextTo3D", "getMeshyTaskStatus", "getMeshyTaskStatus"]);
    assert.equal(h.calls[2].input, taskId);
    assert.equal(h.calls[2].signal.aborted, false);
  }
});

test("expired stopped lookups release coordination entries without evicting a live request", async () => {
  const h = harness();
  const first = h.flow();
  await accept(h, first);
  h.advance(5000);
  const pending = h.calls.at(-1);
  assert.equal(pending.method, "getMeshyTaskStatus");
  first.stop();
  assert.equal(pending.signal.aborted, true);

  // Simulate navigation and account changes while the cancelled transport is still settling.
  // Each stopped or failed task keeps its saved recovery record; only expired GET coordination
  // records should disappear when the next task is observed.
  for (let index = 0; index < 20; index++) {
    const account = "fixture-account-" + index;
    h.auth.account = account;
    const flow = h.flow(true, account);
    assert.equal(flow.submit(textAction), true);
    h.calls.at(-1).resolve({ taskId });
    await tick();
    h.advance(5000);
    const lookup = h.calls.at(-1);
    assert.equal(lookup.method, "getMeshyTaskStatus");
    if (index % 2 === 0) {
      flow.stop();
      assert.equal(lookup.signal.aborted, true);
      lookup.resolve({ taskId, status: "SUCCEEDED", modelUrl: url });
    } else {
      lookup.reject(h.error(503));
    }
    await tick();
    flow.stop();
    assert.equal(h.timers(), 0, "Stopped tasks must not need extra cleanup timers");
    assert.ok(h.storage.getItem("piston:create-api:pending:v1:" + account), "Task recovery metadata must survive");
  }

  console.log("Stopped lookup fixture: retained entries=" + h.lookupCount());
  assert.equal(h.lookupCount(), 2, "Keep the unresolved original request and the latest settled cooldown only");

  h.auth.account = scope;
  const resumed = h.flow();
  assert.equal(resumed.recheck(), true);
  assert.equal(resumed.getSnapshot().phase, "waiting-to-resume");
  const beforeSettlement = h.calls.length;
  h.advance(60000);
  assert.equal(h.calls.length, beforeSettlement, "Expired cooldowns cannot evict an unsettled GET");
  pending.reject(h.error(503));
  await tick();
  assert.equal(h.lookupCount(), 1, "Settlement must also release unrelated cooldowns that expired during a slow request");
  assert.equal(resumed.getSnapshot().phase, "pending");
  h.advance(4999);
  assert.equal(h.calls.length, beforeSettlement, "Retain the full five-second cooldown after actual settlement");
  h.advance(1);
  assert.equal(h.calls.length, beforeSettlement + 1);
  assert.equal(h.calls.at(-1).input, taskId);
  h.calls.at(-1).resolve({ taskId, status: "SUCCEEDED", modelUrl: url });
  await tick();
  assert.equal(resumed.getSnapshot().phase, "succeeded");
  assert.equal(h.lookupCount(), 0, "The authoritative terminal response releases the last entry");
  assert.equal(h.timers(), 0);
});

test("waiting to resume is shown after remount and a second unmount removes the waiter", async () => {
  const h = harness();
  chooseText(h);
  element(h.renderWorkspace(), "form").onSubmit(formEvent());
  h.calls[0].resolve({ taskId });
  await tick();
  h.advance(5000);
  h.unmount();
  assert.equal(h.calls[1].signal.aborted, true);

  h.renderWorkspace();
  button(h.renderWorkspace(), "상태 다시 조회").onClick();
  assert.match(role(h.renderWorkspace(), "status").children, /이전 상태 조회가 끝나기를 기다리고/);
  assert.equal(h.timers(), 0);
  h.unmount();
  h.calls[1].resolve({ taskId, status: "PENDING" });
  await tick();
  assert.equal(h.timers(), 0);
  assert.equal(h.calls.length, 2);
});


async function expireLookup(h, flow, { fromConflict = false } = {}) {
  await accept(h, flow, fromConflict);
  h.advance(5000);
  h.auth.account = null;
  h.calls.at(-1).reject(h.error(401));
  await tick();
}

test("GET 401 preserves the task through unmount and only explicit same-account reauthentication resumes GET", async () => {
  const h = harness();
  chooseText(h);
  element(h.renderWorkspace(), "form").onSubmit(formEvent());
  const original = JSON.parse(h.storage.getItem(meshyStorageKey));
  h.calls[0].resolve({ taskId });
  await tick();
  h.advance(5000);
  h.auth.account = null;
  h.calls[1].reject(h.error(401));
  await tick();

  assert.deepEqual(JSON.parse(h.storage.getItem(meshyStorageKey)), {
    ...original, status: "reauth-required", taskId,
  });
  assert.match(role(h.renderWorkspace(), "alert").children, /인증이 만료/);
  element(h.renderWorkspace(), "textarea").onChange({ currentTarget: { value: textAction.prompt } });
  element(h.renderWorkspace(), "form").onSubmit(formEvent());
  assert.equal(element(h.renderWorkspace(), "textarea").value, textAction.prompt, "a locked generation is refused and keeps the draft");
  const deniedUi = h.renderWorkspace();
  assert.equal(button(deniedUi, "재인증 후 상태 다시 조회").onClick(), false);
  element(deniedUi, "form").onSubmit(formEvent());

  h.unmount();
  h.renderWorkspace();
  const restoredUi = h.renderWorkspace();
  assert.match(role(restoredUi, "alert").children, /같은 계정으로 다시 로그인/);
  assert.equal(element(restoredUi, "textarea").disabled, false, "chat stays usable while a model lookup is locked");
  assert.equal(button(restoredUi, "재인증 후 상태 다시 조회").onClick(), false);
  assert.equal(h.calls.length, 2);
  assert.equal(h.timers(), 0);

  h.auth.account = scope;
  assert.equal(button(restoredUi, "재인증 후 상태 다시 조회").onClick(), false);
  h.auth.reauthenticatedAccount = scope;
  h.advance(30000);
  assert.equal(h.calls.length, 2);
  const recheck = button(h.renderWorkspace(), "재인증 후 상태 다시 조회").onClick;
  assert.equal(recheck(), true);
  assert.equal(recheck(), false);
  h.advance(4999);
  assert.equal(h.calls.length, 2);
  h.advance(1);
  assert.deepEqual(h.calls.map(({ method }) => method), [
    "generateTextTo3D", "getMeshyTaskStatus", "getMeshyTaskStatus",
  ]);
  assert.equal(h.calls[2].input, taskId);
  h.calls[2].resolve({ taskId, status: "SUCCEEDED", modelUrl: url });
  await tick();
  assert.equal(h.storage.getItem(meshyStorageKey), null);
  assert.equal(role(h.renderWorkspace(), "status"), undefined);
  assert.equal(h.calls.length, 3);
});

test("a fresh realm rejects absent, unrelated or unverified account evidence for an existing 401 record", async () => {
  const first = harness();
  await expireLookup(first, first.flow());
  const saved = first.storage.getItem(storageKey);
  for (const auth of [
    { account: null, reauthenticatedAccount: null },
    { account: null, reauthenticatedAccount: scope },
    { account: "other-account", reauthenticatedAccount: "other-account" },
    { account: scope, reauthenticatedAccount: "other-account" },
    { account: scope, reauthenticatedAccount: null },
  ]) {
    const reopened = harness({ storage: first.storage, auth });
    const flow = reopened.flow();
    assert.equal(flow.getSnapshot().reason, "reauth-required");
    assert.equal(flow.recheck(), false);
    assert.equal(flow.submit(textAction), false);
    reopened.advance(20000);
    assert.equal(reopened.calls.length, 0);
    assert.equal(first.storage.getItem(storageKey), saved);
  }
  const other = harness({
    storage: first.storage, auth: { account: "other-account", reauthenticatedAccount: "other-account" },
  });
  assert.equal(other.flow(true, "other-account").recheck(), false);
  assert.equal(other.flow(true, "").submit(textAction), false);
  assert.equal(other.calls.length, 0);
  assert.equal(first.storage.getItem(storageKey), saved);

  const same = harness({
    storage: first.storage, auth: { account: scope, reauthenticatedAccount: scope },
  });
  const recovered = same.flow();
  same.advance(20000);
  assert.equal(same.calls.length, 0);
  assert.equal(recovered.recheck(), true);
  same.advance(5000);
  assert.deepEqual(same.calls.map(({ method, input }) => [method, input]), [["getMeshyTaskStatus", taskId]]);
});

test("403 and ambiguous old v1 access-denied records remain blocked after same-account reauthentication", async () => {
  const first = harness();
  const flow = first.flow();
  await accept(first, flow);
  first.advance(5000);
  first.calls[1].reject(first.error(403));
  await tick();
  assert.equal(flow.getSnapshot().reason, "access-denied");
  const current = JSON.parse(first.storage.getItem(storageKey));
  assert.equal(current.taskId, taskId);
  assert.equal(current.status, "forbidden");

  for (const record of [current, { ...current, status: "access-denied" }]) {
    const storage = memoryStorage();
    storage.setItem(storageKey, JSON.stringify(record));
    const reopened = harness({ storage, auth: { account: scope, reauthenticatedAccount: scope } });
    reopened.renderWorkspace();
    const ui = reopened.renderWorkspace();
    assert.match(role(ui, "alert").children, /조회 권한을 확인할 수 없습니다/);
    assert.equal(button(ui, "재인증 후 상태 다시 조회"), undefined);
    const recovery = reopened.flow();
    assert.equal(recovery.recheck(), false);
    assert.equal(recovery.submit(textAction), false);
    reopened.advance(30000);
    assert.equal(reopened.calls.length, 0);
    assert.deepEqual(JSON.parse(storage.getItem(storageKey)), record);
  }
});

test("auth lost after a recovery click prevents dispatch when the timer fires", async () => {
  const h = harness();
  const flow = h.flow();
  await expireLookup(h, flow);
  h.auth.account = scope;
  h.auth.reauthenticatedAccount = scope;
  assert.equal(flow.recheck(), true);
  h.advance(4999);
  h.auth.account = null;
  h.advance(1);
  assert.equal(h.calls.length, 2);
  assert.equal(flow.getSnapshot().reason, "reauth-required");
  assert.equal(JSON.parse(h.storage.getItem(storageKey)).taskId, taskId);
  assert.equal(flow.submit(textAction), false);
});

test("401 does not consume a conflict task's first retryable 404 after reauthentication", async () => {
  const h = harness();
  const flow = h.flow();
  await expireLookup(h, flow, { fromConflict: true });
  assert.equal(JSON.parse(h.storage.getItem(storageKey)).status, "reauth-required-conflict");
  h.auth.account = scope;
  h.auth.reauthenticatedAccount = scope;
  assert.equal(flow.recheck(), true);
  h.advance(5000);
  h.calls[2].reject(h.error(404));
  await tick();
  assert.equal(flow.getSnapshot().reason, "registration-pending");
  assert.equal(flow.recheck(), true);
  h.advance(5000);
  h.calls[3].reject(h.error(404));
  await tick();
  assert.equal(flow.getSnapshot().reason, "not-found");
  assert.equal(flow.submit(textAction), false);
  h.advance(15000);
  assert.deepEqual(h.calls.map(({ method }) => method), [
    "generateTextTo3D", "getMeshyTaskStatus", "getMeshyTaskStatus", "getMeshyTaskStatus",
  ]);
});

test("reauthenticated resumption still waits for an aborted GET to settle and then five seconds", async () => {
  const h = harness();
  const flow = h.flow();
  await expireLookup(h, flow);
  h.auth.account = scope;
  h.auth.reauthenticatedAccount = scope;
  assert.equal(flow.recheck(), true);
  h.advance(5000);
  flow.stop();
  assert.equal(h.calls[2].signal.aborted, true);
  assert.equal(flow.getSnapshot().reason, "reauth-required");
  assert.equal(flow.recheck(), true);
  assert.equal(flow.recheck(), false);
  assert.equal(flow.getSnapshot().phase, "waiting-to-resume");
  h.advance(60000);
  assert.equal(h.calls.length, 3);
  h.calls[2].reject(h.error(403));
  await tick();
  assert.equal(JSON.parse(h.storage.getItem(storageKey)).status, "reauth-required");
  h.advance(4999);
  assert.equal(h.calls.length, 3);
  h.advance(1);
  assert.equal(h.calls[3].method, "getMeshyTaskStatus");
  assert.equal(h.calls[3].input, taskId);
  assert.equal(h.calls[3].signal.aborted, false);
  h.calls[3].resolve({ taskId, status: "FAILED", failureReason: "Verified terminal failure" });
  await tick();
  assert.equal(flow.getSnapshot().phase, "failed");
  assert.equal(h.storage.getItem(storageKey), null);
  assert.equal(h.calls.filter(({ method }) => method === "generateTextTo3D").length, 1);
});

async function workspaceWithExpiredLookup() {
  const first = harness();
  await expireLookup(first, first.flow());
  return harness({ storage: first.storage, auth: { account: null, reauthenticatedAccount: null } });
}

const labelForRecheck = "재인증 후 상태 다시 조회";

test("a committed verifier revocation blocks the scheduled GET without resetting the same-scope flow", async () => {
  const h = await workspaceWithExpiredLookup();
  const allowed = () => scope;
  h.renderWorkspace(h.transport, scope, allowed);
  const allowedTree = h.renderWorkspace(h.transport, scope, allowed);
  const saved = h.storage.getItem(storageKey);
  assert.equal(button(allowedTree, labelForRecheck).onClick(), true);
  assert.equal(h.timers(), 1);

  const checks = [];
  const revoked = (purpose) => { checks.push(purpose); return null; };
  const revokedTree = h.renderWorkspace(h.transport, scope, revoked);
  assert.equal(element(revokedTree, "textarea").disabled, true);
  assert.equal(h.timers(), 1);
  h.advance(4999);
  assert.equal(h.calls.length, 0);
  h.advance(1);
  assert.deepEqual(h.calls, []);
  assert.deepEqual(checks, ["request"]);
  assert.equal(h.storage.getItem(storageKey), saved);
  assert.match(role(h.renderWorkspace(h.transport, scope, revoked), "alert").children, /인증이 만료/);
});

test("replacing an invalid verifier restores only an explicitly requested same-ID GET", async () => {
  const h = await workspaceWithExpiredLookup();
  const unavailable = () => null;
  h.renderWorkspace(h.transport, scope, unavailable);
  const locked = h.renderWorkspace(h.transport, scope, unavailable);
  assert.equal(button(locked, labelForRecheck).onClick(), false);

  const reauthenticated = () => scope;
  const ready = h.renderWorkspace(h.transport, scope, reauthenticated);
  h.advance(10000);
  assert.equal(h.calls.length, 0);
  assert.equal(JSON.parse(h.storage.getItem(storageKey)).taskId, taskId);
  const recheck = button(ready, labelForRecheck).onClick;
  assert.equal(recheck(), true);
  assert.equal(recheck(), false);
  h.advance(4999);
  assert.equal(h.calls.length, 0);
  h.advance(1);
  assert.deepEqual(h.calls.map(({ method, input }) => [method, input]), [["getMeshyTaskStatus", taskId]]);
  h.calls[0].resolve({ taskId, status: "SUCCEEDED", modelUrl: url });
  await tick();
  assert.equal(h.storage.getItem(storageKey), null);
});

test("a replacement verifier for a different account cannot use the saved task or submit", async () => {
  const h = await workspaceWithExpiredLookup();
  const original = () => scope;
  h.renderWorkspace(h.transport, scope, original);
  h.renderWorkspace(h.transport, scope, original);
  const saved = h.storage.getItem(storageKey);

  const differentAccount = () => "other-account";
  const tree = h.renderWorkspace(h.transport, scope, differentAccount);
  assert.equal(button(tree, labelForRecheck).onClick(), false);
  element(tree, "textarea").onChange({ currentTarget: { value: textAction.prompt } });
  element(h.renderWorkspace(h.transport, scope, differentAccount), "form").onSubmit(formEvent());
  h.advance(10000);
  assert.equal(h.calls.length, 0);
  assert.equal(h.timers(), 0);
  assert.equal(h.storage.getItem(storageKey), saved);
});

test("a scheduled GET consults the last verifier after several committed same-scope changes", async () => {
  const h = await workspaceWithExpiredLookup();
  const checked = [];
  const verifier = (name, value) => (purpose) => {
    checked.push([name, purpose]);
    return value;
  };
  const initial = verifier("initial", scope);
  h.renderWorkspace(h.transport, scope, initial);
  assert.equal(button(h.renderWorkspace(h.transport, scope, initial), labelForRecheck).onClick(), true);
  checked.length = 0;

  const latest = verifier("latest", null);
  h.renderWorkspace(h.transport, scope, verifier("second", null));
  h.renderWorkspace(h.transport, scope, verifier("third", scope));
  h.renderWorkspace(h.transport, scope, latest);
  assert.equal(h.timers(), 1);
  h.advance(5000);
  assert.deepEqual(h.calls, []);
  assert.deepEqual(checked, [["latest", "request"]]);
  assert.equal(JSON.parse(h.storage.getItem(storageKey)).taskId, taskId);
});

test("a render that never commits cannot publish a permissive verifier to the existing flow", async () => {
  const h = await workspaceWithExpiredLookup();
  const revoked = () => null;
  h.renderWorkspace(h.transport, scope, revoked);
  const mounted = h.renderWorkspace(h.transport, scope, revoked);
  const allowed = () => scope;
  h.renderWorkspace(h.transport, scope, allowed, false);

  assert.equal(button(mounted, labelForRecheck).onClick(), false);
  h.advance(5000);
  assert.equal(h.calls.length, 0);
  assert.equal(JSON.parse(h.storage.getItem(storageKey)).taskId, taskId);
  assert.equal(button(h.renderWorkspace(h.transport, scope, allowed), labelForRecheck).onClick(), true);
  h.advance(5000);
  assert.deepEqual(h.calls.map(({ method, input }) => [method, input]), [["getMeshyTaskStatus", taskId]]);
});

test("a paid request rejected by auth before fetch releases only its saved request", async () => {
  const { h, localStorage, render, requests } = apiHarness(() =>
    Response.json({ hasNext: false, nextCursor: null, chats: [] }));
  render();
  await tick();
  const unrelated = JSON.stringify({ version: 1, id: "kept-fixture", kind: "text", startedAt: 0,
    status: "accepted", taskId: "kept-task" });
  h.storage.setItem(meshyStorageKey, unrelated);
  const write = h.storage.setItem.bind(h.storage);
  h.storage.setItem = (...args) => {
    write(...args);
    localStorage.removeItem(sessionKey);
  };
  element(render(), "textarea").onChange({ currentTarget: { value: "Not sent" } });
  element(render(), "form").onSubmit(formEvent());
  await tick();
  assert(requests.every(({ options }) => options.method === "GET"));
  assert.equal(h.storage.getItem(storageKey), null);
  assert.equal(h.storage.getItem(chatStorageKey), null);
  assert.equal(h.storage.getItem(meshyStorageKey), unrelated);
  h.unmount();
  h.storage.setItem = write;
  localStorage.setItem(sessionKey, sessionRecord("session-b"));
  const next = h.bindApi("session-b", scope);
  h.renderBoundWorkspace(next, scope, "session-b");
  await tick();
  const tree = h.renderBoundWorkspace(next, scope, "session-b");
  assert.equal(element(tree, "textarea").disabled, false);
  assert.equal(find(tree, ({ props }) => String(props.children).includes("새 요청을 제한")), undefined);
});

test("confirmed chat rejections explain the error and allow an explicit new submission", async () => {
  const failures = [
    [400, ["message must be a string"], /입력/],
    [403, "Forbidden", /권한/],
    [429, "Too Many Requests", /요청/],
    [429, "AI 대화는 하루 100회까지 가능합니다. 내일 다시 시도해 주세요.", /^AI 대화는 하루 100회까지 가능합니다\. 내일 다시 시도해 주세요\.$/],
    [503, "AI 사용 크레딧이 부족해 처리할 수 없습니다. 관리자에게 알려 주세요.", /크레딧/],
    [503, "AI 서비스 키 설정에 문제가 있습니다. 관리자에게 알려 주세요.", /서비스 설정/],
    [503, "AI 요청이 몰려 있습니다. 잠시 후 다시 시도해 주세요.", /요청이 몰려/],
    [503, "AI 서비스에 일시적인 문제가 있습니다. 잠시 후 다시 시도해 주세요.", /일시적인/],
  ];
  for (const [status, message, expected] of failures) {
    let posts = 0;
    const { h, render, requests } = apiHarness((_, options) => {
      if (options.method === "GET") return Response.json({ hasNext: false, nextCursor: null, chats: [historyRow(2)] });
      if (++posts === 1) return Response.json({ statusCode: status, message }, { status });
      return Response.json({ chatId: "3", jobId: null, reply: "Successful retry" });
    });
    render();
    await tick();
    element(render(), "textarea").onChange({ currentTarget: { value: "Fixture question" } });
    const submit = element(render(), "form").onSubmit;
    submit(formEvent());
    submit(formEvent());
    await tick();
    assert.match(role(render(), "alert").children, expected);
    assert.doesNotMatch(role(render(), "alert").children, /접수됐는지 확인할 수 없습니다/);
    assert.equal(h.storage.getItem(chatStorageKey), null);
    assert.equal(element(render(), "textarea").value, "Fixture question");
    assert.match(h.memoProps("ChatMessageList").messages.find(({ content }) => content === "Fixture question").deliveryNote, /실패/);
    assert(find(render(), ({ props }) => props.children === "History 2"));
    h.advance(30000);
    assert.equal(posts, 1, "A rejected POST is never automatically retried");
    element(render(), "form").onSubmit(formEvent());
    await tick();
    assert.equal(requests.filter(({ options }) => options.method === "POST").length, 2);
    assert(find(render(), ({ props }) => props.children === "Successful retry"));
    assert.equal(element(render(), "textarea").value, "");
    assert.equal(h.storage.getItem(chatStorageKey), null);
  }
});

test("ambiguous chat errors expose only safe guidance and retain the lock after input reset", async () => {
  const creditMessage = "AI 사용 크레딧이 부족해 처리할 수 없습니다. 관리자에게 알려 주세요.";
  const failures = [
    [500, { statusCode: 500, message: creditMessage }, /500/],
    [503, { statusCode: 503, message: "secret-fixture-token" }, /503/],
    [503, { statusCode: 500, message: creditMessage }, /503/],
    [503, { statusCode: 503, message: creditMessage + " secret-fixture-token" }, /503/],
    [503, creditMessage, /503/],
    [429, { message: "secret-fixture-token" }, /429/],
    [429, { statusCode: 429, message: "" }, /429/],
    [408, { statusCode: 408 }, /시간/],
    [504, { statusCode: 504 }, /시간/],
    [200, { message: "secret-fixture-token" }, /응답/],
    [0, null, /네트워크/],
  ];
  for (const [status, body, expected] of failures) {
    const { h, render, requests } = apiHarness((_, options) => {
      if (options.method === "GET") return Response.json({ hasNext: false, nextCursor: null, chats: [historyRow(2)] });
      if (status === 0) throw new TypeError("secret-fixture-token");
      return Response.json(body, { status });
    }, undefined, () => Response.json([{ taskId: "kept-model", modelUrl: url }]));
    render();
    await tick();
    element(render(), "textarea").onChange({ currentTarget: { value: "Fixture question" } });
    element(render(), "form").onSubmit(formEvent());
    await tick();
    assert.match(role(render(), "alert").children, expected);
    assert.match(role(render(), "alert").children, /접수됐는지 확인할 수 없습니다/);
    assert.doesNotMatch(JSON.stringify(render()), /secret-fixture-token/);
    const lock = h.storage.getItem(chatStorageKey);
    assert.equal(JSON.parse(lock).status, "uncertain");
    assert.equal(element(render(), "textarea").value, "");
    assert(find(render(), ({ props }) => props.children === "History 2"));
    assert(JSON.stringify(render()).includes("kept-model"));
    element(render(), "textarea").onChange({ currentTarget: { value: "Try again" } });
    element(render(), "form").onSubmit(formEvent());
    h.advance(30000);
    assert.equal(requests.filter(({ options }) => options.method === "POST").length, 1);
    assert.equal(h.storage.getItem(chatStorageKey), lock);
  }
});

test("late confirmed chat errors cannot clear another session's request or write its UI", async () => {
  let finishOld;
  let finishNew;
  const { h, localStorage, render, requests } = apiHarness((_, options) => {
    if (options.method === "GET") return Response.json({ hasNext: false, nextCursor: null, chats: [] });
    return new Promise((resolve) => {
      if (options.headers.get("Authorization") === "Bearer fixture-token-session-a") finishOld = resolve;
      else finishNew = resolve;
    });
  });
  const submit = (workspace, draft) => {
    element(workspace(), "textarea").onChange({ currentTarget: { value: draft } });
    element(workspace(), "form").onSubmit(formEvent());
  };
  render();
  await tick();
  submit(render, "Old account question");
  await tick();
  localStorage.setItem(sessionKey, sessionRecord("session-b"));
  const other = h.bindApi("session-b", "another-account");
  const next = () => h.renderBoundWorkspace(other, "another-account", "session-b");
  next();
  await tick();
  submit(next, "New account question");
  await tick();
  const newKey = "piston:create-api:pending:v1:another-account:chat";
  const lock = h.storage.getItem(newKey);
  assert(lock);
  assert(requests.find(({ options }) => options.method === "POST").options.signal.aborted);
  finishOld(Response.json({ statusCode: 503, message: "AI 요청이 몰려 있습니다. 잠시 후 다시 시도해 주세요." }, { status: 503 }));
  await tick();
  assert.equal(h.storage.getItem(newKey), lock);
  assert.doesNotMatch(JSON.stringify(next()), /Old account question|AI 요청이 몰려/);
  finishNew(Response.json({ chatId: "3", jobId: null, reply: "New account reply" }));
  await tick();
  assert(find(next(), ({ props }) => props.children === "New account reply"));
  assert.equal(h.storage.getItem(newKey), null);
});

test("a failed fetch retains the paid chat lock across remount without resending automatically", async () => {
  const { h, render, requests } = apiHarness((_, options) => {
    if (options.method === "POST") throw new TypeError("Fixture connection lost after dispatch");
    return Response.json({ hasNext: false, nextCursor: null, chats: [] });
  });
  render();
  await tick();
  const tryChat = () => {
    element(render(), "textarea").onChange({ currentTarget: { value: "Fixture question" } });
    element(render(), "form").onSubmit(formEvent());
  };
  tryChat();
  await tick();
  const lock = h.storage.getItem(chatStorageKey);
  assert.equal(JSON.parse(lock).status, "uncertain");
  h.unmount();
  render();
  await tick();
  tryChat();
  h.advance(30000);
  assert.equal(requests.filter(({ options }) => options.method === "POST").length, 1);
  assert.equal(h.storage.getItem(chatStorageKey), lock);
});

// 채팅 POST는 답하지 않고, 저장 여부는 rows로만 드러난다.
function unansweredChatServer() {
  const server = { rows: [historyRow(1), historyRow(2)], posts: 0 };
  const { h, render } = apiHarness((_, options) => {
    if (options.method === "GET") return historyPage([...server.rows]);
    server.posts++;
    return new Promise(() => {});
  });
  Object.assign(server, {
    h, render,
    async settle() { render(); await tick(); render(); await tick(); render(); },
    async send(message) {
      element(render(), "textarea").onChange({ currentTarget: { value: message } });
      element(render(), "form").onSubmit(formEvent());
      await server.settle();
    },
    lock: () => h.storage.getItem(chatStorageKey),
    contents: () => { render(); return Array.from(h.memoProps("ChatMessageList").messages, ({ content }) => content); },
    warned: () => !!find(render(), ({ props }) => /전송을 한 번 더 눌러/.test(props.children)),
  });
  return server;
}

test("returning after leaving an unanswered chat unlocks once history shows the saved message", async () => {
  const server = unansweredChatServer();
  await server.settle();
  await server.send("답변 전에 떠난 질문");
  assert.equal(server.posts, 1);
  assert.doesNotMatch(server.lock(), /답변 전에/, "the message text is never stored");
  server.h.unmount();
  server.rows.push({ ...historyRow(3), message: "답변 전에 떠난 질문" });
  await server.settle();
  assert.equal(server.lock(), null);
  assert.equal(role(server.render(), "alert"), undefined);
  assert.deepEqual(server.contents(), ["History 1", "History 2", "답변 전에 떠난 질문"]);
  await server.send("다음 질문");
  assert.equal(server.posts, 2);
});

test("stopping an unanswered chat that was saved unlocks and keeps one bubble", async () => {
  const server = unansweredChatServer();
  await server.settle();
  await server.send("중단할 질문");
  server.rows.push({ ...historyRow(3), message: "중단할 질문" });
  button(server.render(), "대기 중단").onClick();
  await server.settle();
  assert.equal(server.lock(), null);
  assert.deepEqual(server.contents(), ["History 1", "History 2", "중단할 질문"]);
});

test("an unconfirmed chat is sent again only after the duplicate warning and a second submission", async () => {
  const server = unansweredChatServer();
  await server.settle();
  await server.send("사라진 질문");
  server.h.unmount();
  server.rows.push({ ...historyRow(3), jobId: "other-task" }, historyRow(4));
  await server.settle();
  const lock = server.lock();
  assert.equal(JSON.parse(lock).status, "uncertain", "a generation request does not confirm the chat");
  assert.match(role(server.render(), "alert").children, /중복될 수 있어요/);
  assert.equal(server.warned(), false);

  await server.send("다시 보낼 질문");
  element(server.render(), "form").onSubmit(formEvent());
  assert.equal(server.posts, 1, "an accidental double press is not a confirmation");
  assert.equal(server.warned(), true);
  assert.equal(server.lock(), lock);
  assert.equal(element(server.render(), "textarea").value, "다시 보낼 질문");
  server.h.advance(1000);
  element(server.render(), "form").onSubmit(formEvent());
  await server.settle();
  assert.equal(server.posts, 2);
  assert.equal(server.warned(), false);
  assert.notEqual(JSON.parse(server.lock()).id, JSON.parse(lock).id);
});

test("an older saved chat lock without a baseline can still be released by the user", async () => {
  const server = unansweredChatServer();
  server.h.storage.setItem(chatStorageKey,
    JSON.stringify({ version: 1, id: "old-lock", kind: "chat", startedAt: 0, status: "uncertain" }));
  await server.settle();
  assert(server.lock());
  await server.send("새 질문");
  server.h.advance(1000);
  element(server.render(), "form").onSubmit(formEvent());
  await tick();
  assert.equal(server.posts, 1);
});

test("releasing a chat never releases an uncertain 3D generation", () => {
  const h = harness();
  const flow = h.flow();
  flow.submit(textAction, "1");
  flow.stop();
  const lock = h.storage.getItem(storageKey);
  assert.equal(JSON.parse(lock).status, "uncertain");
  assert.equal(Object.hasOwn(JSON.parse(lock), "lastChatId"), false);
  assert.equal(flow.unconfirmedChat(), null);
  assert.equal(flow.releaseChat(), false);
  assert.equal(flow.submit(textAction), false);
  assert.equal(h.storage.getItem(storageKey), lock);
  assert.equal(h.calls.length, 1);
});

test("a regular Meshy 404 leaves a GET recovery action and permits a separate paid chat", async () => {
  const { h, render, requests } = apiHarness((target, options) => {
    if (target.pathname === "/chats/messages" && options.method === "GET") {
      return Response.json({ hasNext: false, nextCursor: null, chats: [] });
    }
    if (target.pathname === "/chats/messages") return Response.json({ chatId: "8", jobId: null, reply: "Chat works" });
    if (options.method === "POST") return Response.json({ taskId }, { status: 202 });
    return new Response(null, { status: 404 });
  });
  render();
  await tick();
  element(render(), "textarea").onChange({ currentTarget: { value: "Fixture 컵 만들어줘" } });
  element(render(), "form").onSubmit(formEvent());
  await tick();
  h.advance(5000);
  await tick();
  assert.match(role(render(), "alert").children, /찾을 수 없습니다/);
  assert.equal(requests.filter(({ options }) => options.method === "POST").length, 1);
  const recheck = button(render(), "상태 다시 조회");
  assert(recheck);
  recheck.onClick();
  h.advance(5000);
  await tick();
  assert.equal(requests.filter(({ options }) => options.method === "POST").length, 1);
  const saved = JSON.parse(h.storage.getItem(meshyStorageKey));
  assert.equal(saved.taskId, taskId);
  assert.equal(saved.status, "not-found");

  element(render(), "textarea").onChange({ currentTarget: { value: "Fixture question" } });
  element(render(), "form").onSubmit(formEvent());
  await tick();
  assert(find(render(), ({ props }) => props.children === "Chat works"));
  assert.equal(requests.filter(({ options }) => options.method === "POST").length, 2);
  assert.equal(h.storage.getItem(chatStorageKey), null);
  assert.equal(JSON.parse(h.storage.getItem(meshyStorageKey)).taskId, taskId);
});

test("chat history refresh keeps distinct equal text and ignores a late initial GET", async () => {
  const layout = fixtureChatLayout();
  let sendHistory, sendReply, sendRefreshed;
  let reads = 0;
  const { h, render, requests } = apiHarness((_, options) => new Promise((resolve) => {
    if (options.method === "POST") sendReply = resolve;
    else if (++reads === 1) sendHistory = resolve;
    else sendRefreshed = resolve;
  }), layout.prepareLayout);
  const text = "Repeated fixture text";
  const row = (chatId, role, message) => ({
    chatId, role, message, imageUrl: null, jobId: null, createdAt: "2026-01-01T10:00:00Z",
  });
  render();
  await tick();
  element(render(), "textarea").onChange({ currentTarget: { value: text } });
  element(render(), "form").onSubmit(formEvent());
  await tick();
  sendReply(Response.json({ chatId: "3", jobId: null, reply: "Fixture reply" }));
  await tick();
  assert(requests[0].options.signal.aborted);
  assert.equal(reads, 2);
  assert.deepEqual(h.fallbackReplyIds(), ["3"], "Retain the POST reply until a canonical history row arrives");
  sendRefreshed(Response.json({ hasNext: false, nextCursor: null,
    chats: [row("1", "USER", text), row("2", "USER", text), row("3", "ASSISTANT", "Fixture reply")] }));
  await tick();
  sendHistory(Response.json({ hasNext: false, nextCursor: null, chats: [row("99", "USER", "Stale row")] }));
  await tick();
  const encoded = JSON.stringify(render());
  assert.equal(layout.scroller.scrollTop, 0);
  assert.equal(encoded.split(text).length - 1, 2);
  assert.equal(encoded.split("Fixture reply").length - 1, 1);
  assert.equal(encoded.includes("Stale row"), false);
  assert.equal(requests.filter(({ options }) => options.method === "POST").length, 1);
  assert.deepEqual(h.fallbackReplyIds(), [], "Do not retain a duplicate POST reply after canonical GET confirmation");
});

test("a successful history page without the reply retains its fallback until a later page confirms it", async () => {
  let posts = 0;
  let reads = 0;
  const canonical = (chatId, message) => ({
    chatId, role: "ASSISTANT", message, imageUrl: null, jobId: null, createdAt: "2026-01-01T10:00:00Z",
  });
  const { h, render } = apiHarness((_, options) => {
    if (options.method === "POST") {
      posts++;
      return Response.json({ chatId: String(posts), jobId: null, reply: "Fallback " + posts });
    }
    reads++;
    return Response.json({
      hasNext: false, nextCursor: null,
      chats: reads < 3 ? [] : [canonical("1", "Canonical 1"), canonical("2", "Canonical 2")],
    });
  });
  render();
  await tick();
  element(render(), "textarea").onChange({ currentTarget: { value: "First message" } });
  element(render(), "form").onSubmit(formEvent());
  await tick();
  assert.equal(reads, 2);
  assert(find(render(), ({ props }) => props.children === "Fallback 1"));
  assert.deepEqual(h.fallbackReplyIds(), ["1"]);
  element(render(), "textarea").onChange({ currentTarget: { value: "Second message" } });
  element(render(), "form").onSubmit(formEvent());
  await tick();
  const tree = JSON.stringify(render());
  assert.equal(reads, 3);
  assert.equal(posts, 2);
  assert.equal(tree.split("Canonical 1").length - 1, 1);
  assert.equal(tree.split("Canonical 2").length - 1, 1);
  assert.equal(tree.includes("Fallback"), false);
  assert.deepEqual(h.fallbackReplyIds(), [], "All acknowledged fallback rows must be released together");
});

test("a failed chat refresh keeps the distinct existing and newly submitted equal user messages", async () => {
  const layout = fixtureChatLayout({ inner: false, errorHeight: () => 60 });
  let acceptChat;
  let reads = 0;
  const text = "Fixture user row";
  const { h, render, requests } = apiHarness((_, options) => {
    if (options.method === "POST") return new Promise((resolve) => { acceptChat = resolve; });
    if (++reads > 1) return new Response(null, { status: 503 });
    return Response.json({ hasNext: false, nextCursor: null, chats: [
      { chatId: "1", role: "ASSISTANT", message: "Earlier fixture", imageUrl: null, jobId: null, createdAt: "2026-01-01T09:00:00Z" },
      { chatId: "2", role: "USER", message: text, imageUrl: null, jobId: null, createdAt: "2026-01-01T10:00:00Z" },
    ] });
  }, layout.prepareLayout);
  render();
  element(render(), "textarea").onChange({ currentTarget: { value: text } });
  element(render(), "form").onSubmit(formEvent());
  await tick();
  assert(find(render(), ({ props }) => props.children === text));
  acceptChat(Response.json({ chatId: "3", jobId: null, reply: "Current fixture answer" }));
  await tick();
  const ui = render();
  assert(find(ui, ({ props }) => props.children === "Earlier fixture"));
  assert(find(ui, ({ props }) => props.children === "Current fixture answer"));
  assert.deepEqual(h.fallbackReplyIds(), ["3"], "A failed GET must leave the unconfirmed reply available");
  // No canonical assistant/user pairing was returned by GET. Equal content alone is insufficient.
  const users = h.memoProps("ChatMessageList").messages.filter((message) => message.role === "user" && message.content === text);
  assert.equal(users.length, 2);
  assert.equal(users[0].id, "2");
  assert.match(users[1].id, /^local:/);
  assert.equal(JSON.stringify(ui).split(text).length - 1, 2);
  assert(button(ui, "다시 시도"));
  assert.deepEqual(layout.scrollCalls, [], "A latest-page error must not use the older-page correction");
  assert.equal(requests.filter(({ options }) => options.method === "POST").length, 1);
});

test("a late preflight error cannot clear a newer lock in the same request channel", async () => {
  const h = harness();
  const flow = h.flow();
  assert.equal(flow.submit({ kind: "chat", message: "Old fixture" }), true);
  flow.stop();
  const newer = JSON.stringify({ version: 1, id: "new-claim", kind: "chat", startedAt: 0, status: "uncertain" });
  h.storage.setItem(storageKey, newer);
  h.calls[0].reject(h.preflightError());
  await tick();
  assert.equal(h.storage.getItem(storageKey), newer);
  assert.equal(h.calls.length, 1);
});

test("STL retry remounts the failed preview and clears the same signed URL without transport", async () => {
  const h = harness();
  const modelUrl = url + "?signature=fixture";
  chooseText(h);
  element(h.renderWorkspace(), "form").onSubmit(formEvent());
  h.calls[0].resolve({ taskId });
  await tick();
  h.advance(5000);
  h.calls[1].resolve({ taskId, status: "SUCCEEDED", modelUrl });
  await tick();
  const getBoundary = () => find(h.renderWorkspace(), ({ type }) => type?.name === "PreviewErrorBoundary");
  const initial = getBoundary();
  const boundary = new initial.type(initial.props);
  boundary.props = initial.props;
  boundary.state = initial.type.getDerivedStateFromError(new Error("Fixture STL failure"));
  const retry = button(boundary.render(), "미리보기 다시 시도");
  assert(retry);
  const retryButton = { isConnected: true };
  const staleRetry = retry.onClick({ currentTarget: retryButton });
  retryButton.isConnected = false;
  await staleRetry;
  assert.deepEqual(h.clearedModels, []);
  assert.equal(getBoundary().key, initial.key);

  await retry.onClick({ currentTarget: { isConnected: true } });
  assert.deepEqual(h.clearedModels, [modelUrl]);
  assert.notEqual(getBoundary().key, initial.key);
  assert.equal(element(h.renderWorkspace(), "ArtworkModelPreview").stlUrl, modelUrl);
  assert.deepEqual(h.calls.map(({ method }) => method), ["generateTextTo3D", "getMeshyTaskStatus"]);
});

function previewRetryFixture({ sessionId, verifyScope, localStorage } = {}) {
  const imports = [];
  const h = harness({
    localStorage,
    loadViewerModule(viewer) {
      return new Promise((resolve, reject) => {
        imports.push({ succeed: () => resolve(viewer), fail: () => reject(new Error("Fixture chunk failure")) });
      });
    },
  });
  const verifier = localStorage && sessionId ? h.bindApi(sessionId, scope).getVerifiedAccountScope : verifyScope;
  const render = () => h.renderWorkspace(h.transport, scope, verifier, true, sessionId);
  const startGeneration = () => {
    element(render(), "textarea").onChange({ currentTarget: { value: textAction.prompt } });
    const index = h.calls.length;
    element(render(), "form").onSubmit(formEvent());
    assert.equal(h.calls[index].method, "generateTextTo3D");
    return index;
  };
  const modelUrl = (id) => url + "?signature=" + id;
  const finishGeneration = async (index, id) => {
    h.calls[index].resolve({ taskId: id });
    await tick();
    h.advance(5000);
    h.calls[index + 1].resolve({ taskId: id, status: "SUCCEEDED", modelUrl: modelUrl(id) });
    await tick();
  };
  const boundary = () => find(render(), ({ type }) => type?.name === "PreviewErrorBoundary");
  function retryButton() {
    const entry = boundary();
    const failed = new entry.type(entry.props);
    failed.props = entry.props;
    failed.state = entry.type.getDerivedStateFromError(new Error("Fixture STL error"));
    return element(failed.render(), "button");
  }
  const retry = (control = retryButton()) => control.onClick({ currentTarget: { isConnected: true } });

  return { h, imports, render, startGeneration, finishGeneration, modelUrl, boundary, retryButton, retry };
}

test("STL retry locks synchronously and shows a busy control until one signed URL is cleared", async () => {
  const f = previewRetryFixture();
  await f.finishGeneration(f.startGeneration(), "first");
  const initialKey = f.boundary().key;
  const control = f.retryButton();
  const first = f.retry(control);
  const second = f.retry(control);
  await tick();
  // Settle every import even when reviewing an implementation that admits both.
  const imports = f.imports.length;
  const busy = f.retryButton().disabled;
  for (const pending of f.imports) pending.succeed();
  await Promise.all([first, second]);

  assert.equal(imports, 1, "a second click before React renders must not start another retry");
  assert.equal(busy, true);
  assert.deepEqual(f.h.clearedModels, [f.modelUrl("first")]);
  assert.equal(Number(f.boundary().key.split(":").at(-1)) - Number(initialKey.split(":").at(-1)), 1);
  assert.equal(f.retryButton().disabled, false);
});

test("STL retry ignores a previous selection and its completion does not unlock the newer retry", async () => {
  const f = previewRetryFixture();
  await f.finishGeneration(f.startGeneration(), "first");
  await f.finishGeneration(f.startGeneration(), "second");
  const older = f.retry();
  await tick();
  const selector = find(f.render(), ({ type, key }) => type === "button" && key === "first");
  assert(selector, "the earlier model must remain selectable");
  selector.props.onClick();
  const newer = f.retry();
  await tick();
  assert.equal(f.imports.length, 2);
  f.imports[0].succeed();
  await older;
  assert.deepEqual(f.h.clearedModels, []);
  assert.equal(f.retryButton().disabled, true);
  f.imports[1].succeed();
  await newer;
  assert.deepEqual(f.h.clearedModels, [f.modelUrl("first")]);
});

test("STL retry cannot clear the visible result after a new generation starts", async () => {
  const f = previewRetryFixture();
  await f.finishGeneration(f.startGeneration(), "first");
  const retry = f.retry();
  await tick();
  f.startGeneration();
  f.imports[0].succeed();
  await retry;
  assert.deepEqual(f.h.clearedModels, []);
  assert.equal(f.retryButton().disabled, false);
  assert.equal(element(f.render(), "ArtworkModelPreview").stlUrl, f.modelUrl("first"));
});

for (const transition of ["page exit", "account switch before render"]) {
  test("STL retry ignores a late import after " + transition, async () => {
    const f = previewRetryFixture();
    await f.finishGeneration(f.startGeneration(), "first");
    const retry = f.retry();
    await tick();
    if (transition === "page exit") f.h.unmount();
    else f.h.auth.account = "new-account";
    f.imports[0].succeed();
    await retry;
    assert.deepEqual(f.h.clearedModels, []);
  });
}

test("STL retry rejection releases the lock and leaves the same model available for a retry", async () => {
  const f = previewRetryFixture();
  await f.finishGeneration(f.startGeneration(), "first");
  const initialKey = f.boundary().key;
  const failed = f.retry();
  await tick();
  f.imports[0].fail();
  await failed;
  assert.equal(f.boundary().key, initialKey);
  assert.equal(f.retryButton().disabled, false);
  assert.deepEqual(f.h.clearedModels, []);
  const retry = f.retry();
  await tick();
  f.imports[1].succeed();
  await retry;
  assert.deepEqual(f.h.clearedModels, [f.modelUrl("first")]);
});

test("STL retry checks the live session even when the same account is signed in again", async () => {
  let signedInSession = "first-session";
  const f = previewRetryFixture({
    sessionId: "first-session",
    verifyScope: () => signedInSession === "first-session" ? scope : null,
  });
  await f.finishGeneration(f.startGeneration(), "first");
  const retry = f.retry();
  await tick();
  signedInSession = "replacement-session";
  f.imports[0].succeed();
  await retry;
  assert.deepEqual(f.h.clearedModels, []);
});

test("STL retry clears its busy control after an auth storage read failure and can retry after recovery", async () => {
  const sessionId = "fixture-retry-session";
  const storage = memoryStorage();
  storage.setItem(sessionKey, sessionRecord(sessionId));
  let storageUnavailable = false;
  const f = previewRetryFixture({
    sessionId,
    localStorage: {
      ...storage,
      getItem(key) {
        if (storageUnavailable && key === sessionKey) throw new Error("Fixture auth storage read failure");
        return storage.getItem(key);
      },
    },
  });
  await f.finishGeneration(f.startGeneration(), "first");
  const initialKey = f.boundary().key;
  const blocked = f.retry();
  await tick();
  assert.equal(f.retryButton().disabled, true);

  storageUnavailable = true;
  f.imports[0].succeed();
  await blocked;
  assert.deepEqual(f.h.clearedModels, []);
  assert.equal(f.boundary().key, initialKey, "no retry can render without a verified session");
  assert.equal(f.retryButton().disabled, false, "the settled request must clear its busy control");
  await f.retry();
  assert.equal(f.imports.length, 1, "a released control must not bypass the live session check");

  storageUnavailable = false;
  const recovered = f.retry();
  await tick();
  assert.equal(f.imports.length, 2);
  f.imports[1].succeed();
  await recovered;
  assert.deepEqual(f.h.clearedModels, [f.modelUrl("first")]);
  assert.equal(Number(f.boundary().key.split(":").at(-1)) - Number(initialKey.split(":").at(-1)), 1);
  assert.equal(f.retryButton().disabled, false);
});

test("simulation opens only for a generated current conversation model and loses authorization on reset or unmount", async () => {
  const h = harness();
  const injected = { controller: {}, printers: { status: "ready", printers: [{ id: "3", name: "가짜 프린터" }] } };
  let verified = true;
  const render = (simulation = injected) => h.renderWorkspace(
    h.transport, scope, () => verified ? scope : null, true, "fixture-session", simulation,
  );
  const action = tree => find(tree, ({ type }) => type?.name === "FixtureModelAction");
  assert.equal(action(render()), undefined);
  const generate = () => {
    element(render(), "textarea").onChange({ currentTarget: { value: textAction.prompt } });
    element(render(), "form").onSubmit(formEvent());
  };
  generate();
  assert.equal(action(render()), undefined);
  h.calls[0].resolve({ taskId: "test-meshy" });
  await tick();
  h.advance(5000);
  h.calls[1].resolve({ taskId: "test-meshy", status: "SUCCEEDED", modelUrl: url });
  await tick();

  assert.equal(action(render(null)), undefined, "ordinary API workspace must not expose the simulation");
  const modelAction = action(render()).props;
  assert.equal(modelAction.model.id, "test-meshy");
  assert.equal(modelAction.getCurrent().sessionId, "fixture-session");
  verified = false;
  assert.equal(modelAction.getCurrent(), null);
  verified = true;
  assert.equal(modelAction.getCurrent().model.id, "test-meshy", "Input reset preserves a completed model");
  openNewWork(render);
  assert.equal(modelAction.getCurrent(), null);
  assert.equal(action(render()), undefined);

  h.advance(5000);
  generate();
  h.calls[2].resolve({ taskId: "test-meshy" });
  await tick();
  h.advance(5000);
  h.calls[3].resolve({ taskId: "test-meshy", status: "SUCCEEDED", modelUrl: url });
  await tick();
  assert.equal(action(render()), undefined, "a returned task from the previous conversation is ineligible");

  generate();
  h.calls[4].resolve({ taskId: "fresh-meshy" });
  await tick();
  h.advance(5000);
  h.calls[5].resolve({ taskId: "fresh-meshy", status: "SUCCEEDED", modelUrl: url });
  await tick();
  assert.ok(action(render()));
  h.unmount();
  assert.equal(modelAction.getCurrent(), null);
});

test("a conflict cannot make an earlier conversation model eligible after route reentry", async () => {
  const h = harness();
  const injected = { controller: {}, printers: { status: "ready", printers: [{ id: "3", name: "fixture" }] } };
  const render = () => h.renderWorkspace(h.transport, scope, () => scope, true, "fixture-session", injected);
  const action = tree => find(tree, ({ type }) => type?.name === "FixtureModelAction");
  const generate = () => {
    element(render(), "textarea").onChange({ currentTarget: { value: textAction.prompt } });
    element(render(), "form").onSubmit(formEvent());
  };
  generate();
  h.calls[0].resolve({ taskId: "old-meshy" });
  await tick();
  h.advance(5000);
  h.calls[1].resolve({ taskId: "old-meshy", status: "SUCCEEDED", modelUrl: url });
  await tick();
  assert.ok(action(render()));
  openNewWork(render);
  assert.equal(action(render()), undefined);
  h.unmount();
  h.advance(5000);
  generate();
  h.calls[2].reject(h.conflict("old-meshy"));
  await tick();
  h.advance(5000);
  h.calls[3].resolve({ taskId: "old-meshy", status: "SUCCEEDED", modelUrl: url });
  await tick();
  const tree = render();
  assert.equal(action(tree), undefined, "a recovered task has no current-conversation proof");
  const preview = find(tree, ({ type }) => type?.name === "PreviewErrorBoundary");
  assert.match(preview.key, /^old-meshy:/, "the recovered task remains available for STL preview");
});

test("the shared API composer picks chat or 3D generation from what the user asks", async () => {
  for (const [draft, method] of [
    ["컵은 어떻게 만들어?", "sendChatMessage"],
    ["이름 좀 만들어줘", "sendChatMessage"],
    ["손잡이가 있는 컵 만들어줘", "generateTextTo3D"],
  ]) {
    const h = harness();
    const render = () => h.renderWorkspace();
    render();
    assert.equal(element(render(), "select"), undefined);
    element(render(), "textarea").onChange({ currentTarget: { value: draft } });
    element(render(), "form").onSubmit(formEvent());
    assert.deepEqual(h.calls.map((call) => call.method), [method]);
    assert.equal(element(render(), "textarea").value, "", "the composer clears as soon as the message is sent");
  }
});

test("implement and convert requests generate only when a 3D model is clearly meant", () => {
  const { readCreateIntent } = harness().createIntent();
  const check = (expected, hasImage, texts) => {
    for (const text of texts) assert.equal(readCreateIntent(text, hasImage), expected, (hasImage ? "사진 + " : "") + text);
  };
  check("image", true, [
    "이 이미지 3d 모델로 구현해줘 그리고 나무에 전등 달아줘",
    "이 사진을 3D로 구현해 주세요", "이 사진 3D 모델로 바꿔줘", "이 사진을 3D 모델로 변환해 주세요",
    "모델링으로 바꿔 줘", "3D 모델로 구현 부탁해", "이 사진 3D로 변환해 줄 수 있어?", "이 사진 구현해줘",
    "이 사진 3D 모델로 바꿔줘 색은 빨간색으로", "색 바꿔서 3D 모델로 구현해줘", "이 사진으로 만들어줘", "",
  ]);
  check("chat", true, [
    "이 사진 어떻게 구현해?", "구현 방법 알려줘", "이 사진 설명 글 만들어줘", "색 바꿔줘",
    "이 사진 바꿔줘", "이 사진 흑백으로 변환해줘", "이 사진처럼 로그인 화면 구현해줘", "3D 모델 색 바꿔줘",
    "3D 모델을 빨간색으로 바꿔줘", "3D 모델 설명을 글로 바꿔줘", "3D로 바꿔줘도 돼?", "3D 모델로 구현해줘야 하나?",
    "이 3D 모델 뭐야?", "3D로 구현해주지 마",
  ]);
  check("chat", false, [
    "로그인 기능 구현해줘", "이 사진 어떻게 구현해?", "구현 방법 알려줘", "색 바꿔줘", "이 사진 설명 글 만들어줘",
    "구현해줘", "3D 게임 구현해줘", "3D 프린터 제어 알고리즘 구현해줘", "3D 모델 뷰어 구현해줘", "3D 파일로 변환해줘",
  ]);
  check("text", false, ["손잡이가 있는 컵을 3D 모델로 구현해줘", "손잡이가 있는 컵 만들어줘"]);
  check("missing-subject", false, ["이거 3D 모델로 구현해줘"]);
});

test("an image with an implement request is sent to image-to-3D with the written text", () => {
  const h = harness();
  const render = () => h.renderWorkspace();
  const text = "이 이미지 3d 모델로 구현해줘 그리고 나무에 전등 달아줘";
  render();
  element(render(), "textarea").onChange({ currentTarget: { value: text } });
  element(render(), "input").onChange({ target: { files: [image], value: "" } });
  element(render(), "form").onSubmit(formEvent());
  assert.deepEqual(h.calls.map(({ method }) => method), ["generateImageTo3D"]);
  assert.equal(h.calls[0].input.image, image);
  assert.equal(h.calls[0].input.prompt, text);
});

test("a new chat starts empty and the previous chat stays in the list", async () => {
  const row = (chatId, role, message, second) =>
    ({ chatId, role, message, imageUrl: null, jobId: null, createdAt: "2026-12-22T00:00:0" + second + "Z" });
  const getHistory = async () => ({
    hasNext: false, nextCursor: null,
    chats: [row("1", "USER", "첫 번째 질문", 1), row("2", "ASSISTANT", "첫 번째 답변", 2)],
  });
  const h = harness({ getHistory });
  const render = () => h.renderWorkspace();
  render();
  await tick();
  render();
  openNewWork(render);
  render();
  assert.equal(h.memoProps("ChatMessageList")?.messages.length ?? 0, 0);
  find(render(), ({ props }) => props["aria-label"] === "대화 메뉴 열기").props.onClick();
  find(render(), ({ type, props }) => type === "button" && props.children === "첫 번째 질문").props.onClick();
  render();
  assert.equal(h.memoProps("ChatMessageList").messages.length, 2);
});

test("a generation request without a subject asks what to make and sends nothing", () => {
  const h = harness();
  const render = () => h.renderWorkspace();
  render();
  element(render(), "textarea").onChange({ currentTarget: { value: "그거 만들어줘" } });
  element(render(), "form").onSubmit(formEvent());
  assert.equal(h.calls.length, 0);
  assert.equal(element(render(), "textarea").value, "그거 만들어줘");
  assert(role(render(), "alert"), "the user is told what is missing");
});

test("image-only requests retain the submitted file independently of the composer and never auto-resend", async () => {
  const h = harness();
  const render = () => h.renderWorkspace();
  render();
  element(render(), "form").onSubmit(formEvent());
  assert.equal(h.calls.length, 0);
  element(render(), "input").onChange({ target: { files: [image], value: "" } });
  const form = element(render(), "form");
  form.onSubmit(formEvent());
  form.onSubmit(formEvent());
  let tree = render();
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].method, "generateImageTo3D");
  assert.equal(h.calls[0].input.image, image);
  let uploaded = find(tree, ({ type }) => type?.name === "ChatMessageImage");
  assert.equal(uploaded.props.image.file, image);
  h.calls[0].resolve({ taskId });
  await tick();
  tree = render();
  uploaded = find(tree, ({ type }) => type?.name === "ChatMessageImage");
  assert.equal(uploaded.props.image.file, image);
  assert.equal(find(tree, ({ props }) => props["aria-label"] === "fixture.png 첨부 이미지 삭제"), undefined);
  assert.equal(h.memoProps("ChatMessageList").messages.length, 1);
  assert.equal(h.timers(), 1);
  button(render(), "대기 중단").onClick();
  assert.equal(h.timers(), 0);
  assert.equal(JSON.parse(h.storage.getItem(meshyStorageKey)).taskId, taskId);
  h.advance(30000);
  assert.equal(h.calls.length, 1);
  h.renderWorkspace(h.transport, "other-account", () => "other-account", true, "new-session");
  assert.equal(h.memoProps("ChatMessageList")?.messages.length ?? 0, 0);
});

test("a confirmed chat replaces the optimistic user and local image only with correlated server history", async () => {
  let post;
  let reads = 0;
  const text = "사진과 함께 보낸 메시지";
  const historyRow = (chatId, role, message, imageUrl = null) => ({
    chatId, role, message, imageUrl, jobId: null, createdAt: "2026-01-01T10:00:00Z",
  });
  const { h, render, requests } = apiHarness((_, options) => {
    if (options.method === "POST") return new Promise((resolve) => { post = resolve; });
    const chats = ++reads === 1 ? [historyRow("1", "USER", text)] : [
      historyRow("1", "USER", text),
      historyRow("2", "USER", text, "https://storage.invalid/reference.png"),
      historyRow("3", "ASSISTANT", "Fixture reply"),
    ];
    return Response.json({ hasNext: false, nextCursor: null, chats });
  });
  render();
  await tick();
  element(render(), "textarea").onChange({ currentTarget: { value: text } });
  element(render(), "input").onChange({ target: { files: [image], value: "" } });
  element(render(), "form").onSubmit(formEvent());
  await tick();
  render();
  const pending = h.memoProps("ChatMessageList").messages;
  assert.equal(pending.length, 2);
  assert.equal(pending[1].content, text);
  assert.equal(pending[1].images[0].file, image);
  post(Response.json({ chatId: "3", jobId: null, reply: "Fixture reply" }));
  await tick();
  const completed = render();
  const canonical = h.memoProps("ChatMessageList").messages;
  assert.deepEqual(Array.from(canonical, ({ id }) => id), ["1", "2", "3"]);
  assert.equal(canonical[1].images[0].url, "https://storage.invalid/reference.png");
  assert.equal("file" in canonical[1].images[0], false);
  assert.equal(element(completed, "textarea").value, "");
  assert.equal(requests.filter(({ options }) => options.method === "POST").length, 1);
});

test("a stopped POST preserves its local prompt and rejects stale completion and duplicate generation", async () => {
  const h = harness();
  const render = () => h.renderWorkspace();
  chooseText(h);
  element(render(), "form").onSubmit(formEvent());
  assert(find(render(), ({ props }) => props.children === textAction.prompt));
  button(render(), "대기 중단").onClick();
  assert.equal(h.calls[0].signal.aborted, true);
  h.calls[0].resolve({ taskId });
  await tick();
  const tree = render();
  assert.equal(element(tree, "ArtworkModelPreview"), undefined);
  assert(find(tree, ({ props }) => props.children === textAction.prompt));
  assert(find(render(), ({ props }) => props.children === textAction.prompt));
  element(render(), "form").onSubmit(formEvent());
  assert.equal(h.calls.length, 1);
  assert.equal(JSON.parse(h.storage.getItem(meshyStorageKey)).status, "uncertain");
});

test("the completed Meshy prompt replaces only its task-linked generic server row on history refresh", async () => {
  let generated = false, asked = false;
  const row = (chatId, role, message, jobId = null) => ({
    chatId, role, message, imageUrl: null, jobId, createdAt: "2026-01-01T10:00:00Z",
  });
  const { h, render, requests } = apiHarness((target, options) => {
    if (target.pathname === "/meshy/text-to-3d") {
      generated = true;
      return Response.json({ taskId }, { status: 202 });
    }
    if (target.pathname === "/meshy/tasks/" + taskId) return Response.json({ taskId, status: "SUCCEEDED", modelUrl: url });
    if (options.method === "POST") {
      asked = true;
      return Response.json({ chatId: "4", jobId: null, reply: "Fixture answer" });
    }
    return Response.json({ hasNext: false, nextCursor: null, chats: [
      row("1", "USER", "디자인 생성", "unrelated-task"),
      ...(generated ? [row("2", "USER", "디자인 생성", taskId)] : []),
      ...(asked ? [row("3", "USER", "Question"), row("4", "ASSISTANT", "Fixture answer")] : []),
    ] });
  });
  render();
  await tick();
  element(render(), "textarea").onChange({ currentTarget: { value: textAction.prompt } });
  element(render(), "form").onSubmit(formEvent());
  assert(find(render(), ({ props }) => props.children === textAction.prompt));
  await tick();
  h.advance(5000);
  await tick();
  assert(find(render(), ({ props }) => props.children === textAction.prompt));
  element(render(), "textarea").onChange({ currentTarget: { value: "Question" } });
  element(render(), "form").onSubmit(formEvent());
  await tick();
  render();
  assert.deepEqual(Array.from(h.memoProps("ChatMessageList").messages, ({ id, content }) => [id, content]), [
    ["1", "디자인 생성"], ["2", textAction.prompt], ["3", "Question"], ["4", "Fixture answer"],
  ]);
  assert.equal(requests.filter(({ options }) => options.method === "POST").length, 2);
});

const generationRow = (second, role, message, jobId = taskId, imageUrl = null) => ({
  chatId: String(second), role, message, imageUrl, jobId,
  createdAt: "2026-01-01T10:00:" + String(second).padStart(2, "0") + "Z",
});
const historyPage = (chats) => Response.json({ hasNext: false, nextCursor: null, chats });

// 가짜 서버: rows는 저장된 기록, status는 작업 상태다.
function generationServer() {
  const server = { rows: [], status: "PENDING", reads: 0, posts: [], conflict: false };
  server.app = apiHarness((target, options) => {
    if (options.method === "POST") {
      server.posts.push(options.body);
      if (server.conflict) return Response.json({ taskId }, { status: 409 });
      server.rows.push(generationRow(2, "USER", server.prompt, taskId, server.imageUrl ?? null),
        generationRow(3, "ASSISTANT", "생성 시작"));
      return Response.json({ taskId }, { status: 202 });
    }
    if (target.pathname.startsWith("/meshy/tasks/")) {
      return Response.json({ taskId, status: server.status, ...(server.status === "SUCCEEDED" ? { modelUrl: url } : {}) });
    }
    server.reads++;
    return historyPage([...server.rows]);
  });
  server.settle = async () => { server.app.render(); await tick(); server.app.render(); };
  server.send = async (prompt, file) => {
    server.prompt = prompt;
    element(server.app.render(), "textarea").onChange({ currentTarget: { value: prompt } });
    if (file) element(server.app.render(), "input").onChange({ target: { files: [file], value: "" } });
    element(server.app.render(), "form").onSubmit(formEvent());
    await server.settle();
  };
  server.wait = async (ms) => { server.app.h.advance(ms); await server.settle(); };
  server.bubbles = () => {
    server.app.render();
    return Array.from(server.app.h.memoProps("ChatMessageList")?.messages ?? [], ({ content }) => content);
  };
  return server;
}

for (const [status, final] of [["SUCCEEDED", "생성 완료"], ["FAILED", "생성 실패"]]) {
  test("generation replies appear without reload or duplicate bubbles: " + status, async () => {
    const server = generationServer();
    server.rows.push(generationRow(1, "USER", "지난 질문", null));
    await server.settle();
    assert.equal(server.reads, 1);
    await server.send(textAction.prompt);
    assert.equal(server.reads, 2);
    assert.deepEqual(server.bubbles(), ["지난 질문", textAction.prompt, "생성 시작"]);

    await server.wait(5000);
    await server.wait(5000);
    assert.equal(server.reads, 2, "pending status polls must not reload history");

    // 상태가 먼저 바뀌고 답변은 조금 뒤에 저장되는 경우.
    server.status = status;
    await server.wait(5000);
    assert.equal(server.reads, 3);
    server.rows.push(generationRow(20, "ASSISTANT", final));
    await server.wait(2000);
    assert.equal(server.reads, 4);
    assert.deepEqual(server.bubbles(), ["지난 질문", textAction.prompt, "생성 시작", final]);
    await server.wait(60000);
    assert.equal(server.reads, 4);
    assert.equal(server.app.h.timers(), 0);
    assert.equal(server.posts.length, 1);
  });
}

test("a missing completion reply is looked up a bounded number of times", async () => {
  const server = generationServer();
  await server.settle();
  await server.send(textAction.prompt);
  server.status = "SUCCEEDED";
  await server.wait(5000);
  const reads = server.reads;
  for (let index = 0; index < 10; index++) await server.wait(2000);
  assert.equal(server.reads, reads + 2);
  assert.equal(server.app.h.timers(), 0);
  assert.deepEqual(server.bubbles(), [textAction.prompt, "생성 시작"]);
});

test("a saved completion reply needs only one history read, and unmount clears a pending recheck", async () => {
  const server = generationServer();
  await server.settle();
  await server.send(textAction.prompt);
  server.status = "SUCCEEDED";
  server.rows.push(generationRow(20, "ASSISTANT", "생성 완료"));
  const reads = server.reads;
  await server.wait(5000);
  await server.wait(20000);
  assert.equal(server.reads, reads + 1);

  const other = generationServer();
  await other.settle();
  await other.send(textAction.prompt);
  other.status = "SUCCEEDED";
  await other.wait(5000);
  assert.equal(other.app.h.timers(), 1);
  other.app.h.unmount();
  assert.equal(other.app.h.timers(), 0);
});

test("a conflict with an existing task never links the new prompt to that task's message", async () => {
  const server = generationServer();
  await server.settle();
  server.conflict = true;
  server.rows.push(generationRow(2, "USER", "다른 탭의 요청"), generationRow(3, "ASSISTANT", "생성 시작"));
  await server.send(textAction.prompt);
  assert.equal(server.reads, 1);
  server.status = "SUCCEEDED";
  server.rows.push(generationRow(20, "ASSISTANT", "생성 완료"));
  await server.wait(5000);
  assert.deepEqual(server.bubbles(), ["다른 탭의 요청", "생성 시작", "생성 완료", textAction.prompt]);
  assert.equal(server.posts.length, 1);
});

test("image generation sends the written text and shows one bubble with the stored image", async () => {
  const server = generationServer();
  server.imageUrl = "https://storage.invalid/reference.png";
  await server.settle();
  const text = "이 사진을 빨간색으로 만들어줘";
  await server.send(text, image);
  assert.deepEqual(Array.from(server.posts[0].keys()), ["image", "prompt"]);
  assert.equal(server.posts[0].get("prompt"), text);
  assert.deepEqual(server.bubbles(), [text, "생성 시작"]);
  assert.equal(server.app.h.memoProps("ChatMessageList").messages[0].images[0].url, server.imageUrl);
});

test("text over 800 characters with an image is explained before sending and keeps the composer", async () => {
  const server = generationServer();
  await server.settle();
  const hint = () => find(server.app.render(), ({ type, props }) => type === "p" && /모양은 사진을 따르고/.test(props.children));
  assert.equal(hint(), undefined);
  const text = "가".repeat(795) + " 만들어줘";
  await server.send(text + "!", image);
  assert.equal(server.posts.length, 0);
  assert(hint());
  assert.match(role(server.app.render(), "alert").children, /800자까지 보낼 수 있어요. 지금은 801자예요/);
  assert.equal(element(server.app.render(), "textarea").value, text + "!");
  assert(find(server.app.render(), ({ props }) => props["aria-label"] === "fixture.png 첨부 이미지 삭제"));
  await server.send(text);
  assert.equal(server.posts.length, 1);
  assert.equal(server.posts[0].get("prompt"), text);
});

test("a text-only request over 600 characters is explained before sending and keeps the text", async () => {
  const server = generationServer();
  await server.settle();
  const text = "가".repeat(595) + " 만들어줘";
  await server.send(text + "!");
  assert.equal(server.posts.length, 0);
  assert.match(role(server.app.render(), "alert").children, /600자까지 보낼 수 있어요. 지금은 601자예요/);
  assert.equal(element(server.app.render(), "textarea").value, text + "!");
  assert.equal(server.app.h.storage.getItem(meshyStorageKey), null);
  await server.send(text);
  assert.equal(server.posts.length, 1);
  assert.deepEqual(JSON.parse(server.posts[0]), { prompt: text });
});

test("chat text over 1,000 characters is counted like the server and never sent", async () => {
  let posts = 0;
  const { render } = apiHarness((_, options) => {
    if (options.method === "GET") return historyPage([]);
    posts += 1;
    return Response.json({ chatId: "3", jobId: null, reply: "Reply" });
  });
  render();
  await tick();
  const type = (value) => element(render(), "textarea").onChange({ currentTarget: { value } });
  const hasCount = (count) => !!find(render(), ({ props }) => String(props.children).includes("채팅 글자 수 " + count + "/1000"));
  type("안녕");
  assert.equal(hasCount(2), false, "short messages keep the usual hint");
  // 줄바꿈은 multipart에서 두 글자로 전송되고, 이모지는 서버가 한 글자로 센다.
  type("가".repeat(999) + "\n" + "😀");
  assert.equal(hasCount(1002), true);
  element(render(), "form").onSubmit(formEvent());
  await tick();
  assert.equal(posts, 0);
  assert.match(role(render(), "alert").children, /채팅은 1000자까지 보낼 수 있어요. 지금은 1002자예요/);
  type("가".repeat(999) + "😀");
  assert.equal(hasCount(1000), true);
  element(render(), "form").onSubmit(formEvent());
  await tick();
  assert.equal(posts, 1);
});

test("a server 400 or 429 restores the input, and an unknown result is never resent automatically but can be resent by hand", async () => {
  const badRequest = { statusCode: 400, message: ["prompt must be shorter than or equal to 600 characters"] };
  for (const file of [undefined, image]) {
    for (const [status, body, rejected] of [[400, badRequest, /입력 내용을 확인/], [400, { message: "proxy" }, false],
      [429, { statusCode: 429, message: "ThrottlerException: Too Many Requests" }, /1분 뒤에 다시 시도/],
      [429, { statusCode: 429, message: "3D 생성은 하루 10회까지 가능합니다." }, /하루 10회까지/],
      [429, { statusCode: 429, message: "오늘은 3D 생성 요청이 많아 더 만들 수 없습니다. 내일 다시 시도해 주세요." }, /^오늘은 3D 생성 요청이 많아 더 만들 수 없습니다\. 내일 다시 시도해 주세요\.$/],
      [429, { statusCode: 429, message: "Another limit" }, /잠시 후 다시 시도해 주세요/],
      [429, { message: "proxy" }, false],
      [500, { statusCode: 500, message: "Internal server error" }, false], [0, null, false]]) {
      let posts = 0;
      const { h, render } = apiHarness((_, options) => {
        if (options.method === "GET") return historyPage([]);
        if (++posts > 1) return Response.json({ taskId }, { status: 202 });
        if (status === 0) throw new TypeError("fixture network failure");
        return Response.json(body, { status });
      });
      render();
      await tick();
      element(render(), "textarea").onChange({ currentTarget: { value: textAction.prompt } });
      if (file) element(render(), "input").onChange({ target: { files: [file], value: "" } });
      element(render(), "form").onSubmit(formEvent());
      await tick();
      const saved = h.storage.getItem(meshyStorageKey);
      const alert = role(render(), "alert").children;
      if (rejected) {
        assert.equal(saved, null);
        assert.match(alert, rejected);
        assert.doesNotMatch(alert, /접수됐는지 확인할 수 없습니다/);
        assert.equal(element(render(), "textarea").value, textAction.prompt, "the rejected text is restored");
        assert.equal(!!find(render(), ({ props }) => props["aria-label"] === "fixture.png 첨부 이미지 삭제"), !!file,
          "the rejected image is restored");
      } else {
        assert.equal(JSON.parse(saved).status, "uncertain");
        assert.match(alert, /접수됐는지 확인할 수 없습니다/);
        element(render(), "textarea").onChange({ currentTarget: { value: textAction.prompt } });
      }
      h.advance(120000);
      await tick();
      assert.equal(posts, 1, "a failed POST is never resent automatically");
      element(render(), "form").onSubmit(formEvent());
      await tick();
      // 3D 생성은 서버가 진행 중 1개로 막고 409로 기존 작업을 돌려주므로, 접수 여부를 몰라도 손으로 다시 보낼 수 있다.
      assert.equal(posts, 2);
    }
  }
});

test("a late generation reply stays in the conversation that requested it", () => {
  const h = harness();
  const { groupChatsByConversation, listConversations } = h.conversations();
  const markers = [{ after: Date.parse("2026-01-01T10:00:10Z"), id: "new" }];
  const chats = [generationRow(2, "USER", "컵"), generationRow(3, "ASSISTANT", "생성 시작"),
    generationRow(20, "ASSISTANT", "생성 완료"), generationRow(21, "USER", "새 질문", null),
    generationRow(22, "ASSISTANT", "요청 없는 답변", "unknown-task")];
  assert.deepEqual([...groupChatsByConversation(markers, chats).values()], ["first", "first", "first", "new", "new"]);
  assert.deepEqual(shape(listConversations(chats, markers)).map(({ title }) => title), ["새 질문", "컵"]);
});

test("a generation after a failed first history read stays visible in the new chat", async () => {
  let reads = 0;
  const rows = [generationRow(1, "USER", "지난 질문", null)];
  const { h, bound } = apiHarness((target, options) => {
    if (options.method === "POST") {
      rows.push(generationRow(2, "USER", textAction.prompt), generationRow(3, "ASSISTANT", "생성 시작"));
      return Response.json({ taskId }, { status: 202 });
    }
    return ++reads === 1 ? new Response(null, { status: 503 }) : historyPage([...rows]);
  });
  const render = () => h.renderBoundWorkspace({ ...bound, startWithNewChat: true });
  render();
  await tick();
  element(render(), "textarea").onChange({ currentTarget: { value: textAction.prompt } });
  element(render(), "form").onSubmit(formEvent());
  await tick();
  render();
  render();
  assert.deepEqual(Array.from(h.memoProps("ChatMessageList").messages, ({ content }) => content), [textAction.prompt, "생성 시작"]);
});

test("saved models restore thumbnail and GLB with one scoped GET and stable print-action props while typing", async () => {
  const saved = [{ taskId: "saved-model", modelUrl: url,
    thumbnailUrl: "https://storage.invalid/fixture.png", glbUrl: "https://storage.invalid/fixture.glb" }];
  const { h, bound, modelListRequests } = apiHarness(() => Response.json({
    hasNext: false, nextCursor: null, chats: [],
  }), undefined, () => Response.json(saved));
  function FixtureModelAction() { return null; }
  const render = () => h.renderBoundWorkspace(bound, scope, "session-a", FixtureModelAction);
  render();
  await tick();
  let tree = render();
  const preview = h.memoProps("PreviewPanel");
  assert.equal(preview.modelParams.stlUrl, url);
  assert.equal(preview.modelParams.glbUrl, saved[0].glbUrl);
  assert.equal(preview.modelParams.thumbnailUrl, saved[0].thumbnailUrl);
  assert.equal(preview.printAction.props.model.id, "saved-model");
  assert.equal(preview.printAction.props.getCurrent().model.id, "saved-model");
  assert.equal(preview.printAction.props.model.colored, true);
  assert.equal(preview.printAction.props.getCurrent().model.colored, true);
  const paint = { labels: new Uint8Array([0, 1]), colors: ["#223344", "#aabbcc"] };
  const colored = preview.printAction.props.renderColorPreview(paint);
  assert.equal(colored.type.name, "GeneratedPreview");
  assert.equal(colored.props.modelParams.stlUrl, url);
  assert.equal(colored.props.modelParams.glbUrl, saved[0].glbUrl);
  assert.equal(colored.props.modelParams.paint, paint);
  assert.equal(preview.modelParams.paint, undefined, "Color confirmation must not mutate the main preview");
  assert(find(tree, ({ props }) => props.src === saved[0].thumbnailUrl));
  const boundary = find(tree, ({ type }) => type?.name === "PreviewErrorBoundary");
  const failed = new boundary.type(boundary.props);
  failed.props = boundary.props;
  failed.state = boundary.type.getDerivedStateFromError(new Error("Fixture GLB failure"));
  await button(failed.render(), "미리보기 다시 시도").onClick({ currentTarget: { isConnected: true } });
  assert.deepEqual(h.clearedGlbModels, [saved[0].glbUrl], "a retry must also forget the failed GLB");
  tree = render();
  element(tree, "textarea").onChange({ currentTarget: { value: "draft" } });
  tree = render();
  assertStableMemoProps(preview, h.memoProps("PreviewPanel"));
  assert.equal(modelListRequests.length, 1);
  openNewWork(render);
  assert.equal(preview.printAction.props.getCurrent(), null);
  render();
  assert.equal(h.memoProps("PreviewPanel").printAction, undefined);
  assert.equal(h.memoProps("PreviewPanel").modelParams.stlUrl, "");
  h.unmount();
});

test("a model stays out of every conversation until older history identifies its request", async () => {
  const at = (second) => Date.parse(generationRow(second, "USER", "").createdAt);
  // 첫 대화 → other 대화 → 다시 연 첫 대화 순서다. 모델의 요청은 아직 불러오지 않은 other 대화에 있다.
  const saveMarkers = (localStorage) => localStorage.setItem("piston:create:conversations:v1:" + scope,
    JSON.stringify([{ after: at(5), id: "other" }, { after: at(20), id: "first" }]));
  const unknown = "older-model", confirmed = "first-model";
  const { h, bound, localStorage } = apiHarness((address) => Response.json(address.searchParams.has("cursor")
    ? { hasNext: false, nextCursor: null, chats: [
      generationRow(1, "USER", "첫 질문", null), generationRow(2, "USER", "첫 모델", confirmed),
      generationRow(6, "USER", "다른 모델", unknown)] }
    : { hasNext: true, nextCursor: "21", chats: [generationRow(21, "USER", "최근 질문", null)] }),
  undefined, () => Response.json([confirmed, unknown].map((id) => ({ taskId: id, modelUrl: url + "?id=" + id }))));
  saveMarkers(localStorage);
  function FixtureModelAction() { return null; }
  const render = () => h.renderBoundWorkspace(bound, scope, "session-a", FixtureModelAction);
  render();
  await tick();
  let tree = render();
  assert.equal(h.memoProps("PreviewPanel").isGenerated, false, "an unidentified model is not a first-conversation version");
  assert(find(tree, ({ props }) => /아직 확인하지 못한 모델이 있어요/.test(props.children)));
  button(tree, moreHistoryLabel).onClick();
  await tick();
  tree = render();
  const labels = () => {
    const found = [];
    find(render(), ({ type, props }) => { if (type === "span" && /^버전 \d/.test(props.children)) found.push(props.children); });
    return found;
  };
  assert.deepEqual(labels(), ["버전 1"]);
  assert.equal(h.memoProps("PreviewPanel").modelParams.stlUrl, url + "?id=" + confirmed);
  assert.equal(h.memoProps("PreviewPanel").printAction.props.model.id, confirmed, "an identified model can be printed as before");
  h.unmount();
});

test("a model identified after reopening its conversation keeps its print action", async () => {
  const at = (second) => Date.parse(generationRow(second, "USER", "").createdAt);
  const { h, bound, localStorage } = apiHarness((address) => Response.json(address.searchParams.has("cursor")
    ? { hasNext: false, nextCursor: null, chats: [generationRow(6, "USER", "다른 모델", "older-model")] }
    : { hasNext: true, nextCursor: "7", chats: [generationRow(7, "USER", "다른 질문", null), generationRow(21, "USER", "최근 질문", null)] }),
  undefined, () => Response.json([{ taskId: "older-model", modelUrl: url }]));
  localStorage.setItem("piston:create:conversations:v1:" + scope,
    JSON.stringify([{ after: at(5), id: "other" }, { after: at(20), id: "newest" }]));
  function FixtureModelAction() { return null; }
  const render = () => h.renderBoundWorkspace(bound, scope, "session-a", FixtureModelAction);
  render();
  await tick();
  assert.equal(find(render(), ({ props }) => /아직 확인하지 못한 모델/.test(props.children)), undefined,
    "a conversation whose start is loaded cannot own the model");
  find(render(), ({ props }) => props["aria-label"] === "대화 메뉴 열기").props.onClick();
  find(render(), ({ type, props }) => type === "button" && props.children === "다른 질문").props.onClick();
  assert(find(render(), ({ props }) => /아직 확인하지 못한 모델/.test(props.children)));
  assert.equal(h.memoProps("PreviewPanel").printAction, undefined);
  button(render(), moreHistoryLabel).onClick();
  await tick();
  render();
  assert.equal(h.memoProps("PreviewPanel").modelParams.stlUrl, url);
  assert.equal(h.memoProps("PreviewPanel").printAction.props.model.id, "older-model");
  h.unmount();
});

test("an unloaded request belongs to the first conversation only when all older history does", () => {
  const { conversationOfModel, draftConversation } = harness().conversations();
  const meta = { titles: {}, hidden: [], requests: {}, models: {} };
  const chats = [generationRow(10, "USER", "질문", null)];
  const at = (second) => Date.parse(generationRow(second, "USER", "").createdAt);
  assert.equal(conversationOfModel("m", chats, [], meta, false), "first");
  assert.equal(conversationOfModel("m", chats, [{ after: at(10), id: "later" }], meta, false), "first");
  assert.equal(conversationOfModel("m", chats, [{ after: at(9), id: "earlier" }], meta, false), null);
  assert.equal(conversationOfModel("m", chats, [{ after: at(9), id: "earlier" }], meta, true), "first");
  assert.equal(conversationOfModel("m", [], [draftConversation()], meta, false), "first");
  assert.equal(conversationOfModel("m", [], [{ after: 0, id: "earlier" }], meta, false), null);
});

test("a delayed saved-model list cannot reauthorize an action after a new workspace task or unmount", async () => {
  let finish;
  const { h, bound, modelListRequests } = apiHarness(() => Response.json({
    hasNext: false, nextCursor: null, chats: [],
  }), undefined, () => new Promise((resolve) => { finish = resolve; }));
  function FixtureModelAction() { return null; }
  const render = () => h.renderBoundWorkspace(bound, scope, "session-a", FixtureModelAction);
  render();
  await tick();
  openNewWork(render);
  finish(Response.json([{ taskId: "stale-model", modelUrl: url }]));
  await tick();
  render();
  assert.equal(h.memoProps("PreviewPanel").printAction, undefined);
  h.unmount();
  assert.equal(modelListRequests[0].options.signal.aborted, true);
});


test("the version list tells loading, failure and no models apart, and a retry restores saved models", async () => {
  const replies = [];
  const { h, bound, requests, modelListRequests } = apiHarness((_, options) => options.method === "POST"
    ? Response.json({ chatId: "2", jobId: null, reply: "답변" }) : historyPage([]),
  undefined, () => new Promise((resolve) => { replies.push(resolve); }));
  function FixtureModelAction() { return null; }
  const render = () => h.renderBoundWorkspace(bound, scope, "session-a", FixtureModelAction);
  const shown = (pattern) => !!find(render(), ({ type, props }) => type === "p" && pattern.test(props.children));
  const loading = /모델을 불러오는 중이에요/, failed = /모델을 불러오지 못했어요\.$/, empty = /아직 기록이 없어요/;
  const states = () => [shown(loading), shown(failed), shown(empty)];
  render();
  await tick();
  assert.deepEqual(states(), [true, false, false]);
  assert.equal(button(render(), "다시 시도"), undefined);

  replies.shift()(new Response(null, { status: 503 }));
  await tick();
  assert.deepEqual(states(), [false, true, false]);
  assert.match(role(render(), "alert").children, /저장된 모델을 불러오지 못했어요/);
  assert.equal(modelListRequests.length, 1, "a failed list is not requested again automatically");
  element(render(), "textarea").onChange({ currentTarget: { value: "질문" } });
  element(render(), "form").onSubmit(formEvent());
  await tick();
  assert.equal(requests.filter(({ options }) => options.method === "POST").length, 1, "the composer still works");

  const retry = button(render(), "다시 시도").onClick;
  retry();
  assert.deepEqual(states(), [true, false, false]);
  button(render(), "다시 불러오는 중…").onClick();
  render();
  await tick();
  assert.equal(modelListRequests.length, 2, "a retry in progress is not repeated");
  replies.shift()(new Response(null, { status: 503 }));
  await tick();
  assert.deepEqual(states(), [false, true, false]);

  button(render(), "다시 시도").onClick();
  render();
  await tick();
  replies.shift()(Response.json([{ taskId: "saved-model", modelUrl: url }]));
  await tick();
  assert.deepEqual(states(), [false, false, false]);
  assert.equal(button(render(), "다시 시도"), undefined);
  assert.equal(role(render(), "alert"), undefined);
  assert.equal(h.memoProps("PreviewPanel").printAction.props.model.id, "saved-model");
  h.unmount();
});

test("an account without saved models sees the empty text and no retry", async () => {
  const { h, render } = apiHarness(() => historyPage([]));
  render();
  await tick();
  const tree = render();
  assert(find(tree, ({ type, props }) => type === "p" && /아직 기록이 없어요/.test(props.children)));
  assert.equal(button(tree, "다시 시도"), undefined);
  h.unmount();
});

test("saved-model restoration aborts on session replacement and ignores a late old-account list", async () => {
  let finishOld;
  const { h, bound, localStorage, modelListRequests } = apiHarness(() => Response.json({
    hasNext: false, nextCursor: null, chats: [],
  }), undefined, (_, options) => options.headers.get("Authorization") === "Bearer fixture-token-session-a"
    ? new Promise((resolve) => { finishOld = resolve; })
    : Response.json([{ taskId: "new-account-model", modelUrl: url }]));
  function FixtureModelAction() { return null; }
  h.renderBoundWorkspace(bound, scope, "session-a", FixtureModelAction);
  await tick();
  localStorage.setItem(sessionKey, sessionRecord("session-b"));
  const other = h.bindApi("session-b", "other-account");
  const render = () => h.renderBoundWorkspace(other, "other-account", "session-b", FixtureModelAction);
  render();
  await tick();
  assert.equal(modelListRequests[0].options.signal.aborted, true);
  finishOld(Response.json([{ taskId: "old-account-model", modelUrl: url }]));
  await tick();
  const tree = render();
  assert.equal(JSON.stringify(tree).includes("old-account-model"), false);
  const preview = h.memoProps("PreviewPanel");
  assert.equal(preview.printAction.props.model.id, "new-account-model");
  assert.equal(preview.printAction.props.getCurrent().sessionId, "session-b");
  assert.equal(preview.printAction.props.model.colored, false);
  assert.equal(modelListRequests.length, 2);
  h.unmount();
});

// 새로고침한 화면과 다른 탭은 localStorage만 함께 쓴다. rows와 status는 가짜 서버의 상태다.
function sharedConversationServer() {
  const server = { rows: [generationRow(1, "USER", "지난 질문", null)], status: "PENDING", conflict: false, posts: 0 };
  const shared = apiHarness(() => assert.fail("The shared storage owner never sends"));
  server.localStorage = shared.localStorage;
  server.open = (storage = memoryStorage()) => {
    const h = harness({ storage, localStorage: server.localStorage, fetchResponse(address, options) {
      const { pathname } = new URL(address);
      if (pathname === "/meshy/tasks") return Response.json(server.status === "SUCCEEDED" ? [{ taskId, modelUrl: url }] : []);
      if (options.method === "POST") {
        server.posts++;
        if (server.conflict) return Response.json({ taskId }, { status: 409 });
        server.rows.push(generationRow(2, "USER", JSON.parse(options.body).prompt), generationRow(3, "ASSISTANT", "생성 시작"));
        return Response.json({ taskId }, { status: 202 });
      }
      if (pathname.startsWith("/meshy/tasks/")) {
        return Response.json({ taskId, status: server.status, ...(server.status === "SUCCEEDED" ? { modelUrl: url } : {}) });
      }
      return historyPage([...server.rows]);
    } });
    const bound = h.bindApi("session-a", scope);
    const render = () => h.renderBoundWorkspace(bound);
    return {
      h, storage, render,
      async settle() { render(); await tick(); render(); await tick(); render(); },
      async send(prompt) {
        element(render(), "textarea").onChange({ currentTarget: { value: prompt } });
        element(render(), "form").onSubmit(formEvent());
        await this.settle();
      },
      async wait(ms) { h.advance(ms); await this.settle(); },
      async newChat() { openNewWork(render); await this.settle(); },
      async openChat(title) {
        find(render(), ({ props }) => props["aria-label"] === "대화 메뉴 열기").props.onClick();
        const item = () => find(render(), ({ type, props }) => type === "button" && props.children === title);
        if (!item()) find(render(), ({ props }) => props["aria-label"] === "대화 메뉴 열기").props.onClick();
        item().props.onClick();
        await this.settle();
      },
      shownModel() { render(); return h.memoProps("PreviewPanel").modelParams.stlUrl; },
      notice: () => !!find(render(), ({ props }) => /다른 요청으로 만든 모델/.test(props.children)),
      owner() {
        const { conversationOfModel, readConversationMarkers, readConversationMeta } = h.conversations();
        return conversationOfModel(taskId, server.rows, readConversationMarkers(scope), readConversationMeta(scope));
      },
    };
  };
  return server;
}

test("a task recovered after a reload stays with the conversation that requested it", async () => {
  const server = sharedConversationServer();
  const before = server.open();
  await before.settle();
  await before.send("사람 모델 만들어줘");
  before.h.unmount();

  const tab = server.open(before.storage);
  await tab.settle();
  await tab.newChat();
  button(tab.render(), "상태 다시 조회").onClick();
  server.status = "SUCCEEDED";
  await tab.wait(5000);
  assert.equal(tab.shownModel(), url, "the recovered model can still be previewed");
  assert.equal(tab.notice(), true);
  assert.equal(tab.owner(), "first");
  await tab.newChat();
  assert.equal(tab.shownModel(), "");
  await tab.openChat("지난 질문");
  assert.equal(tab.shownModel(), url);
  assert.equal(tab.notice(), false);
  assert.equal(server.posts, 1);
});

test("a task recovered in its own conversation is shown without the other-request notice", async () => {
  const server = sharedConversationServer();
  const tab = server.open();
  await tab.settle();
  await tab.send("사람 모델 만들어줘");
  button(tab.render(), "대기 중단").onClick();
  button(tab.render(), "상태 다시 조회").onClick();
  server.status = "SUCCEEDED";
  await tab.wait(5000);
  assert.equal(tab.shownModel(), url);
  assert.equal(tab.notice(), false);
});

test("a 409 task is not saved as a model of the conversation that received it", async () => {
  const server = sharedConversationServer();
  const requester = server.open();
  await requester.settle();
  await requester.send("사람 모델 만들어줘");
  const tab = server.open();
  await tab.settle();
  await tab.newChat();
  server.conflict = true;
  await tab.send("검은 고양이 만들어줘");
  server.status = "SUCCEEDED";
  await tab.wait(5000);
  assert.equal(tab.shownModel(), url);
  assert.equal(tab.notice(), true);
  assert.equal(tab.owner(), "first");
});

test("another tab's new chat and saved names do not take over a running generation", async () => {
  const server = sharedConversationServer();
  const other = server.open();
  await other.settle();
  const tab = server.open();
  await tab.settle();
  await tab.send("사람 모델 만들어줘");
  // 다른 탭은 이 요청을 모르는 채 새 채팅을 열고, 예전에 읽은 기록으로 이름을 저장한다.
  await other.newChat();
  find(other.render(), ({ props }) => props["aria-label"] === "대화 메뉴 열기").props.onClick();
  find(other.render(), ({ props }) => / 메뉴$/.test(props["aria-label"] ?? "") && props["aria-haspopup"]).props.onClick();
  find(other.render(), ({ props }) => props.role === "menuitem").props.onClick();
  find(other.render(), ({ props }) => props["aria-label"] === "채팅 이름").props.onBlur();
  other.render();

  server.status = "SUCCEEDED";
  await tab.wait(5000);
  assert.equal(tab.shownModel(), url);
  assert.equal(tab.notice(), false);
  assert.equal(tab.owner(), "first");
});

test("an old completion-time record is corrected by its request message", () => {
  const { conversationOfModel } = harness().conversations();
  const markers = [{ after: Date.parse("2026-01-01T10:00:10Z"), id: "cat" }];
  const meta = { titles: {}, hidden: [], requests: {}, models: { [taskId]: "cat" } };
  assert.equal(conversationOfModel(taskId, [generationRow(2, "USER", "사람")], markers, meta), "first");
  assert.equal(conversationOfModel(taskId, [], markers, meta), "cat", "the old record is the only evidence left");
  assert.equal(conversationOfModel(taskId, [generationRow(2, "USER", "사람")], markers,
    { ...meta, requests: { [taskId]: "requested" } }), "requested");
});
