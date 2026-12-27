import { i18n } from "./lib/i18n-stub.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { Script } from "node:vm";
import ts from "typescript";

const compile = (path) => new Script("(function(require, exports) {\n" + ts.transpileModule(
  readFileSync(new URL("../src/features/printer-webcam/" + path, import.meta.url), "utf8"),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } },
).outputText + "\n})");
const feedScript = compile("model/webcam-feed.ts");
const viewScript = compile("ui/printer-webcam.tsx");
const tick = () => new Promise((done) => setImmediate(done));
const jsx = (type, props) => ({ type, props });

// 실제 컴포넌트와 새로고침 루프를 가짜 시계·타이머·사진 응답으로 실행한다. 네트워크 요청은 없다.
function openPage() {
  let now = Date.parse("2026-12-23T09:00:00Z");
  let requests = 0, blobs = 0, reply = photo;
  const timers = new Map();
  const revoked = [];
  const signals = [];
  const visibility = new Set();
  const document = {
    hidden: false,
    addEventListener: (type, listener) => { assert.equal(type, "visibilitychange"); visibility.add(listener); },
    removeEventListener: (type, listener) => visibility.delete(listener),
  };
  class FakeDate extends Date { static now() { return now; } }
  const context = {
    AbortController, Date: FakeDate, document,
    URL: { createObjectURL: () => "blob:" + ++blobs, revokeObjectURL: (url) => revoked.push(url) },
    setTimeout: (callback, delay) => { const id = Symbol(); timers.set(id, { callback, at: now + delay, delay }); return id; },
    clearTimeout: (id) => timers.delete(id),
  };
  const run = (script, modules, globals) => {
    const exports = {};
    script.runInNewContext(globals)((name) => name === "@/shared/i18n" ? i18n
      : modules[name] ?? assert.fail("Unexpected import: " + name), exports);
    return exports;
  };
  const feed = run(feedScript, {
    "../api/webcam": { getWebcamSnapshot: async (signal) => { requests++; signals.push(signal); return reply(); } },
  }, context);

  function mount({ visible = true } = {}) {
    let index = 0, dirty = true, tree, observe;
    const slots = [];
    const cleanups = [];
    const react = {
      useRef: () => slots[index++] ??= { current: {} },
      useSyncExternalStore(subscribe, getSnapshot) {
        if (!(index in slots)) {
          slots[index] = true;
          cleanups.push(subscribe(() => { dirty = true; }));
        }
        index++;
        return getSnapshot();
      },
      useEffect(effect) {
        if (!(index in slots)) slots[index] = { effect };
        index++;
      },
    };
    const { PrinterWebcam } = run(viewScript, {
      react,
      "react/jsx-runtime": { jsx, jsxs: jsx },
      "next/image": { default: "Image", __esModule: true },
      "lucide-react": { Maximize2: "Maximize2" },
      "../model/webcam-feed": feed,
    }, {
      ...context,
      IntersectionObserver: class {
        constructor(callback) { observe = (isIntersecting) => callback([{ isIntersecting }]); }
        observe() {}
        disconnect() { observe = () => {}; }
      },
    });
    const render = () => {
      while (dirty) { dirty = false; index = 0; tree = PrinterWebcam({}); }
      return tree;
    };
    render();
    for (const slot of slots) if (slot?.effect) cleanups.push(slot.effect());
    observe(visible);
    const elements = (node) => Array.isArray(node) ? node.flatMap(elements)
      : node?.props ? [node, ...elements(node.props.children)] : [];
    const text = (node) => Array.isArray(node) ? node.map(text).join(" ")
      : node?.props ? text(node.props.children) : typeof node === "string" ? node : "";
    return {
      text: () => text(render()).replace(/\s+/g, " ").trim(),
      image: () => elements(render()).find(({ type }) => type === "Image")?.props.src,
      show: (isVisible) => observe(isVisible),
      // React처럼 구독을 먼저 끊어도, effect를 먼저 정리해도 결과가 같아야 한다.
      unmount: () => { for (const cleanup of cleanups.splice(0)) cleanup(); },
    };
  }
  /** 가짜 시계를 ms만큼 돌리며 그 사이의 타이머를 순서대로 실행한다. */
  async function advance(ms) {
    const end = now + ms;
    for (;;) {
      await tick();
      const [next] = [...timers].sort(([, a], [, b]) => a.at - b.at);
      if (!next || next[1].at > end) break;
      timers.delete(next[0]);
      now = Math.max(now, next[1].at);
      next[1].callback();
    }
    now = end;
  }
  return {
    mount, advance, revoked, signals, visibility,
    respond: (next) => { reply = next; },
    /** 다음 사진 요청 때 시계가 minutes만큼 지나 있게 한다. */
    async refresh(next, minutes = 0) {
      reply = next;
      now += minutes * 60_000;
      await advance(minutes ? 0 : 2000);
    },
    hide(hidden) { document.hidden = hidden; for (const listener of [...visibility]) listener(); },
    get timers() { return timers.size; },
    get requests() { return requests; },
  };
}

