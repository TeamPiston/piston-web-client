#!/usr/bin/env node

import { i18n } from "./lib/i18n-stub.mjs";
import assert from "node:assert/strict";
import { createAuthLocks } from "./test-auth-locks.mjs";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { createContext, Script } from "node:vm";
import ts from "typescript";
import { verifyGenerationPrintIntegration } from "./lib/create-generation-harness.mjs";

const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = new Set(process.argv.slice(2));
const requests = [];

// Execute the real TS modules without a Next server or generated files.
async function loadPrintRuntime({ mock = false, baseUrl = "", nodeEnv = "production", fetchImpl, sessionStorage, ui }) {
  const paths = [
    "src/entities/print/model/print.ts",
    "src/shared/mock/mock-data.ts",
    "src/shared/mock/mock-printers.ts",
    "src/shared/api/index.ts",
    "src/shared/api/client.ts",
    "src/shared/api/auth.ts",
    "src/shared/api/server-message.ts",
    "src/features/print-artwork/api/color-preview.ts",
    ...(ui ? [
      "src/page-slices/mypage/ui/mypage-page.tsx",
      "src/page-slices/mypage/ui/print-status-detail-modal.tsx",
      "src/page-slices/mypage/ui/print-retry-api-modal.tsx",
      "src/page-slices/mypage/ui/bed-cleared-button.tsx",
      "src/page-slices/mypage/ui/print-model-preview.tsx",
      "src/page-slices/mypage/model/use-print-thumbnail.ts",
      "src/page-slices/mypage/ui/print-finish-notice.tsx",
      "src/page-slices/mypage/model/server-message.ts",
      "src/page-slices/mypage/model/use-print-finish-notice.ts",
      "src/entities/print/index.ts",
      "src/entities/print/model/print-time-text.ts",
      "src/page-slices/create/ui/components/print-in-progress-modal.tsx",
      "src/shared/ui/use-native-dialog.ts",
    ] : []),
  ];
  const sources = new Map(await Promise.all(paths.map(async (path) => [
    resolve(ROOT_DIR, path),
    ts.transpileModule(await readFile(resolve(ROOT_DIR, path), "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
      fileName: path,
    }).outputText,
  ])));
  const window = {
    location: { origin: "https://frontend.invalid", search: "", pathname: "/mypage", assign() {} },
    navigator: { locks: createAuthLocks() },
    localStorage: { getItem: () => null, removeItem() {} },
    sessionStorage,
    dispatchEvent() {},
  };
  const context = createContext({
    AbortSignal, Event, setTimeout, clearTimeout, atob,
    process: { env: {
      NODE_ENV: nodeEnv,
      NEXT_PUBLIC_USE_MOCK: String(mock),
      NEXT_PUBLIC_API_BASE_URL: baseUrl,
    } },
    window: Object.assign(window, ui?.timers), fetch: fetchImpl, Headers, FormData, Blob, URL, URLSearchParams, ArrayBuffer,
    AbortController, document: ui?.document ?? { body: { style: {} }, addEventListener() {}, removeEventListener() {} },
  });
  const modules = new Map();
  function load(path) {
    if (modules.has(path)) return modules.get(path).exports;
    assert(sources.has(path), "Unexpected module: " + path);
    const loadedModule = { exports: {} };
    modules.set(path, loadedModule);
    const requireSource = (specifier) => {
      if (specifier === "@/shared/i18n") return i18n;
      if (ui && Object.hasOwn(ui.stubs, specifier)) return ui.stubs[specifier];
      const target = specifier.startsWith("@/")
        ? resolve(ROOT_DIR, "src", specifier.slice(2))
        : resolve(dirname(path), specifier);
      return load([target + ".ts", target + ".tsx"].find((path) => sources.has(path)) ?? resolve(target, "index.ts"));
    };
    new Script("(function(require, module, exports) {\n" + sources.get(path) + "\n})", {
      filename: path,
    }).runInContext(context)(requireSource, loadedModule, loadedModule.exports);
    return loadedModule.exports;
  }
  return {
    print: load(resolve(ROOT_DIR, paths[0])),
    mock: load(resolve(ROOT_DIR, paths[1])),
    api: load(resolve(ROOT_DIR, "src/shared/api/index.ts")),
    colorPreview: load(resolve(ROOT_DIR, "src/features/print-artwork/api/color-preview.ts")),
    MyPage: ui ? load(resolve(ROOT_DIR, "src/page-slices/mypage/ui/mypage-page.tsx")).default : undefined,
    PrintFinishNoticeBanner: ui
      ? load(resolve(ROOT_DIR, "src/page-slices/mypage/ui/print-finish-notice.tsx")).PrintFinishNoticeBanner
      : undefined,
    PrintInProgressModal: ui
      ? load(resolve(ROOT_DIR, "src/page-slices/create/ui/components/print-in-progress-modal.tsx")).PrintInProgressModal
      : undefined,
    window,
  };
}

function findElement(tree, match) {
  if (Array.isArray(tree)) return tree.map((child) => findElement(child, match)).find(Boolean);
  if (!tree?.props) return undefined;
  if (match(tree)) return tree;
  return findElement(tree.props.children, match);
}

