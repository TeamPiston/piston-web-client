import { i18n } from "./lib/i18n-stub.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { runInThisContext } from "node:vm";
import { gzipSync } from "node:zlib";
import test from "node:test";
import ts from "typescript";

// 실제 three·R3F·drei 로더에 fetch 응답만 스트림으로 넣는다. CI처럼 네트워크가 없어도 돌고 WebGL은 쓰지 않는다.
const require = createRequire(import.meta.url);
globalThis.ProgressEvent ??= class ProgressEvent extends Event {
  constructor(type, init) {
    super(type);
    Object.assign(this, init);
  }
};

const store = { react: { useSyncExternalStore: (subscribe, getSnapshot) => ({ subscribe, getSnapshot }) } };
const modules = new Map();
function load(relative, stubs = {}) {
  if (modules.has(relative)) return modules.get(relative);
  const path = fileURLToPath(new URL("../src/" + relative, import.meta.url));
  const { outputText } = ts.transpileModule(readFileSync(path, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  });
  const exports = {};
  modules.set(relative, exports);
  runInThisContext("(function(require, exports) {\n" + outputText + "\n})", { filename: path })((name) => {
    if (Object.hasOwn(stubs, name)) return stubs[name];
    return require(name);
  }, exports);
  return exports;
}

const download = load("shared/ui/stl-download.ts", store);
const { useGLTF } = require("@react-three/drei/core/Gltf.cjs.js");
const glb = load("features/stl-viewer/model/use-glb-model.ts", {
  "@react-three/drei": { useGLTF }, "@/shared/ui/stl-preview": download,
});
const stl = load("shared/ui/stl-model.ts", { "./stl-download": download });

function makeGlb(padding) {
  const json = Buffer.from(JSON.stringify({ asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [] }] }).padEnd(100));
  const header = Buffer.alloc(20);
  const chunk = Buffer.alloc(8);
  header.write("glTF", 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(28 + json.length + padding, 8);
  header.writeUInt32LE(json.length, 12);
  header.write("JSON", 16);
  chunk.writeUInt32LE(padding, 0);
  chunk.write("BIN\0", 4);
  return Buffer.concat([header, json, chunk, Buffer.alloc(padding)]);
}
const model = makeGlb(3_000_000);
const cube = readFileSync(new URL("../public/models/cube.stl", import.meta.url));

const origin = "https://models.invalid";
const requests = [];
let respond;

/** 로더가 쓰는 전역 fetch를 이 검사 동안만 바꾼다. 요청이 끝나지 않아도 검사는 제한 시간에 실패로 끝난다. */
function downloadTest(name, run) {
  test(name, { timeout: 20_000 }, async () => {
    const originalFetch = globalThis.fetch;
    requests.length = 0;
    globalThis.fetch = async (request) => {
      const url = new URL(request.url);
      assert.equal(url.origin, origin);
      requests.push(url.pathname);
      return respond();
    };
    try { await run(); } finally { globalThis.fetch = originalFetch; }
  });
}

const CHUNK_SIZE = 250_000;
/** 본문을 나눠 보낸다. beforeChunk로 특정 위치에서 기다리거나 연결을 끊는다. */
const send = (body, headers = {}, beforeChunk) => () => {
  let sent = 0;
  return new Response(new ReadableStream({
    async pull(controller) {
      await beforeChunk?.(sent);
      if (sent >= body.length) return controller.close();
      const chunk = body.subarray(sent, sent + CHUNK_SIZE);
      sent += chunk.length;
      controller.enqueue(new Uint8Array(chunk));
    },
  }, { highWaterMark: 0 }), { headers });
};

/** 컴포넌트가 Suspense로 기다리는 것과 같은 방식으로 훅을 다시 부른다. */
async function settle(read) {
  for (let attempt = 0; attempt < 5; attempt++) {
    try { return read(); } catch (thrown) {
      if (typeof thrown?.then !== "function") throw thrown;
      await thrown;
    }
  }
  assert.fail("The model must be ready after its download settles");
}

function watch(url) {
  const { subscribe, getSnapshot } = download.useModelDownload(url);
  const seen = [];
  const stop = subscribe(() => {
    const value = getSnapshot();
    if (value !== (seen.at(-1) ?? null)) seen.push(value);
  });
  return { seen, stop, current: getSnapshot };
}

downloadTest("one GLB request reports MB and percent to every viewer and clears its progress", async () => {
  respond = send(model, { "Content-Length": model.length });
  const url = origin + "/known.glb";
  const views = [watch(url), watch(url)];
  const other = watch(origin + "/other.glb");
  const [first, second] = await Promise.all([settle(() => glb.useGlbModel(url)), settle(() => glb.useGlbModel(url))]);
  assert.equal(first, second);
  assert.equal(await settle(() => glb.useGlbModel(url)), first);
  assert.deepEqual(requests, ["/known.glb"], "showing progress and opening another viewer never downloads twice");
  for (const { seen, stop, current } of views) {
    const last = seen.at(-2);
    assert.deepEqual({ ...last }, { loadedMb: "3.0", totalMb: "3.0", percent: 100 });
    const percents = seen.slice(0, -1).map(({ percent }) => percent);
    assert.deepEqual(percents, percents.toSorted((a, b) => a - b));
    assert.equal(seen.at(-1), null);
    assert.equal(current(), null);
    stop();
  }
  assert.deepEqual(other.seen, []);
  other.stop();
});

