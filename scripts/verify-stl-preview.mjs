import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Script } from "node:vm";
import test from "node:test";
import ts from "typescript";
import { STLLoader } from "three/examples/jsm/loaders/STLLoader.js";

function load(relative, stubs) {
  const path = fileURLToPath(new URL(relative, import.meta.url));
  const source = ts.transpileModule(readFileSync(path, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    fileName: path,
  }).outputText;
  const exports = {};
  const jsx = (type, props, key) => ({ type, props, key });
  new Script(source, { filename: path }).runInNewContext({ exports, require(name) {
    if (name === "react/jsx-runtime") return { jsx, jsxs: jsx };
    assert(Object.hasOwn(stubs, name), "Unexpected viewer dependency: " + name);
    return stubs[name];
  } });
  return exports;
}

function find(tree, type) {
  if (Array.isArray(tree)) return tree.map(child => find(child, type)).find(Boolean);
  if (tree && typeof tree === "object") return tree.type === type ? tree : find(typeof tree.props?.children === "function" ? tree.props.children() : tree.props?.children, type);
}

const { ArtworkModelPreview } = load("../src/features/stl-viewer/ui/artwork-model-preview.tsx", {
  react: { useState: initial => [typeof initial === "function" ? initial() : initial, () => {}],
    useRef: () => ({ current: null }), useEffect() {}, Suspense: "Suspense" },
  "@react-three/drei": { Center: "Center", OrbitControls: "OrbitControls" },
  "@react-three/fiber": { Canvas: "Canvas" }, "lucide-react": { Maximize2: "Maximize2", Minimize2: "Minimize2" },
  three: { MathUtils: {} }, "../model/use-stl-model": { useStlModel() {} },
  "@/shared/ui": { StlPreviewBoundary: "StlPreviewBoundary" },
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

test("Create explicitly places fullscreen above its bottom-right zoom controls", () => {
  const { PreviewPanel } = load("../src/page-slices/create/ui/components/preview-panel.tsx", {
    "lucide-react": {}, "@/features/stl-viewer": { ArtworkModelPreview: "ArtworkModelPreview" },
    "@/shared/ui": { PistonLogo: "PistonLogo" },
  });
  const tree = PreviewPanel({ isGenerated: true, modelParams: { stlUrl: "/model.stl" }, printSuccessPhase: "hidden" });
  const props = find(tree, "ArtworkModelPreview").props;
  assert.equal(props.fullscreenButtonPosition, "top-right");
  assert.equal(props.variant, "create");
});