async function verifyMyPageSafety(mock = false, designRestore) {
  const listModels = () => assert.fail("Unexpected model list request");
  const readArtwork = () => assert.fail("Unexpected artwork request");
  const jsx = (type, props, key) => ({ type, props, key });
  const auth = {
    user: { id: "a", userId: "a", name: "Account A" },
    apiSessionId: "session-a",
    isLoggedIn: true,
    isRestoring: false,
  };
  const credentials = (id) => ({ id, accessToken: "token-" + id, refreshToken: "refresh-" + id });
  let storedSession = credentials(auth.apiSessionId);
  let storageUnavailable = mock;
  let hooks = [];
  let effects = new Map();
  let index = 0;
  let profileKey;
  const timeouts = new Map();
  const intervals = new Map();
  let clock = 0;
  const pollAt = new Map();
  const visibilityListeners = new Set();
  const document = {
    body: { style: {} }, hidden: false,
    addEventListener(type, listener) {
      if (type === "visibilitychange") visibilityListeners.add(listener);
    },
    removeEventListener(type, listener) {
      if (type === "visibilitychange") visibilityListeners.delete(listener);
    },
  };
  const setHidden = (hidden) => {
    document.hidden = hidden;
    for (const listener of [...visibilityListeners]) listener();
  };
  const printRequests = [];
  const refreshRequests = [];
  let responseStatus = "PRINTING";
  let responseFields = () => ({});
  let nextReadStatus;
  let holdNextRead = false;
  let finishRead;
  const runtime = await loadPrintRuntime({
    mock, baseUrl: "https://mypage-contract.invalid",
    sessionStorage: designRestore?.sessionStorage,
    fetchImpl: async (url, options) => {
      const authorization = options.headers.get("Authorization");
      if (url === "https://mypage-contract.invalid/reissue") {
        refreshRequests.push({ method: options.method, authorization });
        return Response.json({ accessToken: "renewed-session-a" });
      }
      printRequests.push({ method: options.method, authorization, signal: options.signal });
      assert.equal(options.method, "GET");
      assert.equal(url, "https://mypage-contract.invalid/api/prints/current");
      if (nextReadStatus) {
        const status = nextReadStatus;
        nextReadStatus = undefined;
        if (status === "network") throw new Error("Fixture network failure");
        return new Response(null, { status });
      }
      if (holdNextRead) {
        holdNextRead = false;
        return new Promise((resolve) => { finishRead = resolve; });
      }
      return Response.json({
        id: 7110, artworkName: "Task for " + authorization, status: responseStatus, ...responseFields(),
      });
    },
    ui: {
      document,
      timers: {
        setTimeout(callback) { const id = Symbol(); timeouts.set(id, callback); return id; },
        clearTimeout(id) { timeouts.delete(id); },
        setInterval(callback, delay) {
          assert(delay >= 3000 && delay <= 10_000, "The current print must be read every 3 to 10 seconds");
          const id = Symbol();
          intervals.set(id, callback);
          pollAt.set(id, { delay, at: clock + delay });
          return id;
        },
        clearInterval(id) { intervals.delete(id); pollAt.delete(id); },
      },
      stubs: {
        react: {
          Suspense: "Suspense",
          useState(initial) {
            const slot = index++;
            if (!(slot in hooks)) hooks[slot] = typeof initial === "function" ? initial() : initial;
            const current = hooks;
            return [current[slot], (next) => {
              current[slot] = typeof next === "function" ? next(current[slot]) : next;
            }];
          },
          useRef(initial) {
            const slot = index++;
            return hooks[slot] ??= { current: initial };
          },
          useCallback(fn, deps) {
            const slot = index++;
            const previous = hooks[slot];
            if (!previous || deps.some((dep, i) => dep !== previous.deps[i])) hooks[slot] = { fn, deps };
            return hooks[slot].fn;
          },
          useEffect(setup, deps) {
            const slot = index++;
            const previous = effects.get(slot);
            if (!previous || deps.some((dep, i) => dep !== previous.deps[i])) {
              effects.set(slot, { deps, cleanup: previous?.cleanup, setup });
            }
          },
        },
        "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "fragment" },
        "next/navigation": {
          useRouter: () => ({}),
          useSearchParams: () => new URLSearchParams(),
        },
        "next/link": { default: "Link" },
        "lucide-react": { CircleUserRound: "CircleUserRound", Box: "Box" },
        "@/entities/session": { useAuth: () => auth },
        "@/features/stl-viewer": { ArtworkModelPreview: "ArtworkModelPreview" },
        "@/features/printer-webcam": { PrinterWebcam: "PrinterWebcam" },
        "@/features/generate-3d-model": { listMeshyModels: async () => listModels() },
        "@/entities/artwork": { getArtwork: async (id) => readArtwork(id) },
        "next/image": { default: "Image" },
        "@/shared/ui/demo-notice": { DemoNotice: "DemoNotice" },
        "@/widgets/header": { Header: "Header" },
        "./design-detail-modal": { DesignDetailModal: "DesignDetailModal" },
        "./delete-account-modal": { DeleteAccountModal: "DeleteAccountModal" },
        "./api-design-section": { ApiDesignSection: "ApiDesignSection" },
        "./print-finish-notice": { PrintFinishNoticeBanner: "PrintFinishNoticeBanner" },
        "./print-retry-confirm-modal": { PrintRetryConfirmModal: "PrintRetryConfirmModal" },
        "./printer-management-page": { ApiPrinterManagementPage: "ApiPrinterManagementPage" },
      },
    },
  });
  runtime.window.localStorage.getItem = (key) => {
    if (storageUnavailable) throw new Error("Fixture storage unavailable");
    return key === "piston-api-session" ? JSON.stringify(storedSession) : null;
  };
  runtime.window.localStorage.setItem = (key, value) => {
    assert.equal(key, "piston-api-session");
    storedSession = JSON.parse(value);
  };
  const fetchMockDesigns = runtime.mock.fetchMockMyDesigns;
  let mockDesignReads = 0;
  runtime.mock.fetchMockMyDesigns = () => {
    mockDesignReads += 1;
    return fetchMockDesigns();
  };
  const clearPage = () => {
    for (const effect of effects.values()) effect.cleanup?.();
    hooks = [];
    effects = new Map();
  };
  const render = () => {
    const content = runtime.MyPage().props.children;
    const profile = findElement(content.type(), ({ type }) => type.name === "MyProfilePage");
    if (profile.key !== profileKey) {
      clearPage();
      profileKey = profile.key;
    }
    index = 0;
    const tree = profile.type(profile.props);
    for (const effect of effects.values()) {
      if (!effect.setup) continue;
      effect.cleanup?.();
      effect.cleanup = effect.setup();
      delete effect.setup;
    }
    return tree;
  };
  const load = async () => {
    for (const [id, callback] of timeouts) {
      timeouts.delete(id);
      callback();
    }
    await new Promise((resolve) => setImmediate(resolve));
  };
  const named = (tree, name) => findElement(tree, ({ type }) => type === name || type.name === name);
  const statusCard = () => named(render(), "PrintStatusSection");
  const designCard = (tree) => findElement(tree, ({ type, props }) => type === "button" && props["aria-label"]?.endsWith("상세 보기"));
  const beforeLoad = render();
  if (designRestore) {
    const visibleCards = (tree) => {
      const section = named(tree, "CreatedDesignSection");
      return section ? section.type(section.props) : tree;
    };
    const assertRestored = async (initial) => {
      const initialCards = visibleCards(initial);
      assert(!designCard(initialCards), "Design cards must wait for storage restoration");
      assert(findElement(initialCards, ({ props }) => props.role === "status"), "Restoration must show a loading state");
      assert.equal(named(initial, "DesignDetailModal")?.props.design ?? null, null);

      await load();
      const tree = render();
      const section = named(tree, "CreatedDesignSection");
      assert(section);
      assert.deepEqual(
        Array.from(section.props.designs, ({ id, isPublished }) => ({ id, isPublished })),
        designRestore.expected,
      );
      const restoredCards = visibleCards(tree);
      assert.equal(Boolean(designCard(restoredCards)), designRestore.expected.length > 0);
      assert(!findElement(restoredCards, ({ props }) => props.role === "status"), "Restoration must finish even with empty or blocked storage");
      assert.equal(named(tree, "DesignDetailModal")?.props.design ?? null, null);
    };

    await assertRestored(beforeLoad);
    for (let visit = 0; visit < 2; visit++) {
      clearPage();
      const posts = await runtime.mock.fetchMockFeedPosts();
      const publishedIds = designRestore.expected.filter(({ isPublished }) => isPublished).map(({ id }) => id);
      assert.deepEqual(Array.from(posts.slice(runtime.mock.MOCK_FEED_POSTS.length), ({ id }) => id), publishedIds);
      await assertRestored(render());
    }
    assert.equal(printRequests.length, 0);
    clearPage();
    console.log("PASS MyPage initial design render and restore: " + designRestore.label);
    return;
  }
  if (mock) {
    runtime.mock.resetMockData("EMPTY");
    await load();
    const cards = named(render(), "CreatedDesignSection");
    const design = cards.props.designs[0];
    designCard(cards.type(cards.props)).props.onClick({ currentTarget: {} });
    let modal = named(render(), "DesignDetailModal");
    assert.equal(modal.props.design.id, design.id);
    modal.props.onTogglePublished(design.id);
    await load();
    modal = named(render(), "DesignDetailModal");
    assert.equal(modal.props.design.isPublished, !design.isPublished);
    await modal.props.onPrint(design.title);
    assert.equal(statusCard().props.printTask.artworkName, design.title);
    statusCard().props.onSelect();
    await named(render(), "PrintStatusDetailModal").props.onCancel();
    assert.equal((await runtime.print.getCurrentPrintTask()).status, "CANCELLED");
    modal.props.onDelete(design.id);
    assert(!named(render(), "CreatedDesignSection").props.designs.some(({ id }) => id === design.id));
    assert.equal(mockDesignReads, 1);
    clearPage();
    render();
    await load();
    statusCard().props.onRetry();
    await named(render(), "PrintRetryConfirmModal").props.onConfirm();
    assert.equal(statusCard().props.printTask.status, "PRINTING");
    assert.equal(printRequests.length, 0);
    setHidden(true);
    assert.equal(intervals.size, 1, "Mock printing keeps its existing polling policy");
    assert.equal(visibilityListeners.size, 0);
    setHidden(false);
    clearPage();
    console.log("PASS MyPage Mock design list, open, publish, delete and print lifecycle");

    for (const id of ["v1", "v3"]) {
      runtime.mock.resetMockData("EMPTY");
      const { stlUrl, scale, color } = runtime.mock.MOCK_CREATE_FIXTURES.versions.find((version) => version.id === id);
      const version = { id, stlUrl, scale, color, colorMode: "color" };
      await runtime.print.createPrintTask(runtime.print.PRINT_ARTWORK_NAME, version);
      clearPage();
      render();
      await load();
      const card = statusCard();
      const cardUi = card.type(card.props);
      const cardContent = named(cardUi, "PrintStatusCardContent");
      assert(findElement(cardContent.type(cardContent.props), ({ props }) =>
        props.children === `모델 버전 ${id}`));
      const assertPreview = (tree) => {
        const holder = named(tree, "PrintModelPreview");
        index = 1000;
        const preview = named(holder.type(holder.props), "ArtworkModelPreview");
        assert(preview);
        assert.equal(preview.props.stlUrl, stlUrl);
        assert.deepEqual(preview.props.scale, scale);
        assert.equal(preview.props.color, color);
      };
      assertPreview(cardUi);
      card.props.onSelect();
      const detail = named(render(), "PrintStatusDetailModal");
      assertPreview(detail.type(detail.props));
    }
    clearPage();
    assert.equal(printRequests.length, 0);
    console.log("PASS MyPage Mock card and detail pass the selected v1/v3 STL, scale and color to the viewer");
    return;
  }
  // Evaluate the page before its first effect, including the initial render on refresh.
  assert(!named(beforeLoad, "CreatedDesignSection"), "API entry exposed Mock design cards");
  assert(!named(beforeLoad, "DesignDetailModal"), "API entry exposed Mock design actions");
  assert(named(beforeLoad, "ApiDesignSection"), "API entry hid the account design list");
  await load();
  const printing = statusCard();
  assert.equal(printing.props.printTask.artworkName, "Task for Bearer token-session-a");
  printing.props.onSelect();
  const detail = named(render(), "PrintStatusDetailModal");
  assert.equal(typeof detail.props.onCancel, "function");

  const poll = async () => {
    assert.equal(intervals.size, 1);
    intervals.values().next().value();
    await load();
  };
  nextReadStatus = 401;
  await poll();
  assert.deepEqual(refreshRequests, [{ method: "POST", authorization: "Bearer refresh-session-a" }]);
  assert.deepEqual(printRequests.map(({ authorization }) => authorization), [
    "Bearer token-session-a", "Bearer token-session-a", "Bearer renewed-session-a",
  ]);
  assert.equal(statusCard().props.printTask.artworkName, "Task for Bearer renewed-session-a");

  const renewedA = storedSession;
  const countBeforeBlockedPoll = printRequests.length;
  storedSession = credentials("session-b");
  await poll();
  assert.equal(printRequests.length, countBeforeBlockedPoll, "A poll must not send the new account's token");
  const blocked = named(render(), "PrintLoadState");
  assert.equal(blocked.props.error, "auth");
  storedSession = renewedA;
  blocked.props.onRetry();
  await load();
  assert.equal(statusCard().props.printTask.artworkName, "Task for Bearer renewed-session-a");

  holdNextRead = true;
  await poll();
  const pendingA = printRequests.at(-1);
  const countBeforeSwitch = printRequests.length;
  storedSession = credentials("session-b");
  assert.equal(auth.apiSessionId, "session-a");
  await poll();
  assert.equal(printRequests.length, countBeforeSwitch, "A poll must not send the new account's token");
  assert.equal(pendingA.signal.aborted, true, "A poll must abort the previous account's request");
  assert.equal(statusCard(), undefined, "The stale view must clear the previous print");
  assert(!named(render(), "PrintStatusDetailModal"));
  assert.equal(intervals.size, 0);

  auth.user = { id: "b", userId: "b", name: "Account B" };
  auth.apiSessionId = "session-b";
  responseStatus = "FAILED";
  assert(!named(render(), "PrintStatusDetailModal"));
  await load();
  const failed = statusCard();
  assert.equal(failed.props.printTask.status, "FAILED");
  assert.equal(failed.props.printTask.artworkName, "Task for Bearer token-session-b");
  assert(findElement(failed.type(failed.props), ({ props }) => props.children === "다시 출력하기"));
  finishRead(Response.json({ id: 7120, artworkName: "Late account A task", status: "PRINTING" }));
  await load();
  assert.equal(statusCard().props.printTask.artworkName, "Task for Bearer token-session-b");
  clearPage();
  holdNextRead = true;
  assert(findElement(render(), ({ type }) => type?.name === "ApiDesignSection" || type === "ApiDesignSection"));
  await load();
  assert.equal(typeof finishRead, "function");
  storedSession = credentials("session-b-new-login");
  finishRead(Response.json({ id: 7120, artworkName: "Old session task", status: "PRINTING" }));
  await load();
  assert.equal(statusCard(), undefined, "A response must check storage even without a subsequent poll");
  assert.equal(intervals.size, 0);

  auth.apiSessionId = storedSession.id;
  auth.isRestoring = true;
  responseStatus = "COMPLETED";
  const countBeforeRestore = printRequests.length;
  render();
  await load();
  assert.equal(printRequests.length, countBeforeRestore);
  auth.isRestoring = false;
  storageUnavailable = true;
  render();
  await load();
  assert.equal(printRequests.length, countBeforeRestore);
  assert.equal(named(render(), "PrintLoadState").props.error, "auth");
  storageUnavailable = false;
  nextReadStatus = 503;
  named(render(), "PrintLoadState").props.onRetry();
  await load();
  assert.equal(named(render(), "PrintLoadState").props.error, "request");
  named(render(), "PrintLoadState").props.onRetry();
  await load();
  assert.equal(statusCard().props.printTask.status, "COMPLETED");
  assert.equal(statusCard().props.printTask.artworkName, "Task for Bearer token-session-b-new-login");

  clearPage();
  responseStatus = "PRINTING";
  render();
  await load();
  assert.equal(statusCard().props.printTask.status, "PRINTING");
  holdNextRead = true;
  await poll();
  const pendingOnUnmount = printRequests.at(-1);
  const countBeforeUnmount = printRequests.length;
  await poll();
  assert.equal(printRequests.length, countBeforeUnmount, "Polls must not overlap");
  clearPage();
  assert.equal(pendingOnUnmount.signal.aborted, true);
  assert.equal(intervals.size, 0);
  assert.equal(timeouts.size, 0);
  finishRead(Response.json({ id: 7121, status: "COMPLETED" }));
  await load();
  assert.equal(mockDesignReads, 0);
  assert(printRequests.every(({ method }) => method === "GET"));
  assert.equal(refreshRequests.length, 1);
  console.log("PASS MyPage session-bound polling, delayed storage events, late responses, token reissue, retry and cleanup; print writes=0");

  // 가짜 시계로 1분 동안의 조회 횟수를 센다. 남은 시간은 조회할 때마다 바뀌는 서버 동작을 흉내 낸다.
  const advanceClock = async (ms) => {
    const end = clock + ms;
    for (;;) {
      const [next] = [...pollAt].sort(([, a], [, b]) => a.at - b.at);
      if (!next || next[1].at > end) break;
      clock = next[1].at;
      next[1].at += next[1].delay;
      intervals.get(next[0])();
      await load();
      render();
    }
    clock = end;
  };
  const readsPerMinute = async (progress) => {
    clearPage();
    clock = 0;
    responseStatus = "PRINTING";
    responseFields = () => ({ progress: progress(), remainingMinutes: 90, estimatedEndTime: new Date(1.8e12 + clock).toISOString() });
    render();
    const before = printRequests.length;
    await load();
    render();
    await advanceClock(59_999);
    return printRequests.length - before;
  };
  const idleReads = await readsPerMinute(() => 40);
  const activeReads = await readsPerMinute(() => Math.floor(clock / 1000));
  console.log("MyPage print GETs in one simulated minute: unchanged progress=" + idleReads + "; progress on every read=" + activeReads);
  assert.equal(idleReads, 8, "Unchanged progress must back off from 3 to 10 seconds");
  assert.equal(activeReads, 20, "Changing progress must keep the 3-second interval");
  let reported = 40;
  await readsPerMinute(() => reported);
  const delay = () => pollAt.values().next().value.delay;
  assert.equal(delay(), 10_000);
  reported = 41;
  for (let second = 0; second < 10 && delay() === 10_000; second++) await advanceClock(1000);
  assert.equal(delay(), 3000, "New progress must return to the 3-second interval");
  await advanceClock(60_000);
  assert.equal(delay(), 10_000);
  setHidden(true);
  setHidden(false);
  await load();
  assert.equal(delay(), 3000, "Returning to the tab must return to the 3-second interval");
  responseFields = () => ({});
  clearPage();
  assert.equal(pollAt.size, 0);
  console.log("PASS MyPage slows unchanged print reads from 3 to 10 seconds and recovers on progress or return");

  // A 30-second hidden window with ten 3-second polling ticks, then return to the same page.
  responseStatus = "PRINTING";
  render();
  await load();
  assert.equal(statusCard().props.printTask.status, "PRINTING");
  assert.equal(intervals.size, 1);
  const previousTick = intervals.values().next().value;
  const hiddenStart = printRequests.length;
  setHidden(true);
  const hiddenTimers = intervals.size;
  for (let tick = 0; tick < 10; tick++) {
    for (const callback of [...intervals.values()]) callback();
    await load();
  }
  const hiddenReads = printRequests.length - hiddenStart;
  const resumeStart = printRequests.length;
  setHidden(false);
  await load();
  const resumeReads = printRequests.length - resumeStart;
  console.log("MyPage visibility fixture: hidden 30s GETs=" + hiddenReads +
    "; hidden interval timers=" + hiddenTimers + "; return GETs=" + resumeReads);
  assert.equal(hiddenReads, 0, "The hidden API print panel must not poll");
  assert.equal(hiddenTimers, 0, "The hidden API print panel must release its periodic timer");
  assert.equal(resumeReads, 1, "Returning to the print panel must refresh immediately");
  assert.equal(intervals.size, 1);

  previousTick();
  await load();
  assert.equal(printRequests.length, resumeStart + 1, "A queued tick from a stopped interval must stay invalid");
  setHidden(false);
  await load();
  assert.equal(printRequests.length, resumeStart + 1, "Repeated visible notifications must not duplicate a read");

  // A delayed GET crossing visibility transitions must settle before the newest foreground refresh.
  holdNextRead = true;
  await poll();
  const delayed = printRequests.at(-1);
  const pendingCount = printRequests.length;
  setHidden(true);
  assert.equal(intervals.size, 0);
  setHidden(false);
  await load();
  setHidden(true);
  setHidden(false);
  await load();
  await poll();
  assert.equal(printRequests.length, pendingCount, "Visibility changes must not overlap an active GET");
  assert.equal(delayed.signal.aborted, false, "Hiding need not cancel a valid read");
  responseStatus = "COMPLETED";
  finishRead(Response.json({ id: 7110, artworkName: "Earlier task snapshot", status: "PRINTING" }));
  await load();
  assert.equal(printRequests.length, pendingCount + 1, "Perform exactly one foreground refresh after the older read settles");
  assert.equal(statusCard().props.printTask.status, "COMPLETED");
  assert.equal(intervals.size, 0, "A terminal print must stop periodic polling");
  setHidden(true);
  setHidden(false);
  await load();
  assert.equal(printRequests.length, pendingCount + 1, "A terminal print must not restart periodic polling on return");
  clearPage();
  assert.equal(visibilityListeners.size, 0);

  // Keep a valid terminal response even when the queued foreground refresh fails.
  responseStatus = "PRINTING";
  render();
  await load();
  assert.equal(statusCard().props.printTask.status, "PRINTING");
  holdNextRead = true;
  await poll();
  setHidden(true);
  setHidden(false);
  await load();
  const beforeFailedRefresh = printRequests.length;
  nextReadStatus = 503;
  finishRead(Response.json({ id: 7110, artworkName: "Last confirmed terminal task", status: "COMPLETED" }));
  await load();
  assert.equal(printRequests.length, beforeFailedRefresh + 1);
  assert.equal(statusCard().props.printTask.status, "COMPLETED");
  assert.equal(statusCard().props.printTask.artworkName, "Last confirmed terminal task");
  assert.equal(intervals.size, 0, "A failed foreground read must not discard a confirmed terminal state");
  responseStatus = "COMPLETED";
  setHidden(false);
  await load();
  assert.equal(printRequests.length, beforeFailedRefresh + 1, "The failed queued refresh must not repeat immediately");
  setHidden(true);
  setHidden(false);
  await load();
  assert.equal(printRequests.length, beforeFailedRefresh + 2, "The next return must recover a failed queued refresh");
  assert.equal(statusCard().props.printTask.status, "COMPLETED");
  assert.equal(intervals.size, 0);
  setHidden(true);
  setHidden(false);
  await load();
  assert.equal(printRequests.length, beforeFailedRefresh + 2, "The successful terminal refresh must discharge the obligation");
  clearPage();

  // An active polling session can receive a terminal snapshot while its tab is hidden.
  const completeWhileHidden = async () => {
    clearPage();
    responseStatus = "PRINTING";
    render();
    await load();
    assert.equal(statusCard().props.printTask.status, "PRINTING");
    holdNextRead = true;
    await poll();
    setHidden(true);
    assert.equal(intervals.size, 0);
    finishRead(Response.json({ id: 7110, artworkName: "Completed while hidden", status: "COMPLETED" }));
    await load();
    assert.equal(statusCard().props.printTask.status, "COMPLETED");
    assert.equal(intervals.size, 0);
  };
  for (const returnedStatus of ["PRINTING", "COMPLETED"]) {
    await completeWhileHidden();
    responseStatus = returnedStatus;
    const beforeReturn = printRequests.length;
    setHidden(false);
    await load();
    console.log("MyPage hidden completion fixture: return GETs=" + (printRequests.length - beforeReturn) +
      "; expected status=" + returnedStatus + "; visible status=" + statusCard().props.printTask.status);
    assert.equal(printRequests.length, beforeReturn + 1, "A suspended active poll must refresh on return even after hidden completion");
    assert.equal(statusCard().props.printTask.status, returnedStatus);
    assert.equal(intervals.size, returnedStatus === "PRINTING" ? 1 : 0);
    setHidden(false);
    await load();
    assert.equal(printRequests.length, beforeReturn + 1, "A repeated visible notification cannot repeat the refresh");
    if (returnedStatus === "COMPLETED") {
      setHidden(true);
      setHidden(false);
      await load();
      assert.equal(printRequests.length, beforeReturn + 1, "A confirmed foreground terminal state does not need periodic reads");
    }
  }

  // If the return read itself spans another hide/return, the latest resume still owns a read.
  await completeWhileHidden();
  holdNextRead = true;
  const beforeDelayedReturn = printRequests.length;
  setHidden(false);
  await load();
  assert.equal(printRequests.length, beforeDelayedReturn + 1);
  setHidden(true);
  setHidden(false);
  await load();
  assert.equal(printRequests.length, beforeDelayedReturn + 1, "Returning twice must not overlap a pending return read");
  setHidden(true);
  finishRead(Response.json({ id: 7110, artworkName: "Completed during another hidden window", status: "COMPLETED" }));
  await load();
  assert.equal(printRequests.length, beforeDelayedReturn + 1, "A queued resume must not read while hidden");
  assert.equal(statusCard().props.printTask.status, "COMPLETED");
  responseStatus = "PRINTING";
  setHidden(false);
  await load();
  assert.equal(printRequests.length, beforeDelayedReturn + 2);
  assert.equal(statusCard().props.printTask.status, "PRINTING");
  assert.equal(intervals.size, 1);

  await completeWhileHidden();
  responseStatus = "PRINTING";
  const beforeReturnFailure = printRequests.length;
  for (const [index, failure] of [503, "network", 503].entries()) {
    nextReadStatus = failure;
    setHidden(false);
    await load();
    console.log("MyPage failed resume fixture: attempt=" + (index + 1) +
      "; GETs=" + (printRequests.length - beforeReturnFailure));
    assert.equal(printRequests.length, beforeReturnFailure + index + 1, "Each new return must attempt the unsatisfied refresh once");
    assert.equal(statusCard().props.printTask.status, "COMPLETED", "Retain the last valid terminal result if returning fails");
    assert.equal(intervals.size, 0);
    setHidden(false);
    render();
    for (let tick = 0; tick < 10; tick++) {
      for (const callback of [...intervals.values()]) callback();
      await load();
    }
    assert.equal(printRequests.length, beforeReturnFailure + index + 1, "Do not retry a terminal read indefinitely within a foreground window");
    setHidden(true);
    assert.equal(intervals.size, 0);
    await load();
    assert.equal(printRequests.length, beforeReturnFailure + index + 1);
  }
  setHidden(false);
  await load();
  assert.equal(printRequests.length, beforeReturnFailure + 4, "A later return must recover after transient failures");
  assert.equal(statusCard().props.printTask.status, "PRINTING");
  assert.equal(intervals.size, 1);
  responseStatus = "COMPLETED";
  await poll();
  // The successful terminal response has settled, even before React commits its UI.
  const beforeTerminalReturn = printRequests.length;
  setHidden(true);
  setHidden(false);
  await load();
  assert.equal(printRequests.length, beforeTerminalReturn, "A successful terminal response must stop fresh reads even before the status effect reruns");
  assert.equal(statusCard().props.printTask.status, "COMPLETED");
  assert.equal(intervals.size, 0);

  // A new return queued during an older failing refresh still requires its own GET.
  await completeWhileHidden();
  holdNextRead = true;
  const beforeOlderFailure = printRequests.length;
  setHidden(false);
  await load();
  setHidden(true);
  setHidden(false);
  await load();
  assert.equal(printRequests.length, beforeOlderFailure + 1);
  responseStatus = "COMPLETED";
  finishRead(new Response(null, { status: 503 }));
  await load();
  assert.equal(printRequests.length, beforeOlderFailure + 2, "An older failed GET cannot erase a newer foreground obligation");
  assert.equal(statusCard().props.printTask.status, "COMPLETED");
  assert.equal(intervals.size, 0);
  setHidden(true);
  setHidden(false);
  await load();
  assert.equal(printRequests.length, beforeOlderFailure + 2, "A successful latest terminal read discharges the obligation");

  // A failed return that settles while hidden waits for the actual return.
  await completeWhileHidden();
  holdNextRead = true;
  const beforeHiddenFailure = printRequests.length;
  setHidden(false);
  await load();
  setHidden(true);
  finishRead(new Response(null, { status: 503 }));
  await load();
  assert.equal(printRequests.length, beforeHiddenFailure + 1);
  assert.equal(intervals.size, 0);
  responseStatus = "PRINTING";
  setHidden(false);
  await load();
  assert.equal(printRequests.length, beforeHiddenFailure + 2);
  assert.equal(statusCard().props.printTask.status, "PRINTING");
  assert.equal(intervals.size, 1);

  // Re-establishing the same authenticated mount must retain its active polling policy
  // until a replacement snapshot arrives, even if the first read fails.
  auth.isRestoring = true;
  render();
  await load();
  assert.equal(intervals.size, 0);
  assert.equal(visibilityListeners.size, 0);
  const beforeReestablishedScope = printRequests.length;
  auth.isRestoring = false;
  nextReadStatus = 503;
  render();
  await load();
  assert.equal(printRequests.length, beforeReestablishedScope + 1);
  assert.equal(statusCard().props.printTask.status, "PRINTING");
  assert.equal(intervals.size, 1);

  // For a still-active print, the existing interval can satisfy a failed resume.
  nextReadStatus = 503;
  setHidden(true);
  setHidden(false);
  await load();
  assert.equal(statusCard().props.printTask.status, "PRINTING");
  assert.equal(intervals.size, 1);
  responseStatus = "COMPLETED";
  await poll();
  assert.equal(statusCard().props.printTask.status, "COMPLETED");
  const afterPeriodicRecovery = printRequests.length;
  setHidden(true);
  setHidden(false);
  await load();
  assert.equal(printRequests.length, afterPeriodicRecovery);

  // An authorization denial is not an automatic transient-recovery retry.
  await completeWhileHidden();
  const beforeForbiddenReturn = printRequests.length;
  const beforeForbiddenRefresh = refreshRequests.length;
  nextReadStatus = 403;
  setHidden(false);
  await load();
  assert.equal(printRequests.length, beforeForbiddenReturn + 1);
  assert.equal(statusCard().props.printTask.status, "COMPLETED");
  assert.equal(refreshRequests.length, beforeForbiddenRefresh);
  assert.equal(intervals.size, 0);
  setHidden(true);
  setHidden(false);
  await load();
  assert.equal(printRequests.length, beforeForbiddenReturn + 1, "A denied terminal task keeps the existing no-retry policy");

  // An obligation retained after a failed return belongs only to its original session.
  await completeWhileHidden();
  nextReadStatus = 503;
  setHidden(false);
  await load();
  assert.equal(statusCard().props.printTask.status, "COMPLETED");
  const beforeFailedSessionChange = printRequests.length;
  setHidden(true);
  storedSession = credentials("failed-resume-replacement");
  auth.apiSessionId = storedSession.id;
  responseStatus = "COMPLETED";
  render();
  await load();
  assert.equal(printRequests.length, beforeFailedSessionChange + 1);
  assert.equal(statusCard().props.printTask.artworkName, "Task for Bearer token-failed-resume-replacement");
  setHidden(false);
  await load();
  assert.equal(printRequests.length, beforeFailedSessionChange + 1, "A failed resume must not transfer to a replacement session");

  await completeWhileHidden();
  nextReadStatus = 503;
  setHidden(false);
  await load();
  assert.equal(statusCard().props.printTask.status, "COMPLETED");
  const beforeFailedUnmount = printRequests.length;
  clearPage();
  assert.equal(visibilityListeners.size, 0);
  assert.equal(intervals.size, 0);
  setHidden(true);
  setHidden(false);
  await load();
  assert.equal(printRequests.length, beforeFailedUnmount, "A failed resume must not survive unmount");

  // A suspended read obligation is scoped to the authenticated mount.
  await completeWhileHidden();
  const beforeHiddenSessionChange = printRequests.length;
  storedSession = credentials("hidden-replacement-session");
  setHidden(false);
  await load();
  assert.equal(printRequests.length, beforeHiddenSessionChange, "A stale suspended session must not send the replacement token");
  assert.equal(named(render(), "PrintLoadState").props.error, "auth");
  auth.apiSessionId = storedSession.id;
  responseStatus = "PRINTING";
  render();
  await load();
  assert.equal(printRequests.length, beforeHiddenSessionChange + 1, "The replacement session has only its normal initial read");
  assert.equal(statusCard().props.printTask.status, "PRINTING");

  await completeWhileHidden();
  const beforeHiddenUnmount = printRequests.length;
  clearPage();
  assert.equal(visibilityListeners.size, 0);
  assert.equal(intervals.size, 0);
  setHidden(false);
  await load();
  assert.equal(printRequests.length, beforeHiddenUnmount, "A suspended terminal result must not refresh after unmount");
  console.log("PASS MyPage hidden completion, foreground status changes, repeated visibility, failures and scope cleanup");

  // An initial hidden render still obtains its first status, then waits for the viewport to return.
  responseStatus = "PRINTING";
  setHidden(true);
  render();
  const initialHiddenCount = printRequests.length;
  await load();
  assert.equal(printRequests.length, initialHiddenCount + 1);
  assert.equal(statusCard().props.printTask.status, "PRINTING");
  assert.equal(intervals.size, 0);
  setHidden(false);
  await load();
  assert.equal(printRequests.length, initialHiddenCount + 2);
  assert.equal(intervals.size, 1);

  // Returning while the storage event is delayed must not send the replacement account's token.
  holdNextRead = true;
  await poll();
  const replaced = printRequests.at(-1);
  const replacedCount = printRequests.length;
  setHidden(true);
  storedSession = credentials("replacement-session");
  setHidden(false);
  await load();
  assert.equal(printRequests.length, replacedCount);
  assert.equal(replaced.signal.aborted, true);
  assert.equal(named(render(), "PrintLoadState").props.error, "auth");
  finishRead(Response.json({ id: 999, status: "PRINTING", artworkName: "Stale account task" }));
  await load();
  assert.equal(statusCard(), undefined);
  assert.equal(intervals.size, 0);

  auth.apiSessionId = storedSession.id;
  render();
  await load();
  assert.equal(statusCard().props.printTask.status, "PRINTING");
  holdNextRead = true;
  await poll();
  setHidden(true);
  setHidden(false);
  await load();
  const beforeUnmount = printRequests.length;
  const delayedUnmount = printRequests.at(-1);
  clearPage();
  assert.equal(delayedUnmount.signal.aborted, true);
  assert.equal(visibilityListeners.size, 0);
  assert.equal(intervals.size, 0);
  finishRead(Response.json({ id: 999, status: "PRINTING" }));
  setHidden(true);
  setHidden(false);
  await load();
  assert.equal(printRequests.length, beforeUnmount, "A queued visibility refresh must not survive unmount");
  assert.equal(timeouts.size, 0);
  assert(printRequests.every(({ method }) => method === "GET"));
  console.log("PASS API MyPage visibility polling, delayed reads, terminal states, session change and cleanup; print writes=0");
}

