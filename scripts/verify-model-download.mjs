import { i18n } from "./lib/i18n-stub.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { runInThisContext } from "node:vm";
import { gzipSync } from "node:zlib";
import test, { after, before } from "node:test";
import ts from "typescript";

// 실제 three·R3F·drei 로더로 테스트용 임시 서버(127.0.0.1)의 모델을 받는다. 앱 서버와 WebGL은 쓰지 않는다.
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

const requests = [];
let respond;
let origin;
const server = createServer((request, response) => {
  requests.push(request.url);
  respond(request, response);
});
before(() => new Promise((resolve) => server.listen(0, "127.0.0.1", () => {
  origin = "http://127.0.0.1:" + server.address().port;
  resolve();
})));
after(() => { server.closeAllConnections(); server.close(); });

/** 컴포넌트가 Suspense로 기다리는 것과 같은 방식으로 훅을 다시 부른다. */
async function settle(read) {
  for (;;) {
    try { return read(); } catch (thrown) {
      if (typeof thrown?.then !== "function") throw thrown;
      await thrown;
    }
  }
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

const send = (body, headers = {}) => (_request, response) => {
  response.writeHead(200, headers);
  response.end(body);
};

test("one GLB request reports MB and percent to every viewer and clears its progress", async () => {
  requests.length = 0;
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

test("a response without a usable total shows only the received amount", async () => {
  for (const [path, respondWith] of [
    ["/chunked.glb", (_request, response) => { response.writeHead(200); response.write(model.subarray(0, 1_500_000)); response.end(model.subarray(1_500_000)); }],
    // 압축 응답의 Content-Length는 압축된 크기라 받은 양보다 작다.
    ["/gzip.glb", (() => { const body = gzipSync(model); return send(body, { "Content-Encoding": "gzip", "Content-Length": body.length }); })()],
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

test("a failed or interrupted GLB clears its progress and downloads again only after a retry", async () => {
  for (const [path, fail] of [
    ["/missing.glb", (_request, response) => { response.writeHead(503); response.end(); }],
    ["/broken.glb", (_request, response) => {
      response.writeHead(200, { "Content-Length": model.length });
      response.write(model.subarray(0, 1_000_000), () => setTimeout(() => response.destroy(), 20));
    }],
  ]) {
    requests.length = 0;
    respond = fail;
    const url = origin + path;
    const view = watch(url);
    await assert.rejects(settle(() => glb.useGlbModel(url)), /Could not load/);
    assert.equal(view.current(), null);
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

test("leaving the screen stops updates, and coming back reuses the same download", async () => {
  requests.length = 0;
  let finish;
  respond = (_request, response) => {
    response.writeHead(200, { "Content-Length": model.length });
    response.write(model.subarray(0, 1_000_000));
    finish = () => response.end(model.subarray(1_000_000));
  };
  const url = origin + "/left.glb";
  const first = watch(url);
  const loading = settle(() => glb.useGlbModel(url));
  while (first.current()?.loadedMb !== "1.0") await new Promise((resolve) => setTimeout(resolve, 5));
  first.stop();
  const seen = first.seen.length;
  const second = watch(url);
  assert.equal(second.current().percent, 33);
  finish();
  await loading;
  assert.equal(first.seen.length, seen);
  assert.equal(second.current(), null);
  assert.deepEqual(requests, ["/left.glb"]);
  second.stop();
});

test("STL viewers and retry loaders report progress with one request each", async () => {
  requests.length = 0;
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
