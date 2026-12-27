import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

// next/image는 개발 모드에서만 빌드 설정에 없는 호스트를 거부한다.
process.env.NODE_ENV = "production";
const require = createRequire(import.meta.url);
const { getImageProps } = require("next/image");
const { hasRemoteMatch } = require("next/dist/shared/lib/match-remote-pattern");
const API = "https://api.invalid";
const thumbnail = `${API}/files/thumbnail.png`;

function load(path, stubs, env) {
  const source = ts.transpileModule(readFileSync(new URL("../" + path, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const exports = {};
  vm.runInNewContext(source, { exports, URL, process: { env }, require: (name) => stubs[name] ?? assert.fail("Unexpected import: " + name) });
  return exports;
}

function mount(props, baseUrl = API) {
  const jsx = (type, props, key) => ({ type, props, key });
  let state;
  const { ThumbnailImage } = load("src/shared/ui/thumbnail-image.tsx", {
    react: { useState: (initial) => [state === undefined ? initial : state, (value) => { state = value; }] },
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "next/image": { default: "Image" },
  }, { NEXT_PUBLIC_API_BASE_URL: baseUrl });
  return (next = {}) => ThumbnailImage({ ...props, ...next });
}

test("API 썸네일은 표시 크기에 맞는 작은 이미지를 요청한다", () => {
  const widths = (props) => [...(getImageProps(props).props.srcSet ?? "").matchAll(/&w=(\d+)/g)].map((match) => Number(match[1]));
  const card = mount({ src: thumbnail, fill: true, sizes: "192px" })();
  assert.equal(card.props.unoptimized, false);
  assert.equal(card.props.alt, "");
  assert(widths(card.props).includes(256) && widths(card.props).includes(384));
  const version = mount({ src: thumbnail, width: 40, height: 40 })();
  assert.deepEqual(widths(version.props), [48, 96]);
});

test("최적화가 실패하면 원본을, 원본도 실패하면 기존 대체 화면을 쓴다", () => {
  let failures = 0;
  const render = mount({ src: thumbnail, fill: true, onError: () => { failures++; } });
  const optimized = render();
  optimized.props.onError();
  assert.equal(failures, 0);
  const original = render();
  assert.equal(original.props.unoptimized, true);
  assert.equal(original.props.src, thumbnail);
  assert.notEqual(original.key, optimized.key);
  original.props.onError();
  assert.equal(failures, 1);
  assert.equal(render({ src: `${API}/files/next.png` }).props.unoptimized, false, "새 이미지는 다시 최적화를 시도한다");
});

test("API 출처가 아닌 이미지는 최적화 서버로 보내지 않는다", () => {
  for (const src of ["https://other.invalid/a.png", "http://api.invalid/a.png", `${API}:8443/a.png`, "blob:https://api.invalid/id", "data:image/png;base64,AA==", "/local.png"]) {
    let failures = 0;
    const image = mount({ src, fill: true, onError: () => { failures++; } })();
    assert.equal(image.props.unoptimized, true, src);
    image.props.onError();
    assert.equal(failures, 1);
  }
  for (const baseUrl of ["", "not-a-url"]) assert.equal(mount({ src: thumbnail, fill: true }, baseUrl)().props.unoptimized, true);
});

test("next.config는 컴포넌트와 같은 API 출처만 허용한다", () => {
  const images = (baseUrl) => load("next.config.ts", {
    "next/constants": require("next/constants"),
    "./config/public-environment.mjs": { validatePublicEnvironment() {} },
  }, { NEXT_PUBLIC_API_BASE_URL: baseUrl }).default("phase-production-build").images;
  const allows = (baseUrl, url) => hasRemoteMatch([], images(baseUrl).remotePatterns, new URL(url));
  assert.equal(allows(API, thumbnail), true);
  assert.equal(allows(`${API}/prefix/`, thumbnail + "?version=1"), true);
  assert.equal(allows(`${API}:8443`, `${API}:8443/files/a.png`), true);
  for (const url of ["https://other.invalid/a.png", "http://api.invalid/a.png", `${API}:8443/a.png`, "https://sub.api.invalid/a.png"]) {
    assert.equal(allows(API, url), false, url);
  }
  for (const baseUrl of [undefined, ""]) assert.equal(images(baseUrl).remotePatterns.length, 0);
});