async function verifyApiMutationSafety() {
  const mutations = [];
  const { print, mock, window } = await loadPrintRuntime({
    baseUrl: "https://blocked-print.invalid",
    fetchImpl: async (url, options) => {
      mutations.push(options.method + " " + new URL(url).pathname + (options.body ? " " + options.body : ""));
      return options.method === "DELETE"
        ? new Response(null, { status: 204 })
        : Response.json({ id: 7110, status: "PRINTING" }, { status: 201 });
    },
  });
  window.location.search = "?mockPrintStatus=PRINTING";
  window.localStorage.getItem = (key) => key === "piston-access-token" ? "fixture-access-token" : null;
  mock.resetMockData("EMPTY");
  const results = await Promise.allSettled([
    print.createPrintTask("Fixture", {
      id: "v3", stlUrl: "/pencil-holder.stl", scale: [1.15, 1.05, 1.15],
      color: "#5a7bff", colorMode: "color",
    }),
    print.retryPrintTask({ id: 7110, artworkName: "Fixture" }),
    print.cancelPrintTask(7110),
  ]);
  const meshyPrint = await print.createPrintTask("Meshy fixture", undefined, { meshyTaskId: "task-1" });
  assert.deepEqual(mutations.sort(), [
    'DELETE /api/prints/7110',
    'POST /api/prints {"artworkName":"Fixture"}',
    'POST /api/prints {"artworkName":"Meshy fixture","meshyTaskId":"task-1"}',
    'POST /api/prints/7110/retry',
  ]);
  assert.equal(results[0].status, "fulfilled");
  assert.equal(results[0].value.id, 7110);
  assert.equal(meshyPrint.id, 7110);
  assert.equal(results[1].status, "fulfilled");
  assert.equal(results[1].value.id, 7110);
  assert.deepEqual(results[2], { status: "fulfilled", value: null });
  assert.equal(await mock.fetchMockPrintStatus(), null);
  console.log("PASS print adapter sends create, cancel and retry to the API without touching Mock state");
}