downloadTest("a response without a usable total shows only the received amount", async () => {
  for (const [path, respondWith] of [
    ["/chunked.glb", send(model)],
    // fetch는 압축을 풀어서 주지만 Content-Length는 압축된 크기라 받은 양보다 작다.
    ["/gzip.glb", send(model, { "Content-Encoding": "gzip", "Content-Length": gzipSync(model).length })],
  ]) {
    respond = respondWith;
    const view = watch(origin + path);
    await settle(() => glb.useGlbModel(origin + path));
    const { loadedMb, totalMb, percent } = view.seen.at(-2);
    assert.deepEqual([loadedMb, totalMb, percent], ["3.0", null, null]);
    assert(view.seen.every((value) => value === null || value.percent === null));
    view.stop();
  }
});

downloadTest("a failed or interrupted GLB clears its progress and downloads again only after a retry", async () => {
  for (const [path, fail] of [
    ["/missing.glb", () => new Response(null, { status: 503 })],
    ["/broken.glb", send(model, { "Content-Length": model.length }, (sent) => {
      if (sent === 1_000_000) throw new TypeError("Fixture connection lost");
    })],
    ["/offline.glb", () => { throw new TypeError("Fixture network failure"); }],
  ]) {
    requests.length = 0;
    respond = fail;
    const url = origin + path;
    const view = watch(url);
    await assert.rejects(settle(() => glb.useGlbModel(url)), /Could not load/);
    assert.equal(view.current(), null);
    assert.deepEqual(view.seen.at(-2)?.loadedMb, path === "/broken.glb" ? "1.0" : undefined);
    await assert.rejects(settle(() => glb.useGlbModel(url)), /Could not load/);
    assert.deepEqual(requests, [path], "a failure is not retried automatically");

    respond = send(model, { "Content-Length": model.length });
    glb.clearFailedGlbModel(url);
    const loaded = await settle(() => glb.useGlbModel(url));
    // 함께 실패한 다른 미리보기에서 다시 시도해도 받은 모델을 그대로 쓴다.
    glb.clearFailedGlbModel(url);
    assert.equal(await settle(() => glb.useGlbModel(url)), loaded);
    assert.deepEqual(requests, [path, path]);
    view.stop();
  }
});

downloadTest("leaving the screen stops updates, and coming back reuses the same download", async () => {
  const paused = Promise.withResolvers();
  const resumed = Promise.withResolvers();
  respond = send(model, { "Content-Length": model.length }, (sent) => {
    if (sent !== 1_000_000) return;
    paused.resolve();
    return resumed.promise;
  });
  const url = origin + "/left.glb";
  const first = watch(url);
  const loading = settle(() => glb.useGlbModel(url));
  // 요청이 실패하면 기다리지 않고 바로 그 오류로 끝난다.
  await Promise.race([paused.promise, loading]);
  assert.equal(first.current().loadedMb, "1.0");
  first.stop();
  const seen = first.seen.length;
  const second = watch(url);
  assert.equal(second.current().percent, 33);
  resumed.resolve();
  await loading;
  assert.equal(first.seen.length, seen);
  assert.equal(second.current(), null);
  assert.deepEqual(requests, ["/left.glb"]);
  second.stop();
});

downloadTest("STL viewers and retry loaders report progress with one request each", async () => {
  respond = send(cube, { "Content-Length": cube.length });
  const url = origin + "/cube.stl";
  const view = watch(url);
  const geometry = await settle(() => stl.useStlModel(url));
  assert.equal(await settle(() => stl.useStlModel(url)), geometry);
  assert.equal(view.seen.at(-2).percent, 100);
  assert.equal(view.seen.at(-1), null);
  assert.deepEqual(requests, ["/cube.stl"]);
  const retryLoader = stl.createStlRetryLoader();
  assert.notEqual(await settle(() => stl.useStlModel(url, retryLoader)), geometry);
  assert.deepEqual(requests, ["/cube.stl", "/cube.stl"]);
  view.stop();
});

test("the loading cover shows the thumbnail first and describes progress without announcing every number", () => {
  let current = null;
  const states = [];
  const jsx = (type, props) => ({ type, props });
  const { StlLoading } = load("shared/ui/stl-loading.tsx", {
    react: { useState: () => [states[0], (value) => { states[0] = value; }] },
    "react/jsx-runtime": { jsx, jsxs: jsx }, "next/image": { default: "Image" },
    "@/shared/i18n": i18n, "./stl-download": { useModelDownload: () => current },
  });
  const nodes = (tree) => !tree || typeof tree !== "object" ? [] : Array.isArray(tree) ? tree.flatMap(nodes) : [tree, ...nodes(tree.props?.children)];
  const render = (thumbnailUrl) => {
    const all = nodes(StlLoading({ url: "/model.glb", thumbnailUrl }));
    return { image: all.find(({ type }) => type === "Image"), status: all.find(({ type }) => type === "p").props };
  };
  assert.equal(render().image, undefined);
  assert.equal(render().status.role, "status");
  assert.equal(render("/thumb.png").image.props.src, "/thumb.png");

  current = { loadedMb: "12.3", totalMb: "48.0", percent: 25 };
  const { status } = render("/thumb.png");
  assert.equal(status.role, "progressbar");
  assert.equal(status["aria-valuenow"], 25);
  assert.equal(status.children, "3D 모델 받는 중 · 12.3MB / 48.0MB (25%)");
  current = { loadedMb: "12.3", totalMb: null, percent: null };
  assert.equal(render().status.children, "3D 모델 받는 중 · 12.3MB");
  assert.equal(render().status["aria-valuenow"], undefined);
  current = { loadedMb: "48.0", totalMb: "48.0", percent: 100 };
  assert.equal(render().status.children, "3D 미리보기를 준비하고 있어요.");

  render("/thumb.png").image.props.onError();
  assert.equal(render("/thumb.png").image, undefined, "a broken thumbnail falls back to the text");
  assert.equal(render("/next.png").image.props.src, "/next.png");
});