const photo = () => ({ size: 1 });
const failure = () => { throw new Error("fixture"); };

test("a failure before the first photo keeps the existing message without a photo time", async () => {
  const page = openPage();
  page.respond(failure);
  const webcam = page.mount();
  await tick();
  assert.equal(webcam.text(), "카메라에 연결할 수 없어요. 연결 끊김");
  assert.equal(webcam.image(), undefined);
  assert.equal(page.timers, 1, "A failure must be tried again");
});

test("a failure after a photo keeps it and shows how old it is, updating while failures continue", async () => {
  const page = openPage();
  const webcam = page.mount();
  await tick();
  assert.equal(webcam.text(), "LIVE");
  await page.refresh(failure);
  assert.equal(webcam.text(), "카메라 사진을 받지 못하고 있어요. 방금 전 화면이에요. 연결 끊김");
  await page.refresh(failure, 1);
  assert.match(webcam.text(), / 1분 전 화면이에요/);
  await page.refresh(failure, 11);
  assert.match(webcam.text(), / 12분 전 화면이에요/);
  // 카드 위 프린터 안내("프린터와 연결이 끊겼어요 … 상태예요")와 같은 말을 되풀이하지 않는다.
  assert.doesNotMatch(webcam.text(), /연결이 끊겼어요|상태예요/);
  assert.equal(webcam.image(), "blob:1");
  assert.deepEqual(page.revoked, []);
  assert.equal(page.requests, 4);
});

test("a new photo clears the notice, and a later failure counts from that photo", async () => {
  const page = openPage();
  const webcam = page.mount();
  await tick();
  await page.refresh(failure, 5);
  assert.match(webcam.text(), /5분 전 화면/);
  await page.refresh(photo, 1);
  assert.equal(webcam.text(), "LIVE");
  assert.equal(webcam.image(), "blob:2");
  assert.deepEqual(page.revoked, ["blob:1"]);
  await page.refresh(failure, 2);
  assert.match(webcam.text(), / 2분 전 화면이에요/);
});

test("the card and the detail dialog share one refresh loop and the same photo", async () => {
  const alone = openPage();
  alone.mount();
  await alone.advance(59_999);

  const page = openPage();
  const card = page.mount();
  await page.advance(10_000);
  const beforeOpen = page.requests;
  const dialog = page.mount();
  await tick();
  assert.equal(page.requests, beforeOpen, "Opening another camera must not send a request of its own");
  assert.equal(dialog.image(), card.image(), "Another camera must show the current photo at once");
  await page.advance(49_999);
  console.log("webcam requests in one simulated minute: card=" + alone.requests + "; card+dialog=" + page.requests);
  assert.equal(alone.requests, 30);
  assert.equal(page.requests, 30);
  assert.equal(dialog.image(), card.image());

  dialog.unmount();
  await page.advance(2000);
  assert.equal(page.requests, 31, "Closing the dialog must keep the card refreshing");
  assert(!page.revoked.includes(card.image()), "Closing the dialog must not revoke the photo in use");
});

test("the loop stops while no camera is on screen or the tab is hidden, and resumes without a burst", async () => {
  const page = openPage();
  const webcam = page.mount({ visible: false });
  await page.advance(10_000);
  assert.equal(page.requests, 0, "A camera that was never on screen must not be requested");

  webcam.show(true);
  await tick();
  assert.equal(page.requests, 1);
  for (const stop of [() => webcam.show(false), () => page.hide(true)]) {
    const before = page.requests;
    stop();
    assert.equal(page.timers, 0);
    await page.advance(60_000);
    assert.equal(page.requests, before);
    assert.equal(webcam.image(), "blob:" + before, "The last photo must stay");
    webcam.show(true);
    page.hide(false);
    await tick();
    assert.equal(page.requests, before + 1, "Coming back must refresh at once");
    for (let turn = 0; turn < 5; turn++) { webcam.show(false); webcam.show(true); page.hide(true); page.hide(false); }
    await page.advance(1999);
    assert.equal(page.requests, before + 1, "Repeated scrolling must keep the interval");
    await page.advance(1);
    assert.equal(page.requests, before + 2);
  }
});

test("leaving the page aborts the request and releases the photo, timer and listener", async () => {
  const page = openPage();
  const webcam = page.mount();
  await tick();
  let finish;
  page.respond(() => new Promise((done) => { finish = done; }));
  await page.advance(2000);
  webcam.unmount();
  assert.equal(page.signals.at(-1).aborted, true);
  finish(photo());
  await tick();
  assert.deepEqual(page.revoked, ["blob:1"]);
  assert.equal(page.timers, 0);
  assert.equal(page.visibility.size, 0);

  page.respond(photo);
  const next = page.mount();
  assert.equal(next.image(), undefined, "A new visit must not show a revoked photo");
  await tick();
  assert.equal(next.image(), "blob:2");
});
