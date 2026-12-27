import { i18n } from "./lib/i18n-stub.mjs";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Script } from "node:vm";
import { Writable } from "node:stream";
import test from "node:test";
import * as React from "react";
import { renderToPipeableStream, renderToString } from "react-dom/server";
import { createRequire } from "node:module";
import * as reactJsx from "react/jsx-runtime";
import ts from "typescript";
import { STLLoader } from "three/examples/jsm/loaders/STLLoader.js";

function load(relative, stubs, jsxRuntime, globals = {}) {
  const path = fileURLToPath(new URL(relative, import.meta.url));
  const source = ts.transpileModule(readFileSync(path, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    fileName: path,
  }).outputText;
  const exports = {};
  const jsx = (type, props, key) => ({ type, props, key });
  new Script(source, { filename: path }).runInNewContext({ ...globals, exports, require(name) {
    if (name === "@/shared/i18n") return i18n;
    if (name === "react/jsx-runtime") return jsxRuntime ?? { jsx, jsxs: jsx };
    assert(Object.hasOwn(stubs, name), "Unexpected viewer dependency: " + name);
    return stubs[name];
  } });
  return exports;
}

function find(tree, type) {
  if (Array.isArray(tree)) return tree.map(child => find(child, type)).find(Boolean);
  if (tree && typeof tree === "object") return (typeof type === "function" ? type(tree) : tree.type === type) ? tree : find(typeof tree.props?.children === "function" ? tree.props.children() : tree.props?.children, type);
}

const { ArtworkModelPreview } = load("../src/features/stl-viewer/ui/artwork-model-preview.tsx", {
  react: { useState: initial => [typeof initial === "function" ? initial() : initial, () => {}],
    useRef: () => ({ current: null }), useEffect() {}, Suspense: "Suspense" },
  "@react-three/drei": { Center: "Center", OrbitControls: "OrbitControls" },
  "@react-three/fiber": { Canvas: "Canvas" }, "lucide-react": { Maximize2: "Maximize2", Minimize2: "Minimize2" },
  three: { MathUtils: {} }, "../model/use-stl-model": { useStlModel() {} }, "../model/use-glb-model": {},
  "@/shared/ui/stl-preview": { StlPreviewBoundary: "StlPreviewBoundary", StlLoading: "StlLoading" },
});

const { StlViewer } = load("../src/shared/ui/stl-viewer.tsx", {
  react: { Suspense: "Suspense" }, "@react-three/drei": { Center: "Center", OrbitControls: "OrbitControls" },
  "@react-three/fiber": { Canvas: "Canvas" }, "./stl-model": { useStlModel() {} },
  "./stl-preview-boundary": { StlPreviewBoundary: "StlPreviewBoundary" },
});

test("fullscreen position is explicit and independent of viewer variant", () => {
  for (const variant of ["detail", "detail-compact", "create"]) {
    const render = fullscreenButtonPosition => ArtworkModelPreview({ variant, stlUrl: "/model.stl", fullscreenButtonPosition });
    const bottom = find(render(undefined), "button");
    const top = find(render("top-right"), "button");
    assert.match(bottom.props.className, /bottom-4/);
    assert.doesNotMatch(bottom.props.className, /top-4/);
    assert.match(top.props.className, /top-4/);
    assert.doesNotMatch(top.props.className, /bottom-4/);
    assert.equal(find(render(undefined), "Canvas").props.camera.position[2], 42);
    assert.equal(find(render(undefined), "Canvas").props.frameloop, "demand");
  }
});

test("the model cover stays until the current file is drawn, and a retry also clears a failed GLB", () => {
  const states = [];
  const cleared = [];
  let index = 0;
  const effects = [];
  const { ArtworkModelPreview: Preview } = load("../src/features/stl-viewer/ui/artwork-model-preview.tsx", {
    react: {
      useState(initial) {
        const at = index++;
        if (!(at in states)) states[at] = typeof initial === "function" ? initial() : initial;
        return [states[at], (value) => { states[at] = value; }];
      },
      useRef: () => ({ current: null }), useEffect: (effect) => { effects.push(effect); },
      useMemo: () => ({ model: {}, fit: 1 }), Suspense: "Suspense",
    },
    "@react-three/drei": { Center: "Center", OrbitControls: "OrbitControls" },
    "@react-three/fiber": { Canvas: "Canvas" }, "lucide-react": {}, three: { MathUtils: {} },
    "../model/use-stl-model": { useStlModel: () => ({}) },
    "../model/use-glb-model": { useGlbModel: () => ({ scene: {} }), clearFailedGlbModel: (url) => cleared.push(url) },
    "@/shared/ui/stl-preview": { StlPreviewBoundary: "StlPreviewBoundary", StlLoading: "StlLoading" },
  });
  const render = (props) => {
    index = 0;
    return Preview({ stlUrl: "/model.stl", ...props });
  };
  const draw = (tree, name) => {
    const { type, props } = find(tree, (node) => node.type?.name === name);
    effects.length = 0;
    type(props);
    effects.forEach((effect) => effect());
  };
  const glb = { glbUrl: "/model.glb", thumbnailUrl: "/thumb.png" };
  const loading = find(render(glb), "StlLoading");
  assert.equal(loading.props.url, "/model.glb");
  assert.equal(loading.props.thumbnailUrl, "/thumb.png");
  find(render(glb), "StlPreviewBoundary").props.onRetry();
  assert.deepEqual(cleared, ["/model.glb"]);
  draw(render(glb), "GlbModel");
  assert.equal(find(render(glb), "StlLoading"), undefined);
  assert.equal(find(render({}), "StlLoading").props.url, "/model.stl", "a different file shows its own progress");
  find(render({}), "StlPreviewBoundary").props.onRetry();
  assert.equal(cleared.length, 1);
  draw(render({}), "StlMesh");
  assert.equal(find(render({}), "StlLoading"), undefined);
  states.length = 0;
  assert.equal(find(render({ ...glb, static: true }), "StlLoading"), undefined);
});

test("artwork detail gives the print dialog previews that fill its fixed-height slot", () => {
  const artwork = { id: "5", title: "Fixture", author: "maker", description: "", mine: false, colored: true,
    stlUrl: "/model.stl", glbUrl: "/model.glb" };
  const { ApiArtworkDetailPage } = load("../src/page-slices/artwork-detail/ui/api-artwork-detail-page.tsx", {
    react: { useState: initial => [initial?.status ? { status: "ready", artwork } : initial, () => {}], useEffect() {} },
    "lucide-react": { ArrowLeft: "ArrowLeft", Download: "Download" },
    "next/link": { default: "Link" },
    "next/navigation": { useRouter: () => ({}) },
    "@/entities/artwork": {}, "@/shared/api": {},
    "@/features/like-artwork": { ApiLikeButton: "ApiLikeButton" },
    "@/features/print-artwork": { PrintModelButton: "PrintModelButton" },
    "@/features/stl-viewer": { ArtworkModelPreview: "ArtworkModelPreview" },
    "@/widgets/header": { Header: "Header" },
  });
  const detail = find(ApiArtworkDetailPage({ id: "5" }), node => node.type?.name === "ArtworkDetail");
  const view = detail.type(detail.props);
  const paint = { labels: new Uint8Array([0]), colors: ["#ffffff"] };
  const print = find(view, "PrintModelButton").props;
  for (const [preview, expectedPaint] of [[print.preview, undefined], [print.renderColorPreview(paint), paint]]) {
    assert.equal(preview.props.stlUrl, artwork.stlUrl);
    assert.equal(preview.props.glbUrl, artwork.glbUrl);
    assert.equal(preview.props.paint, expectedPaint);
    const { className } = ArtworkModelPreview(preview.props).props;
    assert.match(className, /(^| )h-full( |$)/);
    assert.doesNotMatch(className, /min-h-|aspect-|clamp/, "The preview must not grow over the print options");
  }
  assert.match(ArtworkModelPreview(find(view, "ArtworkModelPreview").props).props.className, /aspect-\[4\/3\]/);
});