// 출력 옵션(slot·sizeMm·support)이 요청 바디에 들어가는 규칙을 가짜 fetch로만 확인한다. 실제 네트워크 요청은 없다.
async function verifyApiPrintOptionBody() {
  const bodies = [];
  const { print, mock, window } = await loadPrintRuntime({
    baseUrl: "https://print-options.invalid",
    fetchImpl: async (url, options) => {
      assert.equal(options.method, "POST");
      assert.equal(new URL(url).pathname, "/api/prints");
      bodies.push(JSON.parse(options.body));
      return Response.json({ id: 7110, status: "PRINTING" }, { status: 201 });
    },
  });
  window.localStorage.getItem = (key) => key === "piston-access-token" ? "fixture-access-token" : null;
  mock.resetMockData("EMPTY");
  const send = async (target) => {
    await print.createPrintTask("Options fixture", undefined, { meshyTaskId: "task-1", ...target });
    return bodies.at(-1);
  };

  const single = await send({ colorMode: "single", slot: 2, sizeMm: 50, support: true });
  assert.equal(single.slot, 2);
  assert.equal(single.sizeMm, 50);
  assert.equal(single.support, true);

  const multi = await send({ colorMode: "multi", slot: 2 });
  assert(!("slot" in multi), "multi-color requests must not carry slot");

  for (const support of [false, undefined]) {
    assert(!("support" in await send({ colorMode: "single", slot: 1, support })), "support is omitted unless true");
  }
  assert(!("sizeMm" in await send({ colorMode: "single", slot: 1 })), "sizeMm is omitted when not given");

  const tuned = await send({ colorMode: "single", settings: { layerHeight: 0.12, nozzleTemp: 205, brim: "none" } });
  assert.deepEqual(tuned.settings, { layerHeight: 0.12, nozzleTemp: 205, brim: "none" });
  assert(!("settings" in await send({ colorMode: "single", settings: {} })), "empty settings are omitted");

  assert.equal(bodies.length, 7);
  assert(bodies.every((body) => !("userId" in body)), "requests must not carry userId");
  console.log("PASS print request body carries slot/sizeMm/support/settings only when applicable and never userId; fake fetch, real HTTP=0");
}

// 출력 전 예상 시간: 계산을 시작하고 끝날 때까지 다시 확인하는 흐름을 가짜 fetch로만 확인한다.
async function verifyApiPrintEstimate() {
  const requests = [];
  let polls = 0;
  const { print, mock, window } = await loadPrintRuntime({
    baseUrl: "https://print-estimate.invalid",
    fetchImpl: async (url, options) => {
      const { pathname } = new URL(url);
      requests.push({ method: options.method, pathname, body: options.body && JSON.parse(options.body) });
      if (options.method === "POST") return Response.json({ id: "e-1", status: "pending" }, { status: 201 });
      polls += 1;
      return Response.json(polls < 2 ? { id: "e-1", status: "pending" } : { id: "e-1", status: "done", estimatedSeconds: 13238, filamentGrams: 45.5 });
    },
  });
  window.localStorage.getItem = (key) => key === "piston-access-token" ? "fixture-access-token" : null;
  mock.resetMockData("EMPTY");

  const result = await print.estimatePrint(
    { meshyTaskId: "task-1", colorMode: "single", sizeMm: 140, support: false, settings: {} },
    { intervalMs: 1 },
  );
  const { status, estimatedSeconds, filamentGrams } = result;
  assert.deepEqual({ status, estimatedSeconds, filamentGrams }, { status: "done", estimatedSeconds: 13238, filamentGrams: 45.5 });
  assert.equal(requests[0].pathname, "/api/prints/estimate");
  assert.deepEqual(requests[0].body, { meshyTaskId: "task-1", colorMode: "single", sizeMm: 140 }, "false support and empty settings are omitted");
  assert.deepEqual(requests.slice(1).map(({ method, pathname }) => method + " " + pathname), ["GET /api/prints/estimate/e-1", "GET /api/prints/estimate/e-1"]);

  assert.equal(print.formatPrintDuration(13238), "3시간 41분");
  assert.equal(print.formatPrintDuration(231434), "2일 16시간 17분");
  assert.equal(print.formatPrintDuration(1500), "25분");
  assert.equal(print.formatPrintDuration(20), "1분 미만");
  console.log("PASS print estimate starts once, polls until done and formats the duration; fake fetch, real HTTP=0");
}

// 색 또렷하게: 미리보기 쿼리와 출력·예상 시간 settings에 같은 값이 실린다.
async function verifyVividColors() {
  const requests = [];
  const { print, colorPreview, mock, window } = await loadPrintRuntime({
    baseUrl: "https://print-vivid.invalid",
    fetchImpl: async (url, options) => {
      const { pathname, search } = new URL(url);
      requests.push({ method: options.method, pathname, search, body: options.body && JSON.parse(options.body) });
      if (pathname === "/api/prints/color-preview") return Response.json({ palette: [{ slot: 2, color: "#1714B0" }], labels: "AA==" });
      return Response.json({ id: "e-1", status: "done", estimatedSeconds: 60, filamentGrams: 1 }, { status: 201 });
    },
  });
  window.localStorage.getItem = (key) => key === "piston-access-token" ? "fixture-access-token" : null;
  mock.resetMockData("EMPTY");

  await colorPreview.getColorPreview({ meshyTaskId: "task-1" });
  const preview = await colorPreview.getColorPreview({ artworkId: "2" }, undefined, true);
  assert.deepEqual(Array.from(preview.labels), [0]);
  assert.deepEqual(requests.map(({ search }) => search), ["?meshyTaskId=task-1", "?artworkId=2&vividColors=true"]);

  await print.estimatePrint({ artworkId: "2", colorMode: "multi", sizeMm: 80, settings: { vividColors: true } }, { intervalMs: 1 });
  assert.deepEqual(requests[2].body, { artworkId: "2", colorMode: "multi", sizeMm: 80, settings: { vividColors: true } });
  console.log("PASS vivid colors reach the color preview query and print settings; fake fetch, real HTTP=0");
}

// 서버가 프린터에 닿지 못하면(printerReachable=false) 마이페이지가 멈춘 값이라고 안내하는 규칙.
async function verifyPrinterDisconnectedText() {
  const { print } = await loadPrintRuntime({ baseUrl: "https://print-offline.invalid", fetchImpl: () => assert.fail("no fetch") });
  const now = Date.parse("2026-12-23T09:00:00Z");
  const text = (task) => print.getPrinterDisconnectedText(task, now);
  assert.match(text({ status: "PRINTING", printerReachable: false, syncedAt: "2026-12-23T08:48:00Z" }), /12분 전 상태/);
  assert.match(text({ status: "PRINTING", printerReachable: false }), /마지막으로 받은 상태/);
  assert.equal(text({ status: "PRINTING", printerReachable: true, syncedAt: "2026-12-23T08:59:00Z" }), null);
  assert.equal(text({ status: "PRINTING", printerReachable: null }), null, "not sent to the printer yet");
  assert.equal(text({ status: "COMPLETED", printerReachable: false }), null);
  console.log("PASS mypage explains a frozen print only when the server could not reach the printer");
}

// 출력 확인창 세부 설정 입력을 서버 형식으로 바꾸는 규칙. 범위는 서버 DTO와 같아야 한다.
async function verifyPrintSettingsDraft() {
  const path = "src/features/print-artwork/ui/print-settings-fields.tsx";
  const source = ts.transpileModule(await readFile(resolve(ROOT_DIR, path), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    fileName: path,
  }).outputText;
  const loaded = { exports: {} };
  new Script("(function(require, module, exports) {\n" + source + "\n})", { filename: path })
    .runInContext(createContext({}))((name) => name === "@/shared/i18n" ? i18n : {}, loaded, loaded.exports);
  // vm 안에서 만든 객체는 프로토타입이 달라 이쪽 객체로 복사해 비교한다.
  const toPrintSettings = (draft) => {
    const settings = loaded.exports.toPrintSettings(draft);
    return settings && { ...settings };
  };

  assert.deepEqual(toPrintSettings({}), {});
  assert.deepEqual(toPrintSettings({ layerHeight: " ", infillPattern: undefined, ironing: false }), {});
  assert.deepEqual(
    toPrintSettings({ layerHeight: "0.12", infillDensity: "40", nozzleTemp: "205", bedTemp: "60", infillPattern: "gyroid", brim: "none", supportType: "normal", ironing: true }),
    { layerHeight: 0.12, infillDensity: 40, nozzleTemp: 205, bedTemp: 60, infillPattern: "gyroid", brim: "none", supportType: "normal", ironing: true },
  );
  for (const bad of [{ layerHeight: "0.5" }, { layerHeight: "0.125" }, { infillDensity: "101" }, { wallLoops: "0" }, { nozzleTemp: "250" }, { bedTemp: "1e2" }, { topLayers: "2.5" }, { bedTemp: "abc" }]) {
    assert.equal(toPrintSettings(bad), null, JSON.stringify(bad));
  }
  console.log("PASS print settings draft keeps blanks as server defaults and rejects values outside the server range");
}

// 재출력 어댑터를 가짜 fetch로만 확인한다. 실제 네트워크 요청은 없다.
async function verifyApiRetryAdapter() {
  const sent = [];
  let respond;
  const { print, api, mock, window } = await loadPrintRuntime({
    baseUrl: "https://print-retry.invalid",
    fetchImpl: async (url, options) => {
      sent.push({ method: options.method, path: new URL(url).pathname, body: options.body, type: options.headers.get("Content-Type") });
      return respond();
    },
  });
  window.localStorage.getItem = (key) => key === "piston-access-token" ? "fixture-access-token" : null;
  mock.resetMockData("EMPTY");
  const failed = { id: 7110, artworkName: "Retry fixture", status: "FAILED" };

  respond = () => Response.json({ id: "7111", artworkName: "Retry fixture", status: "PRINTING" }, { status: 201 });
  const next = await print.retryPrintTask(failed);
  assert.deepEqual(sent, [{ method: "POST", path: "/api/prints/7110/retry", body: undefined, type: null }]);
  assert.equal(next.id, 7111, "The response must be normalized to a PrintTask");
  assert.equal(next.artworkName, "Retry fixture");
  assert.equal(next.status, "PRINTING");

  for (const [status, message] of [[409, "이미 출력 중인 작업입니다."], [503, "프린터에 연결할 수 없습니다."], [404, "출력 작업을 찾을 수 없습니다."]]) {
    const before = sent.length;
    respond = () => Response.json({ message }, { status });
    await assert.rejects(() => print.retryPrintTask(failed), (error) =>
      error instanceof api.ApiError && error.status === status && error.data.message === message);
    assert.equal(sent.length, before + 1, "A rejected retry must not be repeated");
  }
  respond = () => Response.json({ jobId: 1 }, { status: 201 });
  await assert.rejects(() => print.retryPrintTask(failed), /응답 형식/);
  assert.equal(await mock.fetchMockPrintStatus(), null, "API retry must not touch Mock state");
  console.log("PASS retry adapter sends one bodyless POST by ID, normalizes the task and propagates 404/409/503; fake fetch, real HTTP=0");
}

