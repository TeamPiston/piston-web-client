import { i18n } from "./lib/i18n-stub.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { Script } from "node:vm";
import ts from "typescript";

// 출력 창(PrintModelButton)의 요청 결과 처리를 가짜 출력 함수로 검사한다. 실제 출력 요청은 보내지 않는다.
const source = readFileSync(new URL("../src/features/print-artwork/ui/print-model-button.tsx", import.meta.url), "utf8");
const compile = (code) => new Script("(function(require, exports) {\n" + ts.transpileModule(code, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText + "\n})");
const compiled = compile(source);
function loadSource(path, modules) {
  const exports = {};
  compile(readFileSync(new URL("../src/" + path, import.meta.url), "utf8")).runInThisContext()((name) => {
    assert(Object.hasOwn(modules, name), "Unexpected import: " + name);
    return modules[name];
  }, exports);
  return exports;
}
const passwordPolicy = loadSource("shared/lib/account-password-policy.ts", { "@/shared/i18n": i18n });
const printName = loadSource("features/print-artwork/model/print-name.ts", { "@/shared/lib/account-password-policy": passwordPolicy });

class ApiError extends Error {
  constructor(message, status, data, kind = "http") {
    super(message);
    Object.assign(this, { status, data, kind });
  }
}
class ApiAuthPreflightError extends ApiError {
  constructor(message) { super(message, 401, null); }
}

const defaultModel = { id: "model-1", name: "버전 1", status: "SUCCEEDED" };
const tick = () => new Promise((resolve) => setImmediate(resolve));

function nodes(tree, type, found = []) {
  if (Array.isArray(tree)) for (const child of tree) nodes(child, type, found);
  else if (tree && typeof tree === "object") {
    if (type(tree)) found.push(tree);
    nodes(tree.props?.children, type, found);
  }
  return found;
}
function text(tree) {
  if (Array.isArray(tree)) return tree.map(text).join("");
  if (tree && typeof tree === "object") return text(tree.props?.children);
  return typeof tree === "string" || typeof tree === "number" ? String(tree) : "";
}

function mount(outcomes, model = defaultModel) {
  const slots = [];
  const effects = new Map();
  const requests = [];
  let cursor = 0;
  let pending = [];
  const jsx = (type, props) => ({ type, props });
  const modules = {
    react: {
      useState(initial) {
        const index = cursor++;
        if (!(index in slots)) slots[index] = typeof initial === "function" ? initial() : initial;
        return [slots[index], (next) => { slots[index] = typeof next === "function" ? next(slots[index]) : next; }];
      },
      useRef(current) { return slots[cursor++] ??= { current }; },
      useId: () => "id-" + cursor++,
      useEffect(setup, dependencies) {
        const index = cursor++;
        const previous = effects.get(index);
        if (!previous || dependencies.some((value, i) => !Object.is(value, previous.dependencies[i]))) {
          pending.push({ index, setup, dependencies });
        }
      },
    },
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "fragment" },
    "@/shared/api": { ApiError },
    "@/shared/ui": { useNativeDialog: () => ({ dialogRef: { current: null }, onCancel() {} }) },
    "@/entities/print": {
      createPrintTask(...args) {
        requests.push(args);
        const outcome = outcomes[requests.length - 1];
        return outcome instanceof Error ? Promise.reject(outcome) : Promise.resolve({ id: 1 });
      },
      estimatePrint: () => assert.fail("Unexpected estimate"),
      formatPrintDuration: String,
    },
    "../model/print-name": printName,
    "../api/box": { getBoxSlots: async () => [{ slot: 0, color: "#000000", material: "PLA", inserted: true }] },
    "../api/color-preview": { getColorPreview: () => assert.fail("Unexpected color preview") },
    "./print-settings-fields": { PrintSettingsFields: "PrintSettingsFields", toPrintSettings: () => ({}) },
  };
  const exports = {};
  compiled.runInNewContext({ AbortController, Error })((name) => {
    if (name === "@/shared/i18n") return i18n;
    assert(Object.hasOwn(modules, name), "Unexpected import: " + name);
    return modules[name];
  }, exports);

  function render() {
    cursor = 0;
    const tree = exports.PrintModelButton({ sessionId: "", model, getCurrent: () => ({ sessionId: "", model }), preview: null });
    for (const { index, setup, dependencies } of pending.splice(0)) {
      effects.get(index)?.cleanup?.();
      effects.set(index, { dependencies, cleanup: setup() });
    }
    return tree;
  }
  const buttons = (label) => nodes(render(), ({ type, props }) => type === "button" && text(props.children) === label);
  return {
    requests,
    async open() { buttons("출력하기")[0].props.onClick(); render(); await tick(); },
    close() { buttons("닫기")[0].props.onClick(); },
    isOpen: () => nodes(render(), ({ type }) => type === "dialog").length === 1,
    submitButton: () => buttons("출력하기").at(-1).props,
    alert: () => text(nodes(render(), ({ props }) => props?.role === "alert")),
  };
}