test("preview errors are bounded outside Canvas and keyed to the model URL", () => {
  const first = ArtworkModelPreview({ stlUrl: "/missing.stl" });
  const second = ArtworkModelPreview({ stlUrl: "/valid.stl" });
  const boundary = find(first, "StlPreviewBoundary");
  assert.equal(boundary.key, "/missing.stl");
  assert.equal(find(second, "StlPreviewBoundary").key, "/valid.stl");
  assert(find(boundary, "Canvas"));
  const staticPreview = ArtworkModelPreview({ stlUrl: "/model.stl", static: true });
  assert.equal(find(staticPreview, "StlPreviewBoundary").props.canRetry, false);
  assert.equal(find(staticPreview, "Canvas").props.frameloop, "demand");
  assert.equal(find(staticPreview, node => node.type?.name === "PreviewOrbitControls"), undefined);
  const externallyHandled = ArtworkModelPreview({ stlUrl: "/model.stl", recoverOnError: false });
  assert.equal(find(externallyHandled, "StlPreviewBoundary"), undefined);
  assert(find(externallyHandled, "Canvas"));

  const thumbnail = StlViewer({ url: "/model.stl", compact: true, interactive: false });
  assert(find(thumbnail, "StlPreviewBoundary"));
  assert.equal(find(thumbnail, "Canvas").props["aria-hidden"], true);
  assert.notEqual(thumbnail.props["aria-hidden"], true, "The retry UI must stay accessible");
});

test("STL retry loaders isolate successful data, preserve URLs and release only their own cache", () => {
  let fixture;
  const cache = new Map();
  const clears = [];
  const useLoader = (Loader, url) => {
    let entries = cache.get(Loader);
    if (!entries) cache.set(Loader, entries = new Map());
    if (!entries.has(url)) {
      try { if (fixture instanceof Error) throw fixture; entries.set(url, { geometry: (typeof Loader === "function" ? new Loader() : Loader).parse(fixture) }); }
      catch (error) { entries.set(url, { error }); }
    }
    const value = entries.get(url);
    if (value.error) throw value.error;
    return value.geometry;
  };
  useLoader.clear = (Loader, url) => {
    clears.push([Loader, url]);
    cache.get(Loader)?.delete(url);
  };
  const model = load("../src/shared/ui/stl-model.ts", {
    "@react-three/fiber": { useLoader }, "three/examples/jsm/loaders/STLLoader.js": { STLLoader }, "./stl-download": {},
  });
  class Component {
    constructor(props) { this.props = props; }
    setState(next) { this.state = { ...this.state, ...next }; }
  }
  const { StlPreviewBoundary } = load("../src/shared/ui/stl-preview-boundary.tsx", {
    react: { Component }, "./stl-model": model,
  });
  const url = "/same.stl?signature=unchanged";
  const read = loader => model.useStlModel(url, loader);
  const valid = readFileSync(new URL("../public/models/cube.stl", import.meta.url));
  const data = valid.buffer.slice(valid.byteOffset, valid.byteOffset + valid.byteLength);
  let retries = 0;
  const boundary = () => new StlPreviewBoundary({ url, onRetry: () => { retries++; }, children: loader => ({ type: "Canvas", props: { loader } }) });
  const retry = target => {
    target.setState(StlPreviewBoundary.getDerivedStateFromError());
    const failure = target.render();
    assert.equal(find(failure, "p").props.role, "alert");
    find(failure, "button").props.onClick();
    assert.equal(target.render().props.loader, target.state.retryLoader);
    return target.state.retryLoader;
  };
  const first = boundary();
  const second = boundary();
  fixture = new Error("404");
  assert.throws(() => read(), /404/);
  const firstLoader = retry(first);
  fixture = data;
  const successful = read(firstLoader);
  const secondLoader = retry(second);
  assert.notEqual(firstLoader, secondLoader);
  fixture = new Error("503");
  assert.throws(() => read(secondLoader), /503/);
  assert.equal(read(firstLoader), successful, "An unrelated rerender must keep the successful geometry");
  fixture = data;
  const recoveredLoader = retry(second);
  assert.equal(retries, 3);
  assert(read(recoveredLoader).getAttribute("position").count > 0);
  assert.equal(read(firstLoader), successful);
  second.componentWillUnmount();
  assert.equal(cache.get(recoveredLoader)?.has(url), false);
  assert.equal(read(firstLoader), successful);
  assert(clears.every(([loader, clearedUrl]) => [firstLoader, secondLoader, recoveredLoader].includes(loader) && clearedUrl === url));
  first.componentWillUnmount();
  assert.equal(cache.get(firstLoader)?.has(url), false);

  for (const value of [NaN, Infinity]) {
    const bytes = new ArrayBuffer(134);
    const view = new DataView(bytes);
    view.setUint32(80, 1, true);
    [value, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0].forEach((number, i) => view.setFloat32(84 + i * 4, number, true));
    fixture = bytes;
    assert.throws(() => read(model.createStlRetryLoader()), /valid triangles/);
    view.setFloat32(84, 0, true);
    view.setFloat32(96, value, true);
    assert.throws(() => read(model.createStlRetryLoader()), /valid triangles/);
  }
  const feedPreview = (paused) => find(StlViewer({ url, compact: true, paused }), "StlPreviewBoundary");
  const mountedFeedPreview = feedPreview(false);
  const feedBoundary = new StlPreviewBoundary(mountedFeedPreview.props);
  try {
    fixture = new Error("Feed STL load failed");
    assert.throws(() => read(model.createStlRetryLoader()), /Feed STL load failed/);
    feedBoundary.setState(StlPreviewBoundary.getDerivedStateFromError());
    for (const paused of [true, false]) {
      const nextPreview = feedPreview(paused);
      assert.equal(nextPreview.key, mountedFeedPreview.key);
      feedBoundary.props = nextPreview.props;
      assert.equal(find(feedBoundary.render(), "p").props.role, "alert");
    }
    fixture = data;
    find(feedBoundary.render(), "button").props.onClick();
    const loader = feedBoundary.state.retryLoader;
    assert(read(loader).getAttribute("position").count > 0);
    for (const paused of [true, false]) {
      feedBoundary.props = feedPreview(paused).props;
      const canvas = feedBoundary.render();
      assert.equal(canvas.props.frameloop, paused ? "never" : "always");
      assert.equal(find(canvas, node => node.type?.name === "StlMesh").props.loader, loader);
    }
  } finally {
    feedBoundary.componentWillUnmount();
  }

  fixture = new ArrayBuffer(1);
  assert.throws(() => read(model.createStlRetryLoader()));
  fixture = new TextEncoder().encode("solid empty\n" + " ".repeat(120) + "endsolid empty").buffer;
  assert.throws(() => read(model.createStlRetryLoader()), /valid triangles/);
  for (const file of [
    ...readdirSync(new URL("../public/", import.meta.url)).filter(name => name.endsWith(".stl")),
    ...readdirSync(new URL("../public/models/", import.meta.url)).filter(name => name.endsWith(".stl")).map(name => "models/" + name),
  ]) {
    const raw = readFileSync(new URL("../public/" + file, import.meta.url));
    fixture = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
    assert(read(model.createStlRetryLoader()).getAttribute("position").count >= 3);
  }
});