// 실제 마이페이지와 확인 모달 컴포넌트를 VM에서 실행해 재출력 흐름을 확인한다. 브라우저 렌더링은 아니다.
async function verifyApiRetryFlow() {
  const jsx = (type, props, key) => ({ type, props, key });
  let listModels = () => assert.fail("Unexpected model list request");
  let readArtwork = () => assert.fail("Unexpected artwork request");
  const stores = Object.fromEntries(["page", "modal", "bed", "preview"].map((name) => [name, { hooks: [], effects: new Map() }]));
  let store;
  let index = 0;
  const changed = (deps, previous) => !previous || deps.some((dep, i) => dep !== previous.deps[i]);
  const react = {
    Suspense: "Suspense",
    useId: () => "retry-dialog",
    useState(initial) {
      const { hooks } = store;
      const slot = index++;
      if (!(slot in hooks)) hooks[slot] = typeof initial === "function" ? initial() : initial;
      return [hooks[slot], (next) => { hooks[slot] = typeof next === "function" ? next(hooks[slot]) : next; }];
    },
    useRef(initial) { return store.hooks[index++] ??= { current: initial }; },
    useCallback(fn, deps) {
      const slot = index++;
      if (changed(deps, store.hooks[slot])) store.hooks[slot] = { fn, deps };
      return store.hooks[slot].fn;
    },
    useEffect(setup, deps) {
      const slot = index++;
      const previous = store.effects.get(slot);
      if (changed(deps, previous)) store.effects.set(slot, { deps, cleanup: previous?.cleanup, setup });
    },
  };
  const run = (name, element) => {
    store = stores[name];
    index = 0;
    const tree = element.type(element.props);
    for (const effect of store.effects.values()) {
      if (!effect.setup) continue;
      effect.cleanup?.();
      effect.cleanup = effect.setup();
      delete effect.setup;
    }
    return tree;
  };
  const unmount = (name) => {
    for (const effect of stores[name].effects.values()) effect.cleanup?.();
    stores[name] = { hooks: [], effects: new Map() };
  };

  const auth = { user: { id: "a", userId: "a", name: "A" }, apiSessionId: "session-a", isLoggedIn: true, isRestoring: false };
  const credentials = (id) => ({ id, accessToken: "token-" + id, refreshToken: "refresh-" + id });
  let storedSession = credentials("session-a");
  let current = { id: 7110, artworkName: "Retry fixture", status: "FAILED" };
  const posts = [];
  const resultReads = [];
  let finishedPrint = null;
  let reads = 0;
  const timeouts = new Map();
  const intervals = new Map();
  const cancels = [];
  let failReads = false;
  const document = { body: { style: {} }, hidden: false, addEventListener() {}, removeEventListener() {} };
  const runtime = await loadPrintRuntime({
    baseUrl: "https://mypage-retry.invalid",
    fetchImpl: async (url, options) => {
      const { pathname } = new URL(url);
      if (options.method === "POST") {
        return new Promise((resolve, reject) => {
          posts.push({ pathname, body: options.body, authorization: options.headers.get("Authorization"), resolve, reject });
        });
      }
      if (options.method === "DELETE") {
        return new Promise((resolve) => { cancels.push({ pathname, resolve }); });
      }
      assert.equal(options.method, "GET");
      if (pathname === "/api/prints/current") {
        reads += 1;
        if (failReads) return new Response(null, { status: 503 });
        return Response.json(current);
      }
      if (pathname !== "/api/prints/7111") {
        resultReads.push(pathname);
        return finishedPrint ? Response.json(finishedPrint) : new Response(null, { status: 404 });
      }
      return Response.json({ id: 7111, status: "FAILED", failureReason: "노즐 막힘", stoppedAt: null });
    },
    ui: {
      document,
      timers: {
        setTimeout(callback) { const id = Symbol(); timeouts.set(id, callback); return id; },
        clearTimeout(id) { timeouts.delete(id); },
        setInterval(callback) { const id = Symbol(); intervals.set(id, callback); return id; },
        clearInterval(id) { intervals.delete(id); },
      },
      stubs: {
        react,
        "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "fragment" },
        "next/navigation": { useRouter: () => ({}), useSearchParams: () => new URLSearchParams() },
        "next/link": { default: "Link" },
        "lucide-react": { CircleUserRound: "CircleUserRound", Box: "Box" },
        "@/entities/session": { useAuth: () => auth },
        "@/features/stl-viewer": { ArtworkModelPreview: "ArtworkModelPreview" },
        "@/features/printer-webcam": { PrinterWebcam: "PrinterWebcam" },
        "@/features/generate-3d-model": { listMeshyModels: async () => listModels() },
        "@/entities/artwork": { getArtwork: async (id) => readArtwork(id) },
        "next/image": { default: "Image" },
        "@/shared/ui/demo-notice": { DemoNotice: "DemoNotice" },
        "@/shared/ui/use-native-dialog": { useNativeDialog: () => ({ dialogRef: { current: null }, onCancel() {} }) },
        "@/widgets/header": { Header: "Header" },
        "./design-detail-modal": { DesignDetailModal: "DesignDetailModal" },
        "./delete-account-modal": { DeleteAccountModal: "DeleteAccountModal" },
        "./api-design-section": { ApiDesignSection: "ApiDesignSection" },
        "./print-finish-notice": { PrintFinishNoticeBanner: "PrintFinishNoticeBanner" },
        "./print-retry-confirm-modal": { PrintRetryConfirmModal: "PrintRetryConfirmModal" },
        "./printer-management-page": { ApiPrinterManagementPage: "ApiPrinterManagementPage" },
      },
    },
  });
  runtime.window.localStorage.getItem = (key) => key === "piston-api-session" ? JSON.stringify(storedSession) : null;

  const render = () => {
    const content = runtime.MyPage().props.children;
    return run("page", findElement(content.type(), ({ type }) => type.name === "MyProfilePage"));
  };
  const settle = async () => {
    for (const [id, callback] of timeouts) { timeouts.delete(id); callback(); }
    for (let turn = 0; turn < 3; turn++) await new Promise((resolve) => setImmediate(resolve));
  };
  const named = (tree, name) => findElement(tree, ({ type }) => type === name || type.name === name);
  const retryButton = (tree) => findElement(tree, ({ type, props }) => type === "button" && props.children === "다시 출력하기");
  const card = () => named(render(), "PrintStatusSection");
  const cardRetry = () => { const element = card(); return retryButton(element.type(element.props)); };
  const modal = () => {
    const element = named(render(), "PrintRetryApiModal");
    if (element) return run("modal", element);
    unmount("modal");
    return undefined;
  };
  const buttons = (tree) => {
    const row = findElement(tree, ({ props }) => Array.isArray(props.children) && props.children.length === 2 &&
      props.children.every((child) => child?.type === "button"));
    return row.props.children;
  };
  const alert = (tree) => findElement(tree, ({ props }) => props.role === "alert")?.props.children;
  const reject = (status, message) => posts.at(-1).resolve(Response.json({ message }, { status }));

  // 카드와 상세 창은 썸네일을 먼저 보여주고, STL은 버튼을 누를 때만 뷰어에 넘긴다.
  async function verifyThumbnailFirst() {
    const modelUrl = "https://files.invalid/models/a.stl";
    const lookups = [];
    listModels = () => { lookups.push("models"); return [{ taskId: "other", thumbnailUrl: "other.png" }, { taskId: "m1", thumbnailUrl: "m1.png" }, { taskId: "m2" }]; };
    readArtwork = (id) => {
      lookups.push("artwork:" + id);
      if (id === "gone") throw new Error("Fixture 404");
      return { thumbnailUrl: "feed.png" };
    };
    const open = async (task) => {
      for (const name of ["modal", "preview", "page"]) unmount(name);
      lookups.length = 0;
      current = { id: 7140, artworkName: "Preview fixture", modelUrl, ...task };
      render();
      await settle();
      render();
      await settle();
    };
    const cardPreview = () => { const element = card(); return named(element.type(element.props), "PrintModelPreview"); };
    const view = (element) => {
      const tree = run("preview", element);
      return {
        image: named(tree, "Image"), icon: named(tree, "Box"), viewer: named(tree, "ArtworkModelPreview"),
        button: findElement(tree, ({ type }) => type === "button"),
      };
    };
    for (const [requestOptions, image, lookup] of [
      [{ meshyTaskId: "m1" }, "m1.png", ["models"]],
      [{ artworkId: "w1" }, "feed.png", ["artwork:w1"]],
      [{ meshyTaskId: "m2" }, undefined, ["models"]],
      [{ meshyTaskId: "missing" }, undefined, ["models"]],
      [{ artworkId: "gone" }, undefined, ["artwork:gone"]],
      [{}, undefined, []],
      [null, undefined, []],
    ]) {
      await open({ status: "COMPLETED", requestOptions });
      const label = JSON.stringify(requestOptions);
      const preview = view(cardPreview());
      assert.equal(preview.viewer, undefined, label + " must not load the STL by itself");
      assert.equal(preview.image?.props.src, image, label);
      assert.equal(Boolean(preview.icon), !image, label);
      assert.deepEqual(lookups, lookup, label);
      if (image) {
        preview.image.props.onError();
        const broken = view(cardPreview());
        assert(broken.icon && !broken.image && !broken.viewer, "A broken thumbnail must not load the STL");
      }
      view(cardPreview()).button.props.onClick();
      const loaded = view(cardPreview());
      assert.equal(loaded.viewer.props.stlUrl, modelUrl);
      assert.equal(loaded.viewer.props.static, true);
      assert.equal(loaded.button, undefined);

      unmount("preview");
      card().props.onSelect();
      const dialog = named(detail(), "PrintModelPreview");
      assert.equal(view(dialog).viewer, undefined, "The detail dialog must not load the STL by itself");
      assert.equal(view(dialog).image?.props.src, image);
      view(dialog).button.props.onClick();
      assert.equal(view(dialog).viewer.props.stlUrl, modelUrl);
      assert.equal(view(dialog).viewer.props.static, false);
      assert.deepEqual(lookups, lookup, "The dialog must reuse the thumbnail found for the card");
    }
    await open({ status: "COMPLETED", modelUrl: null, requestOptions: { meshyTaskId: "m1" } });
    assert.equal(view(cardPreview()).button, undefined, "Without a model file there is nothing to open in 3D");
    await open({ status: "PRINTING", requestOptions: { meshyTaskId: "m1" } });
    assert.equal(cardPreview(), undefined);
    assert.deepEqual(lookups, [], "The camera view needs no thumbnail");
    for (const name of ["modal", "preview", "page"]) unmount(name);
    listModels = () => assert.fail("Unexpected model list request");
    console.log("PASS MyPage shows a thumbnail or an icon first and loads the STL only on request; fake fetch, real HTTP=0");
  }

  // 끝난 출력 카드와 끝난 뒤 안내에서 출력물을 치웠다고 알리는 흐름. 요청은 가짜 fetch로만 받는다.
  async function verifyBedCleared() {
    const bedElement = (tree) => named(tree, "BedClearedButton");
    const cardBed = () => { const element = card(); return bedElement(element.type(element.props)); };
    for (const [status, visible] of [["PRINTING", false], ["COMPLETED", true], ["FAILED", true], ["CANCELLED", true]]) {
      unmount("page");
      current = { id: 7130, artworkName: "Bed fixture", status, waitingReason: "BED_NOT_CLEARED" };
      render();
      await settle();
      assert.equal(Boolean(cardBed()), visible, status + " bed-cleared visibility");
    }
    const banner = runtime.PrintFinishNoticeBanner({
      notice: { printTaskId: 7131, artworkName: "Bed fixture", status: "COMPLETED" }, onDismiss() {},
    });
    assert.equal(bedElement(banner).props.printTaskId, 7131, "The finish notice must offer the same confirmation");

    const view = () => run("bed", bedElement(banner));
    const bedButton = () => findElement(view(), ({ type }) => type === "button");
    const send = async (respond) => {
      const count = posts.length;
      const { onClick } = bedButton().props;
      onClick();
      onClick();
      await settle();
      assert.equal(posts.length, count + 1, "Consecutive clicks must send one request");
      assert.equal(posts.at(-1).pathname, "/api/prints/7131/bed-cleared");
      assert.equal(posts.at(-1).body, undefined);
      assert.equal(bedButton().props.disabled, true);
      respond(posts.at(-1));
      await settle();
    };
    const fallback = "출력물을 치웠다고 알리지 못했어요. 잠시 후 다시 시도해 주세요.";
    for (const [respond, message] of [
      [({ resolve }) => resolve(Response.json({ message: "아직 출력 중인 작업입니다.", statusCode: 409 }, { status: 409 })), "아직 출력 중인 작업입니다."],
      [({ resolve }) => resolve(Response.json({ message: "프린터에 남은 출력물은 이 작업이 아닙니다." }, { status: 409 })), "프린터에 남은 출력물은 이 작업이 아닙니다."],
      [({ resolve }) => resolve(Response.json({ message: "Internal server error" }, { status: 500 })), fallback],
      [({ reject }) => reject(new Error("Fixture network failure")), fallback],
    ]) {
      await send(respond);
      assert.equal(alert(view()), message);
      assert.equal(bedButton().props.disabled, false, "A failed confirmation can be sent again");
    }
    await send(({ resolve }) => resolve(new Response(null, { status: 204 })));
    assert.equal(bedButton(), undefined, "A confirmed print must not be confirmed again");
    assert.equal(findElement(view(), ({ props }) => props.role === "status").props.children, "출력물을 치웠다고 확인했어요.");
    unmount("bed");
    console.log("PASS MyPage confirms a cleared bed for finished prints only, once per click, with 204/409/5xx/network results; fake fetch, real HTTP=0");
  }

  render();
  await settle();
  assert.equal(card().props.printTask.status, "FAILED");
  cardRetry().props.onClick();
  assert(modal(), "The API confirmation must open");
  assert(!named(render(), "PrintRetryConfirmModal"), "API mode must not use the Mock printer confirmation");
  assert.equal(posts.length, 0, "Opening the confirmation must not print");

  // 화면이 다시 그려지기 전의 연속 클릭과, 요청 중 다시 그려진 버튼 클릭을 모두 막는다.
  const [, confirm] = buttons(modal());
  confirm.props.onClick();
  confirm.props.onClick();
  await settle();
  assert.equal(posts.length, 1, "Consecutive confirmations must send one request");
  assert(buttons(modal()).every(({ props }) => props.disabled === true), "Buttons must lock while pending");
  buttons(modal())[1].props.onClick();
  await settle();
  assert.equal(posts.length, 1);
  assert.equal(posts[0].pathname, "/api/prints/7110/retry");
  assert.equal(posts[0].body, undefined);
  assert.equal(posts[0].authorization, "Bearer token-session-a");

  for (const [status, message] of [[403, "출력 권한이 없습니다. 관리자에게 출력 권한을 요청해 주세요."], [429, "출력은 하루 3번까지 요청할 수 있습니다."], [409, "이미 출력 중입니다."], [404, "작업을 찾을 수 없습니다."], [503, "프린터에 연결할 수 없습니다."]]) {
    const count = posts.length;
    const readsBefore = reads;
    reject(status, message);
    await settle();
    assert.equal(alert(modal()), message, "The server message must be shown as is");
    assert.equal(card().props.printTask.status, "FAILED", "An error must not become a success");
    assert.equal(posts.length, count, "An error must not be retried automatically");
    assert.equal(reads, readsBefore + 1, "The current print must be read again");
    buttons(modal())[1].props.onClick();
    await settle();
    assert.equal(posts.length, count + 1, "A clear rejection can be confirmed again by the user");
  }

  posts.at(-1).reject(new Error("Fixture network failure"));
  await settle();
  assert.match(alert(modal()), /확인하지 못했어요/);
  assert.equal(buttons(modal())[1].props.disabled, true, "An uncertain result must not be resent from this dialog");
  const uncertainCount = posts.length;
  buttons(modal())[1].props.onClick();
  await settle();
  assert.equal(posts.length, uncertainCount);
  buttons(modal())[0].props.onClick();
  assert.equal(modal(), undefined);

  cardRetry().props.onClick();
  buttons(modal())[1].props.onClick();
  await settle();
  const readsBeforeSuccess = reads;
  current = { id: 7111, artworkName: "Retry fixture", status: "PRINTING" };
  posts.at(-1).resolve(Response.json(current, { status: 201 }));
  await settle();
  assert.equal(modal(), undefined, "Success must close the confirmation");
  assert.equal(card().props.printTask.id, 7111);
  assert.equal(card().props.printTask.status, "PRINTING");
  assert.equal(cardRetry(), undefined);
  assert.equal(reads, readsBeforeSuccess + 1, "Success must refresh the current print");

  // 현재 출력이 사라진 뒤에는 결과 알림에서 다시 출력할 수 있다.
  const poll = async () => { for (const callback of [...intervals.values()]) callback(); await settle(); };
  render();
  current = null;
  await poll();
  const notice = named(render(), "PrintFinishNoticeBanner");
  assert.equal(notice.props.notice.status, "FAILED");
  notice.props.onRetry();
  buttons(modal())[1].props.onClick();
  await settle();
  assert.equal(posts.at(-1).pathname, "/api/prints/7111/retry");

  // 요청 중 세션이 바뀌면 이전 세션의 응답을 버린다.
  storedSession = credentials("session-b");
  posts.at(-1).resolve(Response.json({ id: 7112, artworkName: "Late task", status: "PRINTING" }, { status: 201 }));
  await settle();
  assert.equal(card(), undefined, "A late response must not appear in another session");
  storedSession = credentials("session-a");

  for (const [status, visible] of [["COMPLETED", false], ["CANCELLED", true], ["CANCELED", true], ["PRINTING", false]]) {
    unmount("modal");
    unmount("page");
    current = { id: 7113, artworkName: "Visibility fixture", status };
    render();
    await settle();
    assert.equal(Boolean(cardRetry()), visible, status + " retry visibility");
  }
  // 취소 결과와 이어진 상태 조회 결과를 나눠 안내한다.
  const cancelFailed = "출력을 취소하지 못했어요. 잠시 후 다시 시도해 주세요.";
  const cancelledButStale = "출력을 취소했지만 최신 상태를 불러오지 못했어요. 잠시 후 다시 확인해 주세요.";
  const detail = () => {
    const element = named(render(), "PrintStatusDetailModal");
    return element && run("modal", element);
  };
  const cancelButton = () => buttons(detail())[0];
  unmount("modal");
  unmount("page");
  current = { id: 7116, artworkName: "Cancel fixture", status: "PRINTING" };
  render();
  await settle();
  card().props.onSelect();

  cancelButton().props.onClick();
  await settle();
  assert.equal(cancels.length, 1);
  assert.equal(cancels[0].pathname, "/api/prints/7116");
  const readsBeforeCancel = reads;
  cancels[0].resolve(Response.json({ message: "Fixture" }, { status: 503 }));
  await settle();
  assert.equal(alert(detail()), cancelFailed, "A rejected cancel must stay a cancel failure");
  assert.equal(reads, readsBeforeCancel, "A rejected cancel must not refresh");
  assert.equal(cancelButton().props.disabled, false, "A rejected cancel can be tried again");

  cancelButton().props.onClick();
  await settle();
  failReads = true;
  cancels[1].resolve(new Response(null, { status: 204 }));
  await settle();
  assert.equal(alert(detail()), cancelledButStale, "A failed refresh must not be reported as a failed cancel");
  assert.equal(cancelButton().props.disabled, true, "A cancelled print must not be cancelled again");
  assert.equal(buttons(detail())[1].props.disabled, false, "The dialog must stay closable");
  cancelButton().props.onClick();
  await settle();
  assert.equal(cancels.length, 2);

  // 창을 닫았다 다시 열어도 같은 출력을 다시 취소할 수 없다.
  buttons(detail())[1].props.onClick();
  assert.equal(detail(), undefined);
  unmount("modal");
  card().props.onSelect();
  assert.equal(cancelButton().props.disabled, true, "Reopening must keep the cancelled state");
  assert.equal(alert(detail()), cancelledButStale);

  // 다음 조회가 성공하면 최신 상태로 바뀐다.
  failReads = false;
  current = { id: 7116, artworkName: "Cancel fixture", status: "CANCELLED" };
  await poll();
  assert.equal(card().props.printTask.status, "CANCELLED");

  unmount("modal");
  unmount("page");
  current = { id: 7117, artworkName: "Cancel fixture", status: "PRINTING" };
  render();
  await settle();
  card().props.onSelect();
  cancelButton().props.onClick();
  await settle();
  current = null;
  cancels[2].resolve(new Response(null, { status: 204 }));
  await settle();
  assert.equal(detail(), undefined, "A complete cancel must close the dialog");
  assert.equal(card(), undefined);
  console.log("PASS MyPage reports a cancelled print separately from a failed status refresh; fake fetch, real HTTP=0");

  // 서버 값이 비었거나 0일 때 카드와 상세 모달이 같은 규칙으로 안내하는지 확인한다.
  const end = "오늘 23:47 완료 예정";
  for (const [status, remainingMinutes, estimatedEndTime, cardText, modalText, waitingReason] of [
    ["PRINTING", 0, "", "남은 시간 계산 중", "남은 시간 계산 중"],
    ["PRINTING", null, null, "남은 시간 계산 중", "남은 시간 계산 중"],
    ["PRINTING", 0, end, "곧 완료돼요", "곧 완료돼요"],
    ["PRINTING", 32, "", "약 32분 남음 · 완료 시간 확인 중", "약 32분 남음 (완료 시간 확인 중)"],
    ["PRINTING", 1, end, "약 1분 남음 · " + end, "약 1분 남음 (" + end + ")"],
    ["COMPLETED", 0, end, "오늘 23:47 완료", "오늘 23:47 완료"],
    ["COMPLETED", 0, "2020-01-02T03:04:00", "1/2 03:04 완료", "1/2 03:04 완료"],
    ["COMPLETED", 0, "", "", "출력이 완료됐어요."],
    // 아직 프린터로 보내지 못했으면 남은 시간 대신 이유를 보여주고, 모르는 이유나 끝난 출력에서는 무시한다.
    ["PRINTING", 0, "", "프린터가 다른 출력을 하고 있어서 기다리는 중이에요.", "프린터가 다른 출력을 하고 있어서 기다리는 중이에요.", "PRINTER_BUSY"],
    ["PRINTING", 32, end, "앞 출력물을 치웠다는 확인을 기다리는 중이에요.", "앞 출력물을 치웠다는 확인을 기다리는 중이에요.", "BED_NOT_CLEARED"],
    ["PRINTING", 0, "", "프린터에 연결되지 않아 기다리는 중이에요.", "프린터에 연결되지 않아 기다리는 중이에요.", "PRINTER_OFFLINE"],
    ["PRINTING", 32, "", "약 32분 남음 · 완료 시간 확인 중", "약 32분 남음 (완료 시간 확인 중)", null],
    ["PRINTING", 32, "", "약 32분 남음 · 완료 시간 확인 중", "약 32분 남음 (완료 시간 확인 중)", "NEW_REASON"],
    ["COMPLETED", 0, end, "오늘 23:47 완료", "오늘 23:47 완료", "PRINTER_BUSY"],
  ]) {
    unmount("modal");
    unmount("page");
    current = { id: 7114, artworkName: "Time fixture", status, remainingMinutes, estimatedEndTime, waitingReason };
    render();
    await settle();
    const element = card();
    assert.equal(named(element.type(element.props), "PrintStatusCardContent").props.remainingText, cardText);
    element.props.onSelect();
    const detail = run("modal", named(render(), "PrintStatusDetailModal"));
    assert(findElement(detail, ({ type, props }) => type === "p" && props.children === modalText), "Detail modal must show: " + modalText);
    if (status === "PRINTING") {
      unmount("modal");
      const inProgress = run("modal", jsx(runtime.PrintInProgressModal, {
        isOpen: true, onClose() {}, onOpenMyPage() {}, printTask: element.props.printTask,
      }));
      assert(findElement(inProgress, ({ type, props }) => type === "p" && props.children === cardText), "Create modal must show: " + cardText);
    }
  }
  await verifyBedCleared();
  await verifyThumbnailFirst();
  // Create 안내는 실제 프린터 이름을 쓰고, 이름이 없으면 일반 문구를 쓴다.
  for (const [printerName, expected] of [["작업실 프린터", "작업실 프린터"], [undefined, "프린터"], ["", "프린터"], ["  ", "프린터"]]) {
    unmount("modal");
    const inProgress = run("modal", jsx(runtime.PrintInProgressModal, {
      isOpen: true, onClose() {}, onOpenMyPage() {},
      printTask: { id: 7115, artworkName: "Name fixture", status: "PRINTING", remainingMinutes: 5, estimatedEndTime: "", printerName },
    }));
    assert(findElement(inProgress, ({ type, props }) => type === "p" &&
      props.children === expected + "에서 Name fixture 출력 중"), "Create modal must name the printer: " + expected);
  }
  unmount("modal");
  console.log("PASS Create in-progress modal shows the task printer name or a generic label");
  console.log("PASS MyPage card, detail modal and Create in-progress modal share remaining-time and completion wording");

  // 마이페이지를 벗어난 사이 끝난 출력도 다시 들어오면 결과를 알려준다.
  const saved = new Map();
  Object.assign(runtime.window.localStorage, {
    getItem: (key) => key === "piston-api-session" ? JSON.stringify(storedSession) : saved.get(key) ?? null,
    setItem(key, value) { saved.set(key, value); },
    removeItem(key) { saved.delete(key); },
  });
  const revisit = async () => {
    unmount("modal");
    unmount("page");
    render();
    await settle();
    return named(render(), "PrintFinishNoticeBanner");
  };
  const emptyTitle = () => {
    const empty = named(render(), "EmptyPrintState");
    return findElement(empty.type(empty.props), ({ type }) => type === "h2").props.children;
  };
  current = null;
  assert.equal(await revisit(), undefined, "An account without a known print has no result to show");
  assert.equal(resultReads.length, 0, "Do not guess a print id");
  assert.equal(emptyTitle(), "진행 중인 출력이 없어요", "No active print must not be described as never printed");

  const created = runtime.print.createPrintTask("Away fixture");
  await settle();
  posts.at(-1).resolve(Response.json({ id: 7120, userId: "a", artworkName: "Away fixture", status: "PRINTING" }, { status: 201 }));
  await created;
  assert(![...saved.values()].some((value) => value.includes("token-") || value.includes("Away fixture")), "Remember only the print id");
  finishedPrint = { id: 7120, userId: "a", artworkName: "Away fixture", status: "FAILED", failureReason: "필라멘트 걸림", stoppedAt: null };
  for (const visit of ["first visit", "reload"]) {
    const away = await revisit();
    assert.equal(away?.props.notice.printTaskId, 7120, visit);
    assert.equal(away.props.notice.artworkName, "Away fixture", visit);
    assert.equal(away.props.notice.failureReason, "필라멘트 걸림", visit);
    assert.equal(typeof away.props.onRetry, "function", visit + " must offer retry");
  }

  // 다른 계정에는 보이지 않고, 원래 계정으로 돌아오면 다시 보인다.
  const readsBeforeSwitch = resultReads.length;
  auth.user = { id: "b", userId: "b", name: "B" };
  assert.equal(await revisit(), undefined, "Another account must not see the result");
  assert.equal(resultReads.length, readsBeforeSwitch, "Another account must not request the print");
  auth.user = { id: "a", userId: "a", name: "A" };
  (await revisit()).props.onDismiss();
  assert.equal(named(render(), "PrintFinishNoticeBanner"), undefined);
  assert.equal(await revisit(), undefined, "A dismissed result must stay dismissed");

  // 다른 화면·기기에서 시작해 현재 출력 조회로만 알게 된 출력과, 다시 출력한 새 작업도 기억한다.
  current = { id: 7121, userId: "a", artworkName: "Seen fixture", status: "PRINTING" };
  await revisit();
  current = null;
  finishedPrint = { id: 7121, userId: "a", artworkName: "Seen fixture", status: "FAILED" };
  const seen = await revisit();
  assert.equal(seen.props.notice.printTaskId, 7121);
  seen.props.onRetry();
  buttons(modal())[1].props.onClick();
  await settle();
  current = { id: 7122, userId: "a", artworkName: "Seen fixture", status: "PRINTING" };
  posts.at(-1).resolve(Response.json(current, { status: 201 }));
  await settle();
  current = null;
  finishedPrint = { id: 7122, userId: "a", artworkName: "Seen fixture", status: "COMPLETED" };
  const retried = await revisit();
  assert.equal(retried.props.notice.printTaskId, 7122, "Closing the old notice must not forget the retried print");
  assert.equal(retried.props.onRetry, undefined);

  // 서버에 없는 작업은 잊어 방문마다 다시 묻지 않는다.
  finishedPrint = null;
  assert.equal(await revisit(), undefined);
  const readsAfterMissing = resultReads.length;
  await revisit();
  assert.equal(resultReads.length, readsAfterMissing, "A missing print must be forgotten");

  // 저장소를 쓸 수 없어도 출력 요청과 화면은 그대로 동작한다.
  runtime.window.localStorage.setItem = () => { throw new Error("Fixture storage denied"); };
  const unsaved = runtime.print.createPrintTask("Unsaved fixture");
  await settle();
  posts.at(-1).resolve(Response.json({ id: 7123, userId: "a", artworkName: "Unsaved fixture", status: "PRINTING" }, { status: 201 }));
  assert.equal((await unsaved).id, 7123);
  assert.equal(await revisit(), undefined);
  console.log("PASS MyPage shows the last finished print per account after leaving or reloading; fake fetch, real HTTP=0");

  unmount("page");
  assert.equal(intervals.size, 0);
  console.log("PASS MyPage API retry: visibility, single request lock, server messages, uncertain result, refresh, finish notice and session change; fake fetch, real HTTP=0");
}

