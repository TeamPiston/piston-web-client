import { i18n } from "./lib/i18n-stub.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { Script } from "node:vm";
import ts from "typescript";

const source = readFileSync(new URL("../src/features/printer-webcam/ui/printer-webcam.tsx", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
});
const tick = () => new Promise((done) => setImmediate(done));

// 실제 컴포넌트를 가짜 시계·타이머·사진 응답으로 실행한다. 네트워크 요청은 없다.
function mountWebcam(props = {}) {
  let now = Date.parse("2026-12-23T09:00:00Z");
  let index = 0, dirty = true, tree, timer, requests = 0, reply, blobs = 0;
  const slots = [];
  const revoked = [];
  const react = {
    useRef: (initial) => (slots[index] ??= { current: initial }, slots[index++]),
    useState(initial) {
      const i = index++;
      if (!(i in slots)) slots[i] = initial;
      return [slots[i], (next) => {
        // React처럼 값이 그대로면 다시 그리지 않는다.
        if (Object.is(slots[i], next)) return;
        slots[i] = next;
        dirty = true;
      }];
    },
    useEffect(effect) {
      const i = index++;
      slots[i] ??= { cleanup: effect() };
    },
  };
  const jsx = (type, elementProps) => ({ type, props: elementProps });
  const modules = {
    react,
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "next/image": { default: "Image", __esModule: true },
    "lucide-react": { Maximize2: "Maximize2" },
    "../api/webcam": { getWebcamSnapshot: async () => { requests++; return reply(); } },
  };
  const exports = {};
  class FakeDate extends Date { static now() { return now; } }
  new Script(outputText).runInNewContext({
    exports, AbortController, Date: FakeDate, document: { hidden: false },
    URL: { createObjectURL: () => "blob:" + ++blobs, revokeObjectURL: (url) => revoked.push(url) },
    require: (name) => name === "@/shared/i18n" ? i18n : modules[name] ?? assert.fail("Unexpected import: " + name),
    setTimeout: (callback, delay) => { timer = { callback, delay }; return timer; },
    clearTimeout: () => { timer = undefined; },
  });
  const render = () => {
    while (dirty) {
      dirty = false;
      index = 0;
      tree = exports.PrinterWebcam(props);
    }
    return tree;
  };
  const elements = (node) => Array.isArray(node) ? node.flatMap(elements)
    : node?.props ? [node, ...elements(node.props.children)] : [];
  const text = (node) => Array.isArray(node) ? node.map(text).join(" ")
    : node?.props ? text(node.props.children) : typeof node === "string" ? node : "";
  const settle = async () => { await tick(); render(); };
  return {
    revoked,
    async start(next) { reply = next; render(); await settle(); },
    async refresh(next, minutes = 0) {
      now += minutes * 60_000;
      reply = next;
      const { callback } = timer;
      timer = undefined;
      void callback();
      await settle();
    },
    text: () => text(render()).replace(/\s+/g, " ").trim(),
    image: () => elements(render()).find(({ type }) => type === "Image")?.props.src,
    get delay() { return timer?.delay; },
    get requests() { return requests; },
  };
}

const photo = () => ({ size: 1 });
const failure = () => { throw new Error("fixture"); };

test("a failure before the first photo keeps the existing message without a photo time", async () => {
  const webcam = mountWebcam();
  await webcam.start(failure);
  assert.equal(webcam.text(), "카메라에 연결할 수 없어요. 연결 끊김");
  assert.equal(webcam.image(), undefined);
  assert.equal(webcam.delay, 1000);
});

test("a failure after a photo keeps it and shows how old it is, updating while failures continue", async () => {
  const webcam = mountWebcam({ refreshMs: 2000 });
  await webcam.start(photo);
  assert.equal(webcam.text(), "LIVE");
  await webcam.refresh(failure);
  assert.equal(webcam.text(), "카메라 사진을 받지 못하고 있어요. 방금 전 화면이에요. 연결 끊김");
  await webcam.refresh(failure, 1);
  assert.match(webcam.text(), / 1분 전 화면이에요/);
  await webcam.refresh(failure, 11);
  assert.match(webcam.text(), / 12분 전 화면이에요/);
  // 카드 위 프린터 안내("프린터와 연결이 끊겼어요 … 상태예요")와 같은 말을 되풀이하지 않는다.
  assert.doesNotMatch(webcam.text(), /연결이 끊겼어요|상태예요/);
  assert.equal(webcam.image(), "blob:1");
  assert.deepEqual(webcam.revoked, []);
  assert.equal(webcam.delay, 2000);
  assert.equal(webcam.requests, 4);
});

test("a new photo clears the notice, and a later failure counts from that photo", async () => {
  const webcam = mountWebcam();
  await webcam.start(photo);
  await webcam.refresh(failure, 5);
  assert.match(webcam.text(), /5분 전 화면/);
  await webcam.refresh(photo, 1);
  assert.equal(webcam.text(), "LIVE");
  assert.equal(webcam.image(), "blob:2");
  assert.deepEqual(webcam.revoked, ["blob:1"]);
  await webcam.refresh(failure, 2);
  assert.match(webcam.text(), / 2분 전 화면이에요/);
});