test("Artwork keeps short desktop overflow scrollable and uses a responsive preview width", () => {
  const { default: ArtworkDetailPage } = load("../src/page-slices/artwork-detail/ui/artwork-detail-page.tsx", {
    "lucide-react": {}, "next/navigation": { useRouter: () => ({}) }, "next/link": { default: "Link" },
    react: { useState: (initial) => [initial, () => {}] },
    "@/entities/printer": { usePrinterQuery: () => ({}) },
    "@/features/printer-management": { usePrinterActions: () => ({}) },
    "@/features/like-artwork": {}, "@/features/print-artwork": {},
    "@/features/stl-viewer": { ArtworkModelPreview: "ArtworkModelPreview" },
    "@/widgets/header": {}, "@/shared/mock/mock-data": { isMockModeEnabled: () => true },
    "./api-artwork-detail-page": { ApiArtworkDetailPage: "ApiArtworkDetailPage" },
  });
  const view = ArtworkDetailPage({ artwork: { title: "Artwork", stlUrl: "/model.stl" } });
  assert.match(find(view, "main").props.className, /lg:overflow-y-auto/);
  assert.doesNotMatch(find(view, "section").props.className, /lg:overflow-hidden/);
  const preview = ArtworkModelPreview(find(view, "ArtworkModelPreview").props);
  assert.match(preview.props.className, /\bisolate\b/);
  assert.match(preview.props.className, /lg:max-w-\[504px\]/);
  assert.doesNotMatch(preview.props.className, /lg:w-\[504px\]/);
});

function renderGeneratedPreview(tree, render) {
  if (Array.isArray(tree)) return tree.map((child) => renderGeneratedPreview(child, render));
  if (!tree?.props) return tree;
  if (tree.type?.name === "GeneratedPreview") return render(tree);
  return { ...tree, props: { ...tree.props, children: renderGeneratedPreview(tree.props.children, render) } };
}

test("Create loads the viewer only for a generated model and reserves its space", async () => {
  let loadViewer;
  let viewerImports = 0;
  const { PreviewPanel } = load("../src/page-slices/create/ui/components/preview-panel.tsx", {
    react: {
      Component: class {},
      memo: React.memo,
      Suspense: "Suspense",
      lazy(load) {
        loadViewer = load;
        return "ArtworkModelPreview";
      },
      useState: initialize => [initialize()],
    },
    "lucide-react": {},
    get "@/features/stl-viewer"() {
      viewerImports++;
      return { ArtworkModelPreview: "ArtworkModelPreview" };
    },
    "@/shared/ui": { PistonLogo: "PistonLogo" }, "@/shared/ui/stl-loading": { StlLoading: "StlLoading" },
  });
  const inputs = { modelParams: { stlUrl: "/model.stl" }, printSuccessPhase: "hidden" };
  const empty = PreviewPanel.type({ ...inputs, isGenerated: false });
  assert(find(empty, "PistonLogo"));
  assert.equal(find(empty, "Suspense"), undefined);
  assert.equal(viewerImports, 0);

  const generated = renderGeneratedPreview(PreviewPanel.type({ ...inputs, isGenerated: true }), ({ type, props }) => type(props));
  assert.equal(viewerImports, 0);
  const { fallback } = find(generated, "Suspense").props;
  assert.equal(find(fallback, "StlLoading").props.url, "/model.stl");
  const fallbackClasses = fallback.props.className.split(" ");
  assert(fallbackClasses.includes("h-full"));
  assert(fallbackClasses.includes("w-full"));
  assert(fallbackClasses.includes("rounded-[28px]"));
  const { default: viewer } = await loadViewer();
  assert.equal(viewerImports, 1);
  const props = find(generated, viewer).props;
  assert.equal(props.stlUrl, "/model.stl");
  assert.equal(props.fullscreenButtonPosition, "top-right");
  assert.equal(props.variant, "create");
});

function previewFixture() {
  const imports = [];
  const state = new Map();
  let component = "panel";
  class Component {
    constructor(props) { this.props = props; }
    setState(next) { this.state = { ...this.state, ...next }; }
  }
  const { PreviewPanel } = load("../src/page-slices/create/ui/components/preview-panel.tsx", {
    react: {
      Component, lazy: React.lazy, memo: React.memo, Suspense: "Suspense",
      useState(initialize) {
        const owner = component;
        if (!state.has(owner)) state.set(owner, initialize());
        return [state.get(owner), (update) => {
          state.set(owner, typeof update === "function" ? update(state.get(owner)) : update);
        }];
      },
    },
    "lucide-react": {},
    get "@/features/stl-viewer"() {
      return new Promise((resolve, reject) => {
        imports.push({
          succeed: () => resolve({ ArtworkModelPreview: "FixtureViewer" }),
          fail: () => reject(new Error("Fixture chunk failure")),
        });
      });
    },
    "@/shared/ui": { PistonLogo: "PistonLogo" }, "@/shared/ui/stl-loading": { StlLoading: "StlLoading" },
  });
  function render(props = {}) {
    component = "panel";
    const panel = PreviewPanel.type({
      isGenerated: true, cameraDistance: 42,
      modelParams: { stlUrl: "/fixture.stl" }, printSuccessPhase: "hidden", ...props,
    });
    let generatedMounted = false;
    const result = renderGeneratedPreview(panel, ({ type, props }) => {
      generatedMounted = true;
      component = "generated";
      return type(props);
    });
    if (!generatedMounted) state.delete("generated");
    return result;
  }
  const boundary = (tree) => find(tree, ({ type }) => typeof type?.getDerivedStateFromError === "function");
  return { imports, render, boundary };
}

// React owns the real lazy Promise and rejection state. The surrounding class
// lifecycle is driven here so a browser or a DOM package is not required.
function observeLazy(viewer) {
  let pending;
  try { viewer._init(viewer._payload); } catch (value) { pending = value; }
  assert.equal(typeof pending?.then, "function", "a fresh viewer must suspend");
  return pending.then(() => undefined, () => undefined);
}

for (const recoverPreviewErrors of [undefined, false]) {
  test("Create confines chunk errors and recovers from repeated failures; API=" + (recoverPreviewErrors === false), async () => {
    const f = previewFixture();
    const screen = (props) => f.render({ recoverPreviewErrors, ...props });
    const original = screen();
    const getLazy = (tree) => find(tree, "Suspense").props.children.type;
    const originalLazy = getLazy(original);
    const firstLoad = observeLazy(originalLazy);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(f.imports.length, 1);
    f.imports[0].fail();
    await firstLoad;
    let current = original;
    let currentLazy = originalLazy;

    for (let attempt = 0; attempt < 2; attempt++) {
      let loadError;
      try { currentLazy._init(currentLazy._payload); } catch (error) { loadError = error; }
      assert(loadError instanceof Error || typeof loadError?.message === "string");
      const entry = f.boundary(current);
      assert(entry, "the chunk error must be caught inside the preview");
      const boundary = new entry.type(entry.props);
      boundary.setState(entry.type.getDerivedStateFromError(loadError));
      const fallback = boundary.render();
      assert.match(find(fallback, "p").props.children, /뷰어를 불러오지 못했/);
      assert.match(fallback.props.className, /h-full.*w-full/);
      assert.equal(find(current, "a").props.href, "/fixture.stl");
      find(fallback, "button").props.onClick();
      current = screen();
      currentLazy = getLazy(current);
      assert.notEqual(currentLazy, originalLazy);
      assert.notEqual(f.boundary(current).key, entry.key);
      const retry = observeLazy(currentLazy);
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(f.imports.length, attempt + 2);
      if (attempt === 0) f.imports[1].fail();
      else f.imports[2].succeed();
      await retry;
    }

    assert.equal(currentLazy._init(currentLazy._payload), "FixtureViewer");
    assert.equal(getLazy(screen({ cameraDistance: 38 })), currentLazy, "zoom must keep the loaded Canvas instance");
    assert.equal(find(screen({ cameraDistance: 38 }), "Suspense").props.children.props.cameraDistance, 38);
    assert.equal(find(screen({ isGenerated: false }), "Suspense"), undefined);
    assert.equal(f.imports.length, 3);

    const stlError = new Error("Fixture STL decode failure");
    const entry = f.boundary(current);
    const boundary = new entry.type(entry.props);
    boundary.setState(entry.type.getDerivedStateFromError(stlError));
    assert.throws(() => boundary.render(), (error) => error === stlError,
      "STL errors must still reach the existing STL error handler");
  });
}