test("the print name is cut to the server limit without control characters", async () => {
  for (const [name, sent] of [
    ["버전 1", "버전 1"],
    ["가".repeat(100), "가".repeat(100)],
    ["가".repeat(101), "가".repeat(100)],
    ["😀".repeat(101), "😀".repeat(100)],
    [" 첫 줄\r\n둘째\u2028셋째\t끝 ", "첫 줄 둘째 셋째 끝"],
  ]) {
    const view = mount([], { ...defaultModel, name });
    await view.open();
    view.submitButton().onClick();
    await tick();
    assert.equal(view.requests[0][0], sent);
  }
});

for (const [name, failure] of [
  ["network failure", new ApiError("Synthetic network failure", 0, null, "network")],
  ["malformed success", new ApiError("Synthetic malformed response", 201, null, "response")],
  ["unrecognized task", new Error("Synthetic missing task")],
  ["500", new ApiError("Synthetic failure", 500, { message: "Internal server error" })],
  ["504", new ApiError("Synthetic failure", 504, null)],
  ["503 without a reason", new ApiError("Synthetic failure", 503, null)],
]) {
  test("an uncertain print request is never sent again from the same screen: " + name, async () => {
    const view = mount([failure]);
    await view.open();
    assert.equal(view.submitButton().disabled, false);
    view.submitButton().onClick();
    await tick();
    assert.equal(view.requests.length, 1);
    assert.equal(view.submitButton().disabled, true);
    assert.match(view.alert(), /출력이 시작됐는지 확인하지 못했어요.*마이페이지/);

    // 버튼 상태와 관계없이 다시 보내지 않고, 창을 닫았다 열어도 풀리지 않는다.
    view.submitButton().onClick();
    await tick();
    view.close();
    assert.equal(view.isOpen(), false);
    await view.open();
    assert.equal(view.submitButton().disabled, true);
    assert.match(view.alert(), /출력이 시작됐는지 확인하지 못했어요/);
    view.submitButton().onClick();
    await tick();
    assert.equal(view.requests.length, 1);
  });
}

for (const [name, failure, message] of [
  ["400", new ApiError("Synthetic failure", 400, { message: "Box에 PLA가 없습니다." }), "Box에 PLA가 없습니다."],
  ["403", new ApiError("Synthetic failure", 403, { message: "출력 권한이 없습니다. 관리자에게 출력 권한을 요청해 주세요." }), "출력 권한이 없습니다. 관리자에게 출력 권한을 요청해 주세요."],
  ["409", new ApiError("Synthetic failure", 409, { message: "이미 진행 중인 출력이 있습니다. 끝나거나 취소한 뒤 다시 요청해 주세요." }), "이미 진행 중인 출력이 있습니다. 끝나거나 취소한 뒤 다시 요청해 주세요."],
  ["429", new ApiError("Synthetic failure", 429, { message: "출력은 하루 3번까지 요청할 수 있습니다." }), "출력은 하루 3번까지 요청할 수 있습니다."],
  ["409 with an empty message", new ApiError("API 요청에 실패했습니다.", 409, { message: " " }), "API 요청에 실패했습니다."],
  ["429 without a body", new ApiError("API 요청에 실패했습니다.", 429, null), "API 요청에 실패했습니다."],
  ["503 with a reason", new ApiError("Synthetic failure", 503, { message: "프린터에 연결할 수 없습니다." }), "프린터에 연결할 수 없습니다."],
  ["request blocked before sending", new ApiAuthPreflightError("로그인 계정이 변경되었습니다."), "로그인 계정이 변경되었습니다."],
]) {
  test("a rejected print request can be sent again: " + name, async () => {
    const view = mount([failure]);
    await view.open();
    view.submitButton().onClick();
    await tick();
    assert.equal(view.alert(), message);
    assert.equal(view.submitButton().disabled, false);
    view.submitButton().onClick();
    await tick();
    assert.equal(view.requests.length, 2);
    assert.equal(view.submitButton().disabled, true);
    assert.equal(view.alert(), "");
  });
}
