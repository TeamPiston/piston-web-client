import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Script } from "node:vm";
import { Writable } from "node:stream";
import test from "node:test";
import * as React from "react";
import { renderToPipeableStream } from "react-dom/server";
import * as reactJsx from "react/jsx-runtime";
import ts from "typescript";
import { STLLoader } from "three/examples/jsm/loaders/STLLoader.js";

function load(relative, stubs, jsxRuntime) {
  const path = fileURLToPath(new URL(relative, import.meta.url));
  const source = ts.transpileModule(readFileSync(path, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    fileName: path,
  }).outputText;
  const exports = {};
  const jsx = (type, props, key) => ({ type, props, key });
  new Script(source, { filename: path }).runInNewContext({ exports, require(name) {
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
  three: { MathUtils: {} }, "../model/use-stl-model": { useStlModel() {} },
  "@/shared/ui/stl-preview": { StlPreviewBoundary: "StlPreviewBoundary" },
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
  }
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
  const externallyHandled = ArtworkModelPreview({ stlUrl: "/model.stl", recoverOnError: false });
  assert.equal(find(externallyHandled, "StlPreviewBoundary"), undefined);
  assert(find(externallyHandled, "Canvas"));

  const { StlViewer } = load("../src/shared/ui/stl-viewer.tsx", {
    react: { Suspense: "Suspense" }, "@react-three/drei": { Center: "Center", OrbitControls: "OrbitControls" },
    "@react-three/fiber": { Canvas: "Canvas" }, "./stl-model": { useStlModel() {} },
    "./stl-preview-boundary": { StlPreviewBoundary: "StlPreviewBoundary" },
  });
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
    "@react-three/fiber": { useLoader }, "three/examples/jsm/loaders/STLLoader.js": { STLLoader },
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
  const boundary = () => new StlPreviewBoundary({ url, children: loader => ({ type: "Canvas", props: { loader } }) });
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
    "@/shared/ui": { PistonLogo: "PistonLogo" },
  });
  const inputs = { modelParams: { stlUrl: "/model.stl" }, printSuccessPhase: "hidden" };
  const empty = PreviewPanel({ ...inputs, isGenerated: false });
  assert(find(empty, "PistonLogo"));
  assert.equal(find(empty, "Suspense"), undefined);
  assert.equal(viewerImports, 0);

  const generated = renderGeneratedPreview(PreviewPanel({ ...inputs, isGenerated: true }), ({ type, props }) => type(props));
  assert.equal(viewerImports, 0);
  const { fallback } = find(generated, "Suspense").props;
  assert.equal(fallback.props.role, "status");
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
      Component, lazy: React.lazy, Suspense: "Suspense",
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
    "@/shared/ui": { PistonLogo: "PistonLogo" },
  });
  function render(props = {}) {
    component = "panel";
    const panel = PreviewPanel({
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