test("unmounting a preview during the import leaves the panel empty when the old Promise resolves", async () => {
  const f = previewFixture();
  const pending = observeLazy(find(f.render(), "Suspense").props.children.type);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.imports.length, 1);
  const empty = f.render({ isGenerated: false });
  assert.equal(f.boundary(empty), undefined);
  assert.equal(find(empty, "Suspense"), undefined);
  f.imports[0].succeed();
  await pending;
  assert(find(f.render({ isGenerated: false }), "PistonLogo"));
  assert.equal(f.imports.length, 1);
});

test("actual React rendering keeps the composer and model controls while the viewer module loads", async () => {
  let viewerImports = 0;
  let resolveViewer;
  const started = new Promise((resolve) => { resolveViewer = resolve; });
  const { PreviewPanel } = load("../src/page-slices/create/ui/components/preview-panel.tsx", {
    react: React,
    "lucide-react": new Proxy({}, { get: () => () => null }),
    "@/shared/ui": { PistonLogo: () => React.createElement("span", null, "PISTON") },
    "@/shared/ui/stl-loading": load("../src/shared/ui/stl-loading.tsx", {
      react: React, "next/image": {}, "./stl-download": { useModelDownload: () => null },
    }, reactJsx),
    get "@/features/stl-viewer"() {
      viewerImports++;
      return new Promise((resolve) => {
        resolveViewer(() => resolve({
          ArtworkModelPreview: ({ stlUrl }) => React.createElement("output", null, stlUrl),
        }));
      });
    },
  }, reactJsx);

  function render(isGenerated) {
    const workspace = React.createElement("main", null,
      React.createElement("textarea", { defaultValue: "Fixture composer draft" }),
      React.createElement(PreviewPanel, {
        isGenerated, printSuccessPhase: "hidden", modelParams: { stlUrl: "/fixture.stl" },
      }),
    );
    let startShell;
    const shell = new Promise((resolve) => { startShell = resolve; });
    const result = new Promise((resolve, reject) => {
      let html = "";
      const output = new Writable({ write(chunk, _encoding, done) { html += chunk.toString(); done(); } });
      output.on("finish", () => resolve(html));
      const stream = renderToPipeableStream(workspace, {
        onShellReady() { stream.pipe(output); startShell(() => html); },
        onError: reject,
      });
    });
    return { shell, result };
  }

  const empty = await render(false).result;
  assert.match(empty, /Fixture composer draft/);
  assert.equal(viewerImports, 0);
  const rendering = render(true);
  const shell = await rendering.shell;
  const finishImport = await started;
  assert.match(shell(), /3D 미리보기를 준비하고 있어요/);
  assert.match(shell(), /Fixture composer draft/);
  assert.match(shell(), /다운로드/);
  finishImport();
  const html = await rendering.result;
  assert.match(html, /<output>\/fixture\.stl<\/output>/);
  assert.equal(viewerImports, 1);
});

test("starting a new Create conversation discards the rejected lazy viewer", async () => {
  const f = previewFixture();
  const first = f.render({ modelParams: { stlUrl: "/first.stl" } });
  const rejectedViewer = find(first, "Suspense").props.children.type;
  const firstLoad = observeLazy(rejectedViewer);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.imports.length, 1);
  f.imports[0].fail();
  await firstLoad;
  assert.throws(() => rejectedViewer._init(rejectedViewer._payload),
    (error) => error.cause?.message === "Fixture chunk failure");

  const empty = f.render({ isGenerated: false });
  assert(find(empty, "PistonLogo"));
  assert.equal(f.boundary(empty), undefined);
  assert.equal(f.imports.length, 1);

  const next = { modelParams: { stlUrl: "/second.stl" } };
  const second = f.render(next);
  const freshViewer = find(second, "Suspense").props.children.type;
  assert.notEqual(freshViewer, rejectedViewer, "a new conversation must not inherit a rejected import");
  const secondLoad = observeLazy(freshViewer);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.imports.length, 2);
  f.imports[1].succeed();
  await secondLoad;
  assert.equal(freshViewer._init(freshViewer._payload), "FixtureViewer");

  const zoomed = f.render({ ...next, cameraDistance: 38 });
  const viewer = find(zoomed, "Suspense").props.children;
  assert.equal(viewer.type, freshViewer);
  assert.equal(f.boundary(zoomed).key, f.boundary(second).key);
  assert.equal(viewer.props.cameraDistance, 38);
  assert.equal(viewer.props.stlUrl, "/second.stl");
  assert.equal(find(zoomed, "a").props.href, "/second.stl");
  assert.equal(f.imports.length, 2);
});

function createFeedCard({ supportsIntersectionObserver = true, thumbnailUrl } = {}) {
  const observers = [];
  const frames = new Map();
  const states = [];
  const refs = [];
  let stateIndex = 0;
  let refIndex = 0;
  let effect;
  let effectDeps;
  let updates = 0;
  let frameId = 0;

  class Observer {
    constructor(callback, options) {
      this.callback = callback;
      this.options = options;
      this.disconnectCount = 0;
      observers.push(this);
    }
    observe(target) { this.target = target; }
    disconnect() { this.disconnectCount++; }
    deliver(...entries) { this.callback(entries); }
  }

  const { ArtworkCard } = load("../src/entities/artwork/ui/artwork-card.tsx", {
    react: {
      useRef: () => {
        const index = refIndex++;
        return refs[index] ??= { current: {} };
      },
      useEffect: (setup, deps) => { effect = setup; effectDeps = deps; },
      useState: initial => {
        const index = stateIndex++;
        states[index] ??= initial;
        return [states[index], value => {
          updates++;
          states[index] = value;
        }];
      },
    },
    "@/shared/ui": { ThumbnailImage: "ThumbnailImage" },
    "next/link": { default: "Link" },
    "./artwork-card-viewer": { ArtworkCardViewer: "StlViewer" },
  }, undefined, {
    window: supportsIntersectionObserver ? { IntersectionObserver: Observer } : {},
    IntersectionObserver: Observer,
    getComputedStyle: () => ({ getPropertyValue: name => {
      assert.equal(name, "--header-height");
      return "100px";
    } }),
    requestAnimationFrame: callback => { frames.set(++frameId, callback); return frameId; },
    cancelAnimationFrame: id => { frames.delete(id); },
  });

  let artwork = { id: "1", title: "Fixture", stlUrl: "/feed.stl?signature=fixture", thumbnailUrl };
  const render = () => {
    stateIndex = 0;
    refIndex = 0;
    return ArtworkCard({ artwork });
  };
  const view = render();
  return {
    artwork, observers, frames, view, render, mount: () => effect(),
    viewer: () => find(render(), "StlViewer")?.props,
    image: () => find(render(), "ThumbnailImage")?.props,
    show: next => { artwork = { ...artwork, ...next }; },
    get effectDeps() { return effectDeps; },
    get updates() { return updates; },
  };
}