async function verifyFrontendContracts() {
  const [createSource, printFlowSource, previewSource, myPageSource] = await Promise.all([
    readFile(resolve(ROOT_DIR, "src/page-slices/create/ui/create-workspace.tsx"), "utf8"),
    readFile(resolve(ROOT_DIR, "src/page-slices/create/model/use-create-print-flow.ts"), "utf8"),
    readFile(resolve(ROOT_DIR, "src/page-slices/create/ui/components/preview-panel.tsx"), "utf8"),
    readFile(resolve(ROOT_DIR, "src/page-slices/mypage/ui/mypage-page.tsx"), "utf8"),
  ]);
  for (const statement of [
    "onPrint={handlePrintOpen}",
    "onRetryPrintCheck={handlePrintOpen}",
    "onConfirm={handlePrintConfirm}",
    "onClose={handlePrintModalClose}",
    "onClose={handlePrinterConnectionModalClose}",
    "onClose={handlePrintInProgressModalClose}",
    "isOpen={isPrintModalOpen && !isPrintCheckFailed && !isPrintStatusChecking}",
    "isOpen={isPrinterConnectionModalOpen}",
    "isOpen={isPrintInProgressModalOpen}",
    'currentPrintTask?.status === "PRINTING"',
    "isSubmitting={isPrintStarting}",
    "errorMessage={printStartError}",
    "printSuccessPhase={printSuccessPhase}",
  ]) {
    assert(createSource.includes(statement), "Create: missing print flow wiring: " + statement);
  }
  const createAst = ts.createSourceFile("create-workspace.tsx", createSource, ts.ScriptTarget.ES2022, true);
  const callbacks = new Map();
  const collectCallbacks = (node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      callbacks.set(node.name.text, node.initializer.getText(createAst));
    }
    ts.forEachChild(node, collectCallbacks);
  };
  collectCallbacks(createAst);
  for (const [callback, call] of [
    ["handleNewChat", "resetPrintFlow()"],
    ["handleOpenPrinterManagement", "closePrintSetup()"],
    ["handleOpenPrinterManagement", 'router.push("/mypage?tab=printer")'],
  ]) {
    assert(callbacks.get(callback)?.includes(call), "Create: missing " + callback + " integration: " + call);
  }
  await verifyGenerationPrintIntegration();
  console.log("PASS Create generation acceptance, print setup closure and eligibility (VM execution)");
  for (const statement of [
    'setPrintSuccess({ phase: "visible", notice: { startedAt: performance.now() } })',
    'updatePhase("fading"), Math.max(0, 3500 - elapsed)',
    'updatePhase("hidden"), Math.max(0, 4000 - elapsed)',
    'printSuccessPhase: printSuccess?.phase ?? "hidden"',
    'setPrintSuccess(null)',
  ]) {
    assert(printFlowSource.includes(statement), "Create: missing success overlay contract: " + statement);
  }
  for (const statement of [
    'printSuccessPhase !== "hidden"',
    'printSuccessPhase === "fading" ? "opacity-0" : "opacity-100"',
    "transition-opacity duration-500",
    'role="status"',
    'aria-live="polite"',
    "출력이 시작되었습니다.",
    "마이페이지에서 출력 상황을 확인해 주세요!",
    'disabled={!onPrint || !isGenerated || isPrintBlocked || isPrintCheckFailed || isPrintStatusChecking}',
    "onClick={onRetryPrintCheck}",
  ]) {
    assert(previewSource.includes(statement), "Create preview: missing contract: " + statement);
  }
  assert(
    /setInterval\(\(\) => \{[\s\S]*?loadCurrentPrint\(\)[\s\S]*?\}, delay\)/.test(myPageSource) &&
      myPageSource.includes("MIN_POLL_MS = 3000") && myPageSource.includes("MAX_POLL_MS = 10_000"),
    "MyPage: missing 3 to 10-second polling",
  );
  for (const statement of [
    "clearInterval(pollingId)",
    'printTask?.status !== "PRINTING"',
    'printTask?.status === "EMPTY"',
    'href="/create"',
    'href="/feed"',
    "await cancelPrintTask(selectedPrintTask.id)",
    "await retryPrintTask(printTask)",
  ]) {
    assert(myPageSource.includes(statement), "MyPage: missing contract: " + statement);
  }
  console.log("PASS frontend source contract checks (no browser rendering)");
}

