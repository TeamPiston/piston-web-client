import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";
import ts from "typescript";

const root = new URL("../src/", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const en = JSON.parse(read("shared/i18n/messages/en.json"));
const ja = JSON.parse(read("shared/i18n/messages/ja.json"));
const compile = (path) => ts.transpileModule(read(path), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const AsyncFunction = (async () => {}).constructor;

/** 실제 i18n 모듈을 top-level await까지 실행한다. cookie가 null이면 서버다. */
async function loadI18n(cookie, { failing = false } = {}) {
  const requested = [];
  const document = cookie === null ? undefined : { cookie, documentElement: { lang: "server" } };
  const window = { reloads: 0, location: { reload() { window.reloads++; } } };
  const run = async (path) => {
    const exports = {};
    await new AsyncFunction("exports", "require", "document", "window", compile(path))(exports, require, document, window);
    return exports;
  };
  const modules = { "./format": await run("shared/i18n/format.ts"), "./locale": await run("shared/i18n/locale.ts") };
  function require(name) {
    if (modules[name]) return modules[name];
    requested.push(name);
    if (failing) throw new Error("ChunkLoadError");
    return { default: name.endsWith("en.json") ? en : name.endsWith("ja.json") ? ja : assert.fail("Unexpected import: " + name) };
  }
  return { i18n: await run("shared/i18n/index.ts"), requested, document, window };
}

const message = "언어 선택";

test("서버와 한국어는 번역 파일을 요청하지 않는다", async () => {
  for (const cookie of [null, "", "piston-locale=ko", "piston-locale=fr", "x=1; other-piston-locale=en"]) {
    const { i18n, requested } = await loadI18n(cookie);
    assert.deepEqual(requested, []);
    assert.equal(i18n.getLocale(), "ko");
    assert.equal(i18n.t(message), message);
    assert.equal(i18n.t("{0}~{1}자 {2}", 8, null), "8~자 {2}");
  }
});

test("영어·일본어는 고른 언어만 받고, 모듈을 쓰기 전에 번역을 마친다", async () => {
  for (const [locale, messages, dateLocale] of [["en", en, "en-US"], ["ja", ja, "ja-JP"]]) {
    const { i18n, requested, document } = await loadI18n(`x=1; piston-locale=${locale}`);
    assert.deepEqual(requested, [`./messages/${locale}.json`]);
    assert.equal(i18n.getLocale(), locale);
    assert.equal(i18n.getDateLocale(), dateLocale);
    assert.equal(i18n.t(message), messages[message]);
    assert.notEqual(i18n.t(message), message);
    assert.equal(i18n.t("번역에 없는 문장"), "번역에 없는 문장");
    assert.equal(document.documentElement.lang, "server");
  }
});

test("번역을 받지 못하면 한국어로 보여 주고, 다시 고르면 새로고침한다", async () => {
  const { i18n, requested, document, window } = await loadI18n("piston-locale=en", { failing: true });
  assert.deepEqual(requested, ["./messages/en.json"]);
  assert.equal(i18n.getLocale(), "ko");
  assert.equal(i18n.getDateLocale(), "ko-KR");
  assert.equal(i18n.t(message), message);
  assert.equal(document.documentElement.lang, "ko");
  i18n.setLocale("en");
  assert.match(document.cookie, /^piston-locale=en; Path=\/; Max-Age=31536000; SameSite=Lax$/);
  assert.equal(window.reloads, 1);
});

test("두 언어를 모두 담은 서버 모듈은 서버 라우트에서만 가져온다", () => {
  const files = readdirSync(root, { recursive: true }).map((file) => file.replaceAll("\\", "/")).filter((file) => /\.tsx?$/.test(file));
  assert(files.length > 100, fileURLToPath(root));
  for (const file of files) {
    const source = read(file);
    if (/from "[^"]*messages\/(en|ja)\.json"/.test(source)) assert.equal(file, "shared/i18n/server.ts");
    if (/["']@\/shared\/i18n\/server["']/.test(source)) {
      assert.match(file, /^app\//);
      assert.doesNotMatch(source, /^["']use client["']/);
    }
  }
});