const visibleEntry = { isIntersecting: true, intersectionRect: { width: 20, height: 5 } };
const edgeEntry = { isIntersecting: true, intersectionRect: { width: 20, height: 0 } };
const outsideEntry = { isIntersecting: false, intersectionRect: { width: 0, height: 0 } };

test("Feed separates near-viewport mounting from visible frame rendering", () => {
  const card = createFeedCard();
  assert.equal(card.viewer(), undefined);
  const cleanup = card.mount();
  const [proximity, visibility] = card.observers;
  assert.equal(proximity.options.rootMargin, "200px");
  assert(visibility, "Rendering needs an ongoing visibility observer");
  assert.equal(visibility.options.rootMargin, "-100px 0px 0px");
  assert(visibility.options.threshold > 0);
  assert.equal(visibility.target, find(card.view, "Link").props.ref.current);
  assert.notEqual(visibility.target, proximity.target);

  proximity.deliver(outsideEntry);
  assert.equal(card.viewer(), undefined);
  proximity.deliver(visibleEntry);
  assert.equal(proximity.disconnectCount, 1);
  assert.equal(card.viewer().paused, true);
  visibility.deliver(edgeEntry);
  assert.equal(card.viewer().paused, true);

  for (let pass = 0; pass < 3; pass++) {
    // The latest record controls rendering during a quick scroll reversal.
    visibility.deliver(outsideEntry, visibleEntry);
    assert.equal(card.viewer().paused, false);
    assert.equal(card.viewer().url, card.artwork.stlUrl);
    const updates = card.updates;
    visibility.deliver(visibleEntry);
    assert.equal(card.updates, updates);
    visibility.deliver(visibleEntry, pass === 0 ? edgeEntry : outsideEntry);
    assert.equal(card.viewer().paused, true);
  }
  assert.equal(visibility.disconnectCount, 0);
  cleanup();
  assert.equal(visibility.disconnectCount, 1);
});

test("Feed ignores queued observer callbacks after cleanup and resets on a new card", () => {
  const card = createFeedCard();
  const cleanup = card.mount();
  const [oldProximity, oldVisibility] = card.observers;
  cleanup();

  // Replay the setup and cleanup order used by Strict Mode.
  const cleanupReplay = card.mount();
  const [proximity, visibility] = card.observers.slice(2);
  oldProximity.deliver(visibleEntry);
  oldVisibility.deliver(visibleEntry);
  assert.equal(card.updates, 0);
  assert.equal(card.viewer(), undefined);

  visibility.deliver(visibleEntry);
  proximity.deliver(visibleEntry);
  assert.equal(card.viewer().paused, false);
  cleanupReplay();
  const updates = card.updates;
  visibility.deliver(outsideEntry);
  assert.equal(card.updates, updates);

  // Search removal and restoration mounts a new card with the same fixture.
  const restored = createFeedCard();
  assert.equal(restored.viewer(), undefined);
  const cleanupRestored = restored.mount();
  restored.observers[0].deliver(visibleEntry);
  assert.equal(restored.viewer().paused, true);
  cleanupRestored();
});

test("Feed retains the existing drawing behavior without IntersectionObserver", () => {
  const card = createFeedCard({ supportsIntersectionObserver: false });
  const cleanup = card.mount();
  assert.equal(card.viewer(), undefined);
  const queued = [...card.frames.values()][0];
  cleanup();
  assert.equal(card.frames.size, 0);
  queued();
  assert.equal(card.updates, 0);

  const cleanupReplay = card.mount();
  [...card.frames.values()][0]();
  assert.equal(card.viewer().paused, false);
  assert.equal(card.observers.length, 0);
  cleanupReplay();
});

const cardLayout = tree => {
  const link = find(tree, "Link");
  return { size: tree.props.className, href: link.props.href, label: link.props["aria-label"], link: link.props.className };
};

test("Feed shows a lazy uncropped thumbnail without preparing or mounting the 3D viewer", () => {
  const card = createFeedCard({ thumbnailUrl: "https://files.invalid/first.png" });
  const { onError, ...image } = card.image();
  assert.equal(typeof onError, "function");
  assert.deepEqual({ ...image }, {
    src: "https://files.invalid/first.png", fill: true, sizes: "192px", loading: "lazy", className: "object-contain",
  });
  assert.equal(card.mount(), undefined);
  assert.equal(card.observers.length, 0, "A thumbnail card must never schedule an STL download");
  assert.equal(card.frames.size, 0);
  assert.equal(card.viewer(), undefined);
  assert.deepEqual(cardLayout(card.view), cardLayout(createFeedCard().view));
  assert.equal(cardLayout(card.view).label, "Fixture 작품 상세 보기");
});

test("Feed keeps the 3D preview for an artwork without a thumbnail", () => {
  const card = createFeedCard();
  assert.equal(card.image(), undefined);
  const cleanup = card.mount();
  card.observers[0].deliver(visibleEntry);
  assert.equal(card.viewer().url, card.artwork.stlUrl);
  cleanup();
});

test("Feed falls back to 3D when a thumbnail fails and retries the next artwork's thumbnail", () => {
  const card = createFeedCard({ thumbnailUrl: "https://files.invalid/broken.png" });
  const imageDeps = [...card.effectDeps];
  card.mount();
  card.image().onError();
  assert.equal(card.image(), undefined);
  assert.notDeepEqual([...card.effectDeps], imageDeps, "The fallback must start the viewport observers");
  assert.equal(card.viewer(), undefined, "The fallback stays lazy until the card is near the viewport");
  const cleanup = card.mount();
  card.observers[0].deliver(visibleEntry);
  assert.equal(card.viewer().url, card.artwork.stlUrl);
  cleanup();

  card.show({ id: "2", stlUrl: "/second.stl", thumbnailUrl: "https://files.invalid/second.png" });
  assert.equal(card.image().src, "https://files.invalid/second.png");
  assert.equal(card.viewer(), undefined);
  assert.deepEqual([...card.effectDeps], imageDeps);
});