async function verifyMyPageDesignRestoration() {
  const defaults = [
    { id: "plant-tray", isPublished: true },
    { id: "cable-hook", isPublished: false },
    { id: "headphone-stand", isPublished: true },
  ];
  const retained = [{ id: "headphone-stand", isPublished: false }];
  const key = "piston:mock-designs:v1";
  for (const [label, stored, expected] of [
    ["two deleted designs and saved privacy", JSON.stringify(retained), retained],
    ["new session", null, defaults],
    ["all designs deleted", "[]", []],
    ["unavailable storage", new Error("Storage denied"), defaults],
  ]) {
    let attemptedReads = 0;
    let attemptedWrites = 0;
    await verifyMyPageSafety(true, {
      label, expected,
      sessionStorage: {
        getItem(storageKey) {
          if (storageKey !== key) return null;
          attemptedReads++;
          if (stored instanceof Error) throw stored;
          return stored;
        },
        setItem() { attemptedWrites++; },
        removeItem() { attemptedWrites++; },
      },
    });
    assert.equal(attemptedReads, 1);
    assert.equal(attemptedWrites, 0, "Initial render and restore must not mutate storage");
  }
}

async function verifyMockDesignVisibility() {
  const saved = new Map();
  const sessionStorage = {
    getItem: (key) => saved.get(key) ?? null,
    setItem: (key, value) => saved.set(key, value),
    removeItem: (key) => saved.delete(key),
  };
  const newDocument = (mock = true) => loadPrintRuntime({
    mock, sessionStorage, fetchImpl: () => assert.fail("Mock design updates must not fetch"),
  });
  let { mock, print } = await newDocument();
  mock.resetMockData("EMPTY");
  const builtInPosts = Array.from(mock.MOCK_FEED_POSTS, (post) => post.id);
  const initial = (await mock.fetchMockMyDesigns()).find(({ id }) => id === "cable-hook");
  assert.equal(initial.isPublished, false);
  assert(!(await mock.fetchMockFeedPosts()).some(({ id }) => id === initial.id));

  let designChanges = 0;
  const unsubscribe = mock.subscribeMockDesigns(() => { designChanges++; });
  await mock.toggleMockDesignPublish(initial.id);
  assert.equal(designChanges, 1);
  unsubscribe();
  for (let visit = 0; visit < 3; visit++) {
    const designs = await mock.fetchMockMyDesigns();
    assert.equal(designs.find(({ id }) => id === initial.id).isPublished, true);
    const posts = await mock.fetchMockFeedPosts();
    const matches = posts.filter(({ id }) => id === initial.id);
    assert.equal(matches.length, 1, "Feed must show the same ID after publishing in MyPage");
    assert.equal(matches[0].stlUrl, initial.stlUrl);
    assert.equal(mock.getMockPublishedDesignArtwork(initial.id).title, initial.title);
    assert.equal(new Set(posts.map(({ id }) => id)).size, posts.length);
    assert.deepEqual(Array.from(posts.slice(0, builtInPosts.length), ({ id }) => id), builtInPosts);
  }

  const active = await print.createPrintTask(initial.title);
  ({ mock, print } = await newDocument());
  assert.equal((await print.getCurrentPrintTask()).id, active.id);
  assert((await mock.fetchMockFeedPosts()).some(({ id }) => id === initial.id));
  await mock.toggleMockDesignPublish(initial.id);
  assert(!(await mock.fetchMockFeedPosts()).some(({ id }) => id === initial.id));
  assert.equal(mock.getMockPublishedDesignArtwork(initial.id), undefined);
  ({ mock, print } = await newDocument());
  assert(!(await mock.fetchMockFeedPosts()).some(({ id }) => id === initial.id));
  await mock.toggleMockDesignPublish(initial.id);
  await mock.deleteMockDesign(initial.id);
  assert(!(await mock.fetchMockFeedPosts()).some(({ id }) => id === initial.id));
  assert(!(await mock.fetchMockMyDesigns()).some(({ id }) => id === initial.id));
  ({ mock, print } = await newDocument());
  assert.equal((await print.getCurrentPrintTask()).id, active.id);
  assert(!(await mock.fetchMockMyDesigns()).some(({ id }) => id === initial.id));
  assert(!(await mock.fetchMockFeedPosts()).some(({ id }) => id === initial.id));
  assert.equal(mock.getMockPublishedDesignArtwork(initial.id), undefined);
  assert.equal(mock.getMockArtworkDetailById(builtInPosts[0]).id, builtInPosts[0]);
  ({ mock } = await newDocument(false));
  assert.deepEqual(Array.from(await mock.fetchMockFeedPosts(), ({ id }) => id), builtInPosts);
  assert.equal(mock.getMockPublishedDesignArtwork("plant-tray"), undefined);
  console.log("PASS Mock design publish, unpublish, delete, repeated reads, reload, Artwork visibility, API isolation and independent prints");
}

async function verifyMockLifecycle() {
  let fetchCount = 0;
  const { print, mock, window } = await loadPrintRuntime({
    mock: true,
    fetchImpl: async () => {
      fetchCount += 1;
      throw new Error("Explicit mock mode must not send HTTP requests");
    },
  });
  for (const profile of [mock.MOCK_USER_PROFILE, mock.MOCK_ACCOUNT_PROFILE]) {
    assert.match(profile.email, /^[^@]+@example\.com$/, "Public profile emails must use example.com");
  }
  assert.equal(mock.MOCK_ACCOUNT_PROFILE.id, "demo-user");
  assert.equal(mock.MOCK_ACCOUNT_PROFILE.name, "데모 사용자");
  assert.equal(print.PRINT_USER_ID, mock.MOCK_ACCOUNT_PROFILE.id);
  assert.match(mock.MOCK_ACCOUNT_SETTINGS.printerAddress, /^192\.0\.2\.\d+$/);
  assert(mock.MOCK_FEED_POSTS.every((post) => /^(작가|데모 작가)\d+$/.test(post.author)));
  assert(mock.MOCK_PRINT_STATUS_LIST.every((task) => task.userId === mock.MOCK_ACCOUNT_PROFILE.id));
  console.log("PASS public demo profiles, authors and printer address use synthetic fixtures");
  mock.resetMockData("EMPTY");
  assert.equal(await print.getCurrentPrintTask(), null);
  const created = await print.createPrintTask("화분 받침 트레이");
  assert.equal(created.status, "PRINTING");
  assert.equal(created.progress, 0);
  assert.equal(created.artworkName, "화분 받침 트레이");
  assert.equal(created.userId, print.PRINT_USER_ID);
  for (let read = 0; read < 3; read += 1) {
    const current = await print.getCurrentPrintTask();
    assert.equal(current.id, created.id);
    assert.equal(current.status, "PRINTING");
    assert.equal(current.progress, created.progress, "Mock progress must remain static");
  }
  await print.cancelPrintTask(created.id);
  const cancelled = await print.getCurrentPrintTask();
  assert.equal(cancelled.id, created.id);
  assert.equal(cancelled.status, "CANCELLED");
  assert(cancelled.failureReason && cancelled.stoppedAt);
  const retried = await print.retryPrintTask(cancelled);
  assert.notEqual(retried.id, cancelled.id);
  assert.equal(retried.artworkName, cancelled.artworkName);
  assert.equal(retried.status, "PRINTING");
  assert.equal(retried.progress, 0);
  console.log("PASS mock create/read/cancel/retry (static progress, retained CANCELLED)");

  for (const status of ["PRINTING", "COMPLETED", "FAILED", "ERROR", "CANCELLED", "CANCELED"]) {
    mock.resetMockData(status);
    const task = await print.getCurrentPrintTask();
    assert.equal(task.status, status);
    if (status === "COMPLETED") assert.equal(task.progress, 100);
    if (["FAILED", "ERROR", "CANCELLED", "CANCELED"].includes(status)) {
      assert(task.failureReason && task.stoppedAt);
      const next = await print.retryPrintTask(task);
      assert.notEqual(next.id, task.id);
      assert.equal(next.artworkName, task.artworkName);
      assert.equal(next.status, "PRINTING");
    }
  }
  console.log("PASS mock completed/failed/error/cancelled scenarios");

  for (const [action, status, operation] of [
    ["print-create", "EMPTY", () => print.createPrintTask()],
    ["print-cancel", "PRINTING", (task) => print.cancelPrintTask(task.id)],
    ["print-retry", "FAILED", (task) => print.retryPrintTask(task)],
  ]) {
    mock.resetMockData(status);
    const before = await print.getCurrentPrintTask();
    window.location.search = "?mockError=" + action;
    await assert.rejects(() => operation(before), new RegExp("Mock failure: " + action));
    window.location.search = "";
    assert.deepEqual(await print.getCurrentPrintTask(), before, action + " mutated the task");
  }
  assert.equal(fetchCount, 0);
  console.log("PASS mock operation failures preserve state; HTTP requests=0");
}