test("Feed card downloads three.js only when its 3D preview mounts and can retry a failed download", async () => {
  let state = [];
  let index = 0;
  let effect;
  const imports = [];
  let fail = true;
  const { ArtworkCardViewer } = load("../src/entities/artwork/ui/artwork-card-viewer.tsx", {
    react: {
      useState: initial => {
        const slot = index++;
        state[slot] ??= initial;
        return [state[slot], value => { state[slot] = typeof value === "function" ? value(state[slot]) : value; }];
      },
      useEffect: setup => { effect = setup; },
    },
    get "@/shared/ui/stl-preview"() {
      imports.push(fail);
      if (fail) throw new Error("ChunkLoadError");
      return { StlViewer: "StlViewer" };
    },
  });
  const render = (paused = false) => { index = 0; return ArtworkCardViewer({ url: "/feed.stl", paused }); };
  const settle = () => new Promise(resolve => setImmediate(resolve));

  assert.match(render().props.className, /bg-\[#f6f6f6\]/);
  assert.equal(imports.length, 0, "Rendering alone must not request the viewer");
  effect();
  await settle();
  assert.equal(find(render(), "p").props.role, "alert");
  assert.equal(effect(), undefined, "A failed download waits for the user");
  assert.equal(imports.length, 1);

  find(render(), "button").props.onClick();
  fail = false;
  assert.equal(find(render(), "button"), undefined);
  effect();
  await settle();
  assert.equal(imports.length, 2);
  assert.deepEqual({ ...find(render(true), "StlViewer").props }, {
    url: "/feed.stl", compact: true, autoRotate: true, interactive: false, paused: true,
  });

  state = [];
  render();
  effect()();
  await settle();
  assert.deepEqual(state, [null, false], "An unmounted card ignores a late download");
});

test("Feed's first load does not include the 3D viewer", () => {
  const read = name => readFileSync(new URL("../src/entities/artwork/ui/" + name, import.meta.url), "utf8");
  assert.doesNotMatch(read("artwork-card.tsx"), /stl-preview|@react-three|from "three/);
  assert.doesNotMatch(read("artwork-card-viewer.tsx"), /^import .*(stl-preview|@react-three|"three)/m);
});

test("STL viewer switches frame policy without changing the Canvas or retry boundary identity", () => {
  const url = "/feed.stl?signature=fixture";
  const existing = StlViewer({ url });
  assert.equal(find(existing, "Canvas").props.frameloop, "always");
  assert.equal(find(existing, "OrbitControls").props.enableRotate, true);

  const retryLoader = {};
  for (const paused of [true, false, true, false]) {
    const view = StlViewer({ url, paused, compact: true, autoRotate: true, interactive: false });
    const boundary = find(view, "StlPreviewBoundary");
    assert.equal(boundary.key, url);
    assert.equal(boundary.props.url, url);
    const canvas = boundary.props.children(retryLoader);
    assert.equal(canvas.type, "Canvas");
    assert.equal(canvas.key, undefined);
    assert.equal(canvas.props.frameloop, paused ? "never" : "always");
    const controls = find(canvas, "OrbitControls");
    assert.equal(controls.key, undefined);
    assert.equal(controls.props.autoRotate, true);
    assert.equal(controls.props.enableRotate, false);
    assert.equal(find(canvas, node => node.type?.name === "StlMesh").props.loader, retryLoader);
  }
});

test("R3F stops settled frames offscreen and resumes an already loaded model", async (t) => {
  const { createRoot } = await import("@react-three/fiber");
  const { OrbitControls } = await import("three-stdlib");
  const { Mesh } = await import("three");

  const previousRaf = globalThis.requestAnimationFrame;
  const previousCancel = globalThis.cancelAnimationFrame;
  t.after(() => {
    if (previousRaf) globalThis.requestAnimationFrame = previousRaf;
    else delete globalThis.requestAnimationFrame;
    if (previousCancel) globalThis.cancelAnimationFrame = previousCancel;
    else delete globalThis.cancelAnimationFrame;
  });
  const callbacks = new Map();
  let nextId = 0;
  let time = 100;
  t.mock.method(performance, "now", () => time);
  globalThis.requestAnimationFrame = callback => {
    callbacks.set(++nextId, callback);
    return nextId;
  };
  globalThis.cancelAnimationFrame = id => { callbacks.delete(id); };
  function step() {
    time += 16;
    const queued = [...callbacks.values()];
    callbacks.clear();
    for (const callback of queued) callback(time);
  }

  // The real R3F scheduler drives a renderer substitute without a WebGL context.
  const canvas = {};
  const rendered = [];
  const gl = { domElement: canvas, render: scene => rendered.push([...scene.children]), setPixelRatio() {}, setSize() {} };
  const root = createRoot(canvas);
  let onCreated;
  const created = new Promise(resolve => { onCreated = resolve; });
  const configure = (paused) => {
    const viewer = StlViewer({ url: "/feed.stl", compact: true, autoRotate: true, interactive: false, paused });
    const { frameloop, camera } = find(viewer, "Canvas").props;
    return root.configure({ gl, camera, frameloop, size: { width: 200, height: 120 }, onCreated });
  };

  try {
    await configure(true);
    const store = root.render(null);
    await created;
    const { camera, scene, invalidate } = store.getState();
    const controls = new OrbitControls(camera);
    controls.autoRotate = true;
    controls.autoRotateSpeed = 0.8;
    const onChange = () => invalidate();
    controls.addEventListener("change", onChange);
    const deltas = [];
    const unsubscribe = store.getState().internal.subscribe({
      current: (_state, delta) => { deltas.push(delta); controls.update(); },
    }, -1, store);
    try {
      step();
      const fixture = readFileSync(new URL("../public/models/cube.stl", import.meta.url));
      const bytes = fixture.buffer.slice(fixture.byteOffset, fixture.byteOffset + fixture.byteLength);
      const model = await Promise.resolve().then(() => new Mesh(new STLLoader().parse(bytes)));
      scene.add(model);
      invalidate();
      step();
      assert.equal(rendered.length, 0, "An STL finishing offscreen must not draw");

      await configure(false);
      step();
      assert.deepEqual(rendered.at(-1), [model]);
      await configure(true);
      step();
      step();
      const pausedAt = rendered.length;
      const position = camera.position.clone();
      time += 10_000;
      step();
      assert.equal(rendered.length, pausedAt);
      assert(camera.position.equals(position));

      await configure(false);
      step();
      assert.equal(rendered.length, pausedAt + 1);
      assert.deepEqual(rendered.at(-1), [model]);
      assert.equal(store.getState().gl, gl);
      assert.equal(store.getState().camera, camera);
      assert.equal(store.getState().scene, scene);
      assert(deltas.at(-1) >= 0 && deltas.at(-1) <= 0.02);
      const movement = camera.position.distanceTo(position);
      assert(movement > 0 && movement < 1, "Resuming must advance rotation by one frame");
    } finally {
      unsubscribe();
      controls.removeEventListener("change", onChange);
      controls.dispose();
    }
  } finally {
    // Finish root removal and the global scheduler's queued frame before restoring RAF.
    const previousAct = globalThis.IS_REACT_ACT_ENVIRONMENT;
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    try {
      await React.act(async () => { root.unmount(); });
      step();
    } finally {
      if (previousAct === undefined) delete globalThis.IS_REACT_ACT_ENVIRONMENT;
      else globalThis.IS_REACT_ACT_ENVIRONMENT = previousAct;
    }
  }
});

test("interactive previews wake on model, camera and input changes and settle back to idle", async (t) => {
  // Use the installed R3F reconciler and Drei controls. Replace only the DOM,
  // WebGL renderer and network-dependent STL loader with local fixtures.
  const require = createRequire(import.meta.url);
  const fiber = require("@react-three/fiber");
  const three = require("three");
  const { Center } = require("@react-three/drei/core/Center.cjs.js");
  const { OrbitControls } = require("@react-three/drei/core/OrbitControls.cjs.js");
  fiber.extend({
    AmbientLight: three.AmbientLight, DirectionalLight: three.DirectionalLight,
    Group: three.Group, Mesh: three.Mesh, MeshStandardMaterial: three.MeshStandardMaterial,
  });

  const previous = {
    requestAnimationFrame: globalThis.requestAnimationFrame,
    cancelAnimationFrame: globalThis.cancelAnimationFrame,
    IS_REACT_ACT_ENVIRONMENT: globalThis.IS_REACT_ACT_ENVIRONMENT,
  };
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
  });
  const callbacks = new Map();
  let nextId = 0;
  let time = 100;
  t.mock.method(performance, "now", () => time);
  globalThis.requestAnimationFrame = callback => {
    callbacks.set(++nextId, callback);
    return nextId;
  };
  globalThis.cancelAnimationFrame = id => callbacks.delete(id);
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  function step(elapsed = 16) {
    time += elapsed;
    const queued = [...callbacks.values()];
    callbacks.clear();
    for (const callback of queued) callback(time);
  }
  function settle(elapsed = 16) {
    for (let i = 0; callbacks.size && i < 500; i++) step(elapsed);
    assert.equal(callbacks.size, 0, "Settled scene must stop requesting animation frames");
  }

  function eventTarget() {
    const listeners = new Map();
    return {
      listeners,
      addEventListener(type, listener) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(listener);
      },
      removeEventListener(type, listener) { listeners.get(type)?.delete(listener); },
      emit(type, event) {
        for (const listener of listeners.get(type) ?? []) listener({ type, preventDefault() {}, ...event });
      },
      listenerCount(type) {
        return type ? (listeners.get(type)?.size ?? 0) : [...listeners.values()].reduce((sum, set) => sum + set.size, 0);
      },
    };
  }
  const ownerDocument = { ...eventTarget(), hidden: false };
  const canvas = {
    ...eventTarget(), ownerDocument, style: {}, clientWidth: 300, clientHeight: 200,
    releasePointerCapture() {},
  };
  const renders = [];
  const sizes = [];
  const gl = {
    domElement: canvas,
    render(scene) {
      const models = [];
      scene.traverseVisible(object => { if (object.isMesh) models.push(object); });
      renders.push(models);
    },
    setPixelRatio() {},
    setSize(width, height) { sizes.push([width, height]); },
  };

  const raw = readFileSync(new URL("../public/models/cube.stl", import.meta.url));
  const geometry = new STLLoader().parse(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
  const replacement = geometry.clone();
  let finishLoad;
  const pendingGeometry = new Promise(resolve => { finishLoad = resolve; });
  let canvasProps;
  const { ArtworkModelPreview: InteractivePreview } = load("../src/features/stl-viewer/ui/artwork-model-preview.tsx", {
    react: React,
    "@react-three/fiber": { ...fiber, Canvas: props => { canvasProps = props; return null; } },
    "@react-three/drei": { Center, OrbitControls },
    "lucide-react": { Maximize2: () => null, Minimize2: () => null },
    three,
    "../model/use-stl-model": {
      useStlModel: url => url === "/initial.stl" ? React.use(pendingGeometry) : replacement,
    },
    "../model/use-glb-model": {},
    "@/shared/ui/stl-preview": { StlLoading: () => null },
  }, reactJsx, { performance, document: ownerDocument });
  function sceneProps(props = {}) {
    renderToString(React.createElement(InteractivePreview, {
      stlUrl: "/initial.stl", variant: "create", recoverOnError: false, ...props,
    }));
    return canvasProps;
  }

  const first = sceneProps();
  const root = fiber.createRoot(canvas);
  let store;
  const commit = async props => {
    await React.act(async () => { store = root.render(props.children); });
  };
  try {
    await root.configure({ gl, camera: first.camera, frameloop: first.frameloop, size: { width: 300, height: 200 } });
    await commit(first);
    const { camera, scene, controls } = store.getState();
    assert(controls?.enableDamping);
    assert.equal(store.getState().internal.subscribers.length, 2);

    settle();
    assert.equal(store.getState().frameloop, "demand");
    assert.equal(renders.at(-1).length, 0);
    let count = renders.length;
    step(10_000);
    assert.equal(renders.length, count, "Waiting for a suspended STL must remain idle");
    await React.act(async () => { finishLoad(geometry); await pendingGeometry; });
    settle();
    assert(renders.length > count, "Resolving a suspended STL must request a frame");
    assert.equal(renders.at(-1)[0].geometry, geometry);
    const mesh = renders.at(-1)[0];

    const initialDistance = controls.getDistance();
    count = renders.length;
    step(10_000);
    assert.equal(renders.length, count, "Loaded idle model must not render");
    await commit(sceneProps({ cameraDistance: 38 }));
    assert(callbacks.size > 0, "A zoom button must wake an idle canvas");
    step();
    const firstMovement = initialDistance - controls.getDistance();
    assert(firstMovement > 0 && firstMovement < 2, "Idle elapsed time must not snap the zoom to its target");
    await commit(sceneProps({ cameraDistance: 34 }));
    // At a high refresh rate, the final steps can be smaller than the controls change threshold.
    settle(8);
    assert(Math.abs(controls.getDistance() - (initialDistance - 8)) < 1e-6, "Consecutive zoom targets must settle exactly");
    assert.equal(renders.at(-1)[0], mesh);
    count = renders.length;
    step(10_000);
    assert.equal(renders.length, count);

    // Repeat the consecutive zoom with slow frames, while keeping the prior high-refresh regression.
    await commit(sceneProps({ cameraDistance: 38 }));
    step();
    await commit(sceneProps({ cameraDistance: 42 }));
    const slowZoomStart = time;
    const beforeSlowFrame = controls.getDistance();
    step(100);
    const afterSlowFrame = controls.getDistance();
    settle(100);
    t.diagnostic("100ms frame interval: consecutive zoom settled in " + (time - slowZoomStart) + "ms (simulated clock)");
    assert(Math.abs(controls.getDistance() - initialDistance) < 1e-6);
    assert(Math.abs(afterSlowFrame - three.MathUtils.damp(beforeSlowFrame, initialDistance, 10, 0.1)) < 1e-6,
      "Active zoom must use the actual elapsed time between slow frames");
    count = renders.length;
    step(10_000);
    assert.equal(renders.length, count, "Slow zoom completion must return to idle");

    const intervals = [8.3, 16.7, 33.3, 50, 100, 200, 249, 250, 251, 300, 499, 500, 501];
    const timingResults = [];
    for (const interval of intervals) {
      await commit(sceneProps({ cameraDistance: 38 }));
      step();
      await commit(sceneProps({ cameraDistance: 34 }));
      const started = time;
      const target = initialDistance - 8;
      const beforeFrame = controls.getDistance();
      step(interval);
      const afterFrame = controls.getDistance();
      settle(interval);
      const remaining = Math.abs(beforeFrame - target);
      const expected = three.MathUtils.damp(beforeFrame, target, 10, interval / 1000);
      timingResults.push({
        interval, duration: time - started,
        progress: Math.abs(afterFrame - beforeFrame) / remaining,
        expectedProgress: Math.abs(expected - beforeFrame) / remaining,
        requiredTime: Math.log(remaining / 0.01) * 100,
      });
      assert(Math.abs(controls.getDistance() - target) < 1e-6);
      await commit(sceneProps({ cameraDistance: 42 }));
      settle();
      assert(Math.abs(controls.getDistance() - initialDistance) < 1e-6);
    }
    for (const result of timingResults) {
      t.diagnostic(result.interval + "ms interval: " + result.duration.toFixed(1) +
        "ms to settle; first frame " + (result.progress * 100).toFixed(2) + "% (simulated clock)");
    }
    for (const { interval, duration, progress, expectedProgress, requiredTime } of timingResults) {
      assert(Math.abs(progress - expectedProgress) < 1e-6, "Active interpolation must reflect " + interval + "ms");
      assert(duration >= requiredTime - 1e-6 && duration <= requiredTime + 2 * interval + 1e-6,
        "Completion must track elapsed time, allowing frame quantization and a final control redraw");
    }

    await commit(sceneProps({ cameraDistance: 34 }));
    step();
    const variableTarget = initialDistance - 8;
    for (const interval of [8.3, 33.3, 100, 249, 251, 50, 300, 16.7]) {
      if (!callbacks.size) break;
      const beforeFrame = controls.getDistance();
      const expected = three.MathUtils.damp(beforeFrame, variableTarget, 10, interval / 1000);
      step(interval);
      assert(Math.abs(controls.getDistance() - (Math.abs(expected - variableTarget) < 0.01 ? variableTarget : expected)) < 1e-6,
        "Irregular frame intervals must continue interpolation without a boundary discontinuity");
    }
    settle();
    assert(Math.abs(controls.getDistance() - variableTarget) < 1e-6);
    await commit(sceneProps({ cameraDistance: 42 }));
    settle();
    assert(Math.abs(controls.getDistance() - initialDistance) < 1e-6);

    // Ignore a long suspension even if the zoom has already started before the pause.
    await commit(sceneProps({ cameraDistance: 34 }));
    const beforeWake = controls.getDistance();
    step();
    const afterWake = controls.getDistance();
    assert(Math.abs(afterWake - three.MathUtils.damp(beforeWake, initialDistance - 8, 10, 0.016)) < 1e-6,
      "Time spent idle before the zoom request must not be counted toward the first step");
    step();
    const beforePause = controls.getDistance();
    step(10_000);
    const afterPause = controls.getDistance();
    assert(afterPause < beforePause && afterPause > (beforePause + initialDistance - 8) / 2,
      "A background pause during zoom must not snap the camera to its target");
    step(10_000);
    const afterSecondPause = controls.getDistance();
    assert(afterSecondPause < afterPause && afterSecondPause > (afterPause + initialDistance - 8) / 2,
      "An isolated stall must not become a new full-duration frame budget");
    settle();
    assert(Math.abs(controls.getDistance() - (initialDistance - 8)) < 1e-6);
    count = renders.length;
    step(10_000);
    assert.equal(renders.length, count, "A resumed zoom must also return to idle");

    // Unlike a slow visible frame, a visibility transition establishes an actual pause.
    assert.equal(ownerDocument.listenerCount("visibilitychange"), 1);
    await commit(sceneProps({ cameraDistance: 42 }));
    step();
    const beforeHidden = controls.getDistance();
    ownerDocument.hidden = true;
    ownerDocument.emit("visibilitychange", {});
    step(10_000);
    assert.equal(controls.getDistance(), beforeHidden, "A hidden page must not advance button zoom");
    settle();
    assert.equal(callbacks.size, 0);
    ownerDocument.hidden = false;
    ownerDocument.emit("visibilitychange", {});
    assert(callbacks.size > 0, "Visibility restoration must wake the pending zoom");
    step();
    assert(Math.abs(controls.getDistance() - three.MathUtils.damp(beforeHidden, initialDistance, 10, 0.016)) < 1e-6,
      "Only time after visibility restoration contributes to the first resumed frame");
    settle();
    assert(Math.abs(controls.getDistance() - initialDistance) < 1e-6);
    count = renders.length;
    step(10_000);
    assert.equal(renders.length, count, "Visibility restoration must not create a perpetual loop");

    await commit(sceneProps({ cameraDistance: 34 }));
    step();
    const beforeExtremeFrame = controls.getDistance();
    step(1000);
    assert(controls.getDistance() < beforeExtremeFrame);
    step(1000);
    assert(Math.abs(controls.getDistance() - variableTarget) < 1e-6,
      "The observed sustained cadence should be incorporated instead of extending every slow frame");
    settle(1000);
    await commit(sceneProps({ cameraDistance: 42 }));
    settle();

    ownerDocument.hidden = true;
    ownerDocument.emit("visibilitychange", {});
    const hiddenIdleDistance = controls.getDistance();
    await commit(sceneProps({ cameraDistance: 34 }));
    assert.equal(callbacks.size, 0, "A zoom requested while hidden must wait for visibility");
    step(10_000);
    assert.equal(controls.getDistance(), hiddenIdleDistance);
    ownerDocument.hidden = false;
    ownerDocument.emit("visibilitychange", {});
    assert(callbacks.size > 0);
    settle();
    assert(Math.abs(controls.getDistance() - variableTarget) < 1e-6);
    ownerDocument.hidden = true;
    ownerDocument.emit("visibilitychange", {});
    ownerDocument.hidden = false;
    ownerDocument.emit("visibilitychange", {});
    assert.equal(callbacks.size, 0, "A visibility transition with no pending zoom must stay idle");

    const pointer = (pointerId, pointerType, x, y) => ({
      pointerId, pointerType, button: 0, clientX: x, clientY: y, pageX: x, pageY: y,
    });
    await commit(sceneProps({ cameraDistance: 30 }));
    step();
    const interruptedDistance = controls.getDistance();
    canvas.emit("pointerdown", pointer(1, "mouse", 100, 100));
    ownerDocument.emit("pointermove", pointer(1, "mouse", 125, 115));
    ownerDocument.emit("pointerup", pointer(1, "mouse", 125, 115));
    const releasePosition = camera.position.clone();
    count = renders.length;
    settle();
    assert(renders.length > count + 1, "Drei change events must sustain drag damping");
    assert(camera.position.distanceTo(releasePosition) > 0.1, "Camera must keep moving after drag release");
    assert(Math.abs(controls.getDistance() - interruptedDistance) < 1e-6, "Direct manipulation must cancel a pending button zoom");
    assert.equal(ownerDocument.listenerCount(), 1);
    assert.equal(ownerDocument.listenerCount("visibilitychange"), 1);

    const wheelDistance = controls.getDistance();
    canvas.emit("wheel", { deltaY: -100 });
    count = renders.length;
    settle();
    assert(renders.length > count);
    assert(controls.getDistance() < wheelDistance);

    const pinchDistance = controls.getDistance();
    canvas.emit("pointerdown", pointer(2, "touch", 100, 100));
    canvas.emit("pointerdown", pointer(3, "touch", 150, 100));
    ownerDocument.emit("pointermove", pointer(3, "touch", 180, 100));
    ownerDocument.emit("pointerup", pointer(3, "touch", 180, 100));
    ownerDocument.emit("pointerup", pointer(2, "touch", 100, 100));
    count = renders.length;
    settle();
    assert(renders.length > count);
    assert(controls.getDistance() < pinchDistance);
    assert.equal(ownerDocument.listenerCount(), 1);
    assert.equal(ownerDocument.listenerCount("visibilitychange"), 1);

    count = renders.length;
    await commit(sceneProps({ cameraDistance: 30, stlUrl: "/replacement.stl", color: "#ff0000", scale: [2, 1, 1] }));
    settle();
    assert(renders.length > count, "Model and material changes must wake a settled canvas");
    assert.equal(renders.at(-1)[0], mesh);
    assert.equal(mesh.geometry, replacement);
    assert.equal(mesh.material.color.getHexString(), "ff0000");
    assert.equal(mesh.scale.x, 2);

    count = renders.length;
    store.getState().setSize(400, 400);
    settle();
    assert(renders.length > count, "Resizing must wake the canvas");
    assert.deepEqual(sizes.at(-1), [400, 400]);
    assert.equal(camera.aspect, 1);
    assert.equal(store.getState().camera, camera);
    assert.equal(store.getState().scene, scene);
    assert.equal(store.getState().gl, gl);
    assert.equal(store.getState().controls, controls);

    count = renders.length;
    step(10_000);
    assert.equal(renders.length, count, "Interaction, model updates and resizing must return to idle");
    // Dispose during an in-progress drag, including document-level subscriptions.
    canvas.emit("pointerdown", pointer(4, "mouse", 100, 100));
    assert.equal(ownerDocument.listenerCount("pointermove"), 1);
    assert.equal(ownerDocument.listenerCount("pointerup"), 1);
    await React.act(async () => { root.render(null); });
    assert.equal(canvas.listenerCount(), 0);
    assert.equal(ownerDocument.listenerCount(), 0);
    assert.equal(store.getState().internal.subscribers.length, 0);
    settle();
  } finally {
    await React.act(async () => { root.unmount(); });
    step();
  }
});