async function verifyMockVersionPersistence() {
  let snapshot = null;
  let printers = null;
  let fetchCount = 0;
  const sessionStorage = {
    getItem(key) {
      if (key === "piston:mock-print:v1") return snapshot;
      if (key === "piston:mock-printers:v1") return printers;
      return null;
    },
    setItem(key, value) {
      assert.equal(key, "piston:mock-print:v1");
      snapshot = value;
    },
    removeItem(key) {
      assert.equal(key, "piston:mock-print:v1");
      snapshot = null;
    },
  };
  const newDocument = () => loadPrintRuntime({
    mock: true,
    sessionStorage,
    fetchImpl() {
      fetchCount++;
      assert.fail("Mock printing must not reach fetch");
    },
  });
  let { mock, print } = await newDocument();
  mock.resetMockData("EMPTY");
  const version = {
    id: "v3", stlUrl: "/pencil-holder.stl", scale: [1.15, 1.05, 1.15],
    color: "#5a7bff", colorMode: "monochrome",
  };
  const expected = structuredClone(version);
  const assertVersion = (task) => {
    assert.equal(task.modelUrl, expected.stlUrl);
    assert.deepEqual(structuredClone(task.modelVersion), expected);
  };
  const createdUpdates = [];
  const unsubscribeCreate = mock.subscribeMockPrint(() => createdUpdates.push(mock.getCurrentMockPrint()));
  const started = await print.createPrintTask(print.PRINT_ARTWORK_NAME, version);
  assertVersion(started);
  const startedSnapshot = mock.getCurrentMockPrint();

  started.modelVersion.id = "changed-create-result";
  started.modelVersion.scale[0] = 2;
  const queried = await print.getCurrentPrintTask();
  assert.equal(queried.modelVersion.scale[0], expected.scale[0], "Creation result must not share its scale with the store");
  assertVersion(queried);
  queried.modelVersion.color = "#ffffff";
  queried.modelVersion.scale[1] = 3;
  assertVersion(await print.getCurrentPrintTask());
  assertVersion(startedSnapshot);
  assert.deepEqual(JSON.parse(snapshot).modelVersion, expected);
  assert.equal(Reflect.set(startedSnapshot.modelVersion.scale, 0, 4), false);
  assert.equal(Reflect.set(startedSnapshot.modelVersion, "id", "changed-snapshot"), false);
  assert.strictEqual(mock.getCurrentMockPrint(), startedSnapshot);
  assert.deepEqual(createdUpdates, [startedSnapshot]);
  unsubscribeCreate();

  version.id = "v1";
  version.scale[0] = 1;
  await assert.rejects(() => print.createPrintTask(print.PRINT_ARTWORK_NAME, version), /이미 출력 중/);
  assertVersion(await print.getCurrentPrintTask());
  assert.deepEqual(JSON.parse(snapshot).modelVersion, expected);

  ({ mock, print } = await newDocument());
  const restored = await print.getCurrentPrintTask();
  assert.equal(restored.id, started.id);
  assertVersion(restored);
  const restoredSnapshot = mock.getCurrentMockPrint();

  const updatedSnapshots = [];
  const unsubscribe = mock.subscribeMockPrint(() => updatedSnapshots.push(mock.getCurrentMockPrint()));
  const cancelled = await print.cancelPrintTask(restored.id);
  assert.equal(cancelled.status, "CANCELLED");
  const cancelledSnapshot = mock.getCurrentMockPrint();
  assert.notStrictEqual(cancelledSnapshot, restoredSnapshot);
  cancelled.modelVersion.colorMode = "color";
  cancelled.modelVersion.scale[2] = 4;
  assertVersion(await print.getCurrentPrintTask());
  assert.deepEqual(JSON.parse(snapshot).modelVersion, expected);
  assert.strictEqual(mock.getCurrentMockPrint(), cancelledSnapshot);

  const retried = await print.retryPrintTask(cancelled);
  assert.notEqual(retried.id, restored.id);
  assertVersion(retried);
  const retriedSnapshot = mock.getCurrentMockPrint();
  assert.notStrictEqual(retriedSnapshot, cancelledSnapshot);
  retried.modelVersion.id = "changed-retry-result";
  retried.modelVersion.scale[0] = 5;
  assertVersion(cancelledSnapshot);
  assertVersion(await print.getCurrentPrintTask());
  assertVersion(retriedSnapshot);
  assert.strictEqual(mock.getCurrentMockPrint(), retriedSnapshot);
  assert.deepEqual(updatedSnapshots, [cancelledSnapshot, retriedSnapshot]);
  unsubscribe();

  const saved = JSON.parse(snapshot);
  assert.deepEqual(saved.modelVersion, expected);
  ({ print } = await newDocument());
  const restoredRetry = await print.getCurrentPrintTask();
  assert.equal(restoredRetry.id, retried.id);
  assertVersion(restoredRetry);
  for (const modelVersion of [undefined, { ...expected, scale: [1, 0, 1] }]) {
    snapshot = JSON.stringify({ ...saved, modelVersion });
    ({ print } = await newDocument());
    const legacy = await print.getCurrentPrintTask();
    assert.equal(legacy.id, retried.id);
    assert.equal(legacy.modelUrl, expected.stlUrl);
    assert.equal(legacy.modelVersion, undefined);
  }
  printers = JSON.stringify([{
    id: "disconnected", name: "Disconnected fixture", model: "Fixture",
    ipAddress: "192.0.2.100", connectionStatus: "disconnected",
  }]);
  ({ mock, print } = await newDocument());
  mock.resetMockData("EMPTY");
  await assert.rejects(() => print.createPrintTask(print.PRINT_ARTWORK_NAME, expected), /연결된 프린터가 없어요/);
  assert.equal(await print.getCurrentPrintTask(), null);
  assert.equal(snapshot, null);
  assert.equal(fetchCount, 0);
  console.log("PASS Mock version snapshot isolation, subscription updates, fresh-document restore, retry, legacy, malformed metadata and disconnected printer; HTTP requests=0");
}

async function verifyApiAdapter() {
  const pending = [];
  const { print, mock, window } = await loadPrintRuntime({
    baseUrl: "http://print-contract.invalid",
    fetchImpl: async (url, options) => {
      const expected = pending.shift();
      assert(expected, "Unexpected request: " + options.method + " " + url);
      const path = new URL(url).pathname;
      assert.equal(options.method, expected.method);
      assert.equal(path, expected.path);
      assert.equal(options.body, undefined);
      const status = expected.status ?? 200;
      requests.push({ method: options.method, path, status });
      return new Response(status === 204 ? null : JSON.stringify(expected.body), {
        status, headers: { "Content-Type": "application/json" },
      });
    },
  });
  const responseTask = {
    ...mock.MOCK_PRINT_STATUS_LIST[0], id: 7101, artworkName: "API contract artwork", progress: 0,
  };
  pending.push({ method: "GET", path: "/api/prints/current", body: null });
  assert.equal(await print.getCurrentPrintTask(), null);

  for (const status of ["PRINTING", "COMPLETED", "FAILED", "ERROR", "CANCELLED", "CANCELED", "EMPTY"]) {
    const body = { ...responseTask, id: "7101", status, progress: status === "COMPLETED" ? 100 : 38 };
    pending.push({ method: "GET", path: "/api/prints/current", body });
    const task = await print.getCurrentPrintTask();
    assert.equal(task.status, status);
    assert.equal(task.id, 7101);
    assert.equal(task.progress, body.progress);
  }
  const cancelled = { ...responseTask, status: "CANCELLED", failureReason: "User cancelled", stoppedAt: "14:02" };
  pending.push({ method: "GET", path: "/api/prints/current", body: { data: cancelled } });
  const current = await print.getCurrentPrintTask();
  assert.equal(current.status, "CANCELLED");
  assert.equal(current.failureReason, cancelled.failureReason);
  pending.push({ method: "GET", path: "/api/prints/current", body: { id: 7101, status: "PRINTING" } });
  const unnamed = await print.getCurrentPrintTask();
  assert.equal(unnamed.artworkName, "디자인 이름 확인 불가");
  assert.equal(unnamed.modelUrl, undefined);
  pending.push({ method: "GET", path: "/api/prints/current", status: 204 });
  assert.equal(await print.getCurrentPrintTask(), null);
  console.log("PASS API adapter reads current print status and handles empty responses");

  // HTTP errors must propagate even when URL parameters ask for a mock scenario.
  window.location.search = "?mockPrintStatus=PRINTING&mockError=print-create,print-cancel,print-retry";
  mock.resetMockData("EMPTY");
  for (const status of [401, 403, 404, 500]) {
    pending.push({ method: "GET", path: "/api/prints/current", status, body: { message: "Expected failure" } });
    await assert.rejects(() => print.getCurrentPrintTask(), (error) => error.status === status);
    assert.equal(await mock.fetchMockPrintStatus(), null);
  }
  assert.equal(pending.length, 0, "Not all expected requests were sent");
  console.log("PASS API HTTP errors propagate without mock fallback");
}

async function verifyTransportIsolation() {
  let checks = 0;
  const json = (body, status = 200) => new Response(JSON.stringify(body), {
    status, headers: { "Content-Type": "application/json" },
  });
  // These are injected responses, never real authentication or printer requests.
  for (const nodeEnv of ["development", "production"]) {
    let respond;
    let mockCalls = 0;
    let fetchCalls = 0;
    const runtime = await loadPrintRuntime({
      nodeEnv, baseUrl: "https://api-contract.invalid/",
      fetchImpl: async (url, options) => {
        fetchCalls += 1;
        assert.equal(url, "https://api-contract.invalid/api/prints/current");
        return respond(options);
      },
    });
    const { api: { apiClient, ApiError }, mock, print, window } = runtime;
    const path = "/api/prints/current";
    const call = () => mock.withMockFallback(
      () => apiClient.get(path), () => { mockCalls += 1; return "unexpected mock success"; },
    );
    const removed = [];
    const events = [];
    const redirects = [];
    window.localStorage.getItem = (key) => key === "piston-access-token" ? "test-token-not-a-credential" : null;
    window.localStorage.removeItem = (key) => removed.push(key);
    window.dispatchEvent = (event) => events.push(event.type);
    window.location.assign = (url) => redirects.push(url);

    respond = (options) => {
      assert.equal(options.headers.get("Authorization"), "Bearer test-token-not-a-credential");
      return json({ data: null });
    };
    assert.equal((await call()).data, null);
    checks += 1;
    respond = (options) => {
      assert.equal(options.headers.has("Authorization"), false);
      assert.equal("decode" in options, false);
      return json({ data: null });
    };
    const decode = (data) => {
      if (!data || typeof data !== "object" || data.data !== null) throw new Error("invalid fixture");
      return null;
    };
    assert.equal(await apiClient.get(path, { skipAuth: true, decode }), null);
    checks += 1;

    for (const status of [400, 401, 404, 500]) {
      for (const malformed of [false, true]) {
        respond = () => malformed
          ? new Response("{broken-json", { status, headers: { "Content-Type": "application/json" } })
          : json({ message: "failure fixture" }, status);
        await assert.rejects(call, (error) => error instanceof ApiError && error.status === status && error.kind === "http");
        checks += 1;
      }
    }
    assert.deepEqual(removed, ["piston-api-session", "piston-access-token", "piston-auth", "piston-api-session", "piston-access-token", "piston-auth"]);
    assert.deepEqual(events, ["piston-auth-expired", "piston-auth-expired"]);
    assert.deepEqual(redirects, ["https://frontend.invalid/login", "https://frontend.invalid/login"]);
    for (const message of ["Network disconnected", "Failed to fetch (simulated CORS rejection)"]) {
      respond = () => { throw new TypeError(message); };
      await assert.rejects(call, (error) => error instanceof ApiError && error.status === 0 && error.kind === "network" && error.data === null);
      checks += 1;
    }
    respond = () => new Response("{broken-json", { headers: { "Content-Type": "application/json" } });
    await assert.rejects(call, (error) => error instanceof ApiError && error.kind === "response");
    checks += 1;
    for (const body of [{}, { data: {} }, [], "proxy HTML", { id: 1, status: "UNKNOWN" }]) {
      respond = () => json(body);
      await assert.rejects(() => print.getCurrentPrintTask(), /응답 형식/);
      await assert.rejects(() => apiClient.get(path, { decode }), (error) => error instanceof ApiError && error.kind === "response");
      checks += 2;
    }
    for (const body of [null, { data: null }]) {
      respond = () => json(body);
      assert.equal(await print.getCurrentPrintTask(), null);
      checks += 1;
    }
    respond = () => new Response(null, { status: 204 });
    assert.equal(await print.getCurrentPrintTask(), null);
    checks += 1;
    const abort = new DOMException("Cancelled", "AbortError");
    const controller = new AbortController();
    controller.abort(abort);
    const beforeAbort = fetchCalls;
    respond = () => { throw new Error("A pre-aborted request must not reach fetch"); };
    await assert.rejects(() => apiClient.get(path, { signal: controller.signal }), (error) => error === abort);
    assert.equal(fetchCalls, beforeAbort);
    checks += 2;
    const bodyController = new AbortController();
    respond = () => ({
      status: 200, ok: true, headers: new Headers({ "Content-Type": "application/json" }),
      json: async () => { bodyController.abort(); throw abort; },
    });
    await assert.rejects(() => apiClient.get(path, { signal: bodyController.signal }), (error) => error === abort);
    checks += 1;
    assert(fetchCalls > 0);
    assert.equal(mockCalls, 0, "API mode must never execute a fallback");

    const explicitMock = await loadPrintRuntime({
      nodeEnv, mock: true,
      fetchImpl: () => { throw new Error("Explicit Mock mode must not call HTTP"); },
    });
    const task = await explicitMock.print.createPrintTask("Isolated Mock fixture");
    assert.equal((await explicitMock.print.getCurrentPrintTask()).id, task.id);
    checks += 1;
  }
  console.log(`PASS API transport/mode isolation: ${checks} assertions (development + production); real HTTP=0`);
}

async function verifyLiveApi(baseUrl) {
  assert(baseUrl, "--api requires PISTON_API_BASE_URL pointing to a test backend");
  const { print } = await loadPrintRuntime({
    baseUrl,
    fetchImpl: async (url, options) => {
      const response = await fetch(url, { ...options, signal: AbortSignal.timeout(10000) });
      requests.push({ method: options.method, path: new URL(url).pathname, status: response.status });
      return response;
    },
  });
  await print.getCurrentPrintTask();
  console.log("PASS live API read-only print status");
}

async function main() {
  for (const arg of args) {
    assert(["--mock", "--api", "--contract-only"].includes(arg), "Unknown option: " + arg);
  }
  assert(!(args.has("--api") && args.has("--mock")), "Choose either --api or --mock");
  await verifyFrontendContracts();
  if (args.has("--contract-only")) return;
  if (args.has("--api")) {
    await verifyLiveApi(process.env.PISTON_API_BASE_URL);
  } else {
    const safetyChecks = await Promise.allSettled([verifyApiMutationSafety(), verifyApiPrintOptionBody(), verifyApiPrintEstimate(), verifyPrinterDisconnectedText(),
      verifyVividColors(), verifyPrintSettingsDraft(), verifyApiRetryAdapter(), verifyApiRetryFlow(), verifyMyPageSafety()]);
    const failures = safetyChecks.filter((check) => check.status === "rejected");
    assert.equal(failures.length, 0, failures.map(({ reason }) => reason.stack).join("\n"));
    await verifyMyPageDesignRestoration();
    await verifyMyPageSafety(true);
    await verifyMockLifecycle();
    await verifyMockVersionPersistence();
    await verifyApiAdapter();
    await verifyMockDesignVisibility();
    await verifyTransportIsolation();
  }
  console.log("PASS print lifecycle verification; HTTP contract requests=" + requests.length);
}

main().catch((error) => {
  console.error("FAIL " + (error instanceof Error ? error.message : String(error)));
  if (requests.length > 0) {
    console.error("Requests: " + requests.map(({ method, path, status }) => method + " " + path + "=" + status).join(", "));
  }
  process.exitCode = 1;
});
