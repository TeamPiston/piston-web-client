import { i18n } from "./lib/i18n-stub.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { Script } from "node:vm";
import ts from "typescript";

function loadSimulation() {
  const source = readFileSync(new URL("../src/features/print-artwork/model/print-simulation.ts", import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } });
  const exports = {};
  new Script(outputText).runInNewContext({ exports });
  return exports.createPrintSimulation;
}

const model = { id: "meshy-1", name: "테스트 모델", status: "SUCCEEDED" };
const printer = { id: "3", name: "테스트 프린터" };
const printers = { status: "ready", printers: [printer] };
const selection = { sessionId: "session-1", model, printer };
function validate(simulation, changes = {}) {
  return simulation.validate(selection, { sessionId: "session-1", model, printers, ...changes });
}

test("requires a current succeeded model and an explicitly selected current printer", () => {
  const simulation = loadSimulation()(() => assert.fail("Validation must not send"));
  assert.equal(validate(simulation), true);
  for (const current of [
    { model: null }, { model: { ...model, status: "PENDING" } },
    { model: { ...model, id: "old" } }, { sessionId: "other" }, { sessionId: null },
    { printers: { status: "error" } }, { printers: { status: "ready", printers: [] } },
    { printers: { status: "ready", printers: [{ ...printer, name: "바뀐 이름" }] } },
  ]) assert.equal(validate(simulation, current), false);
  assert.equal(simulation.validate({ ...selection, printer: null }, { sessionId: "session-1", model, printers }), false);
});

test("same-turn clicks share one pending lock, then reopening cannot resubmit an accepted intent", async () => {
  const calls = [];
  let settle;
  const simulation = loadSimulation()(request => {
    calls.push({ ...request });
    return new Promise(resolve => { settle = resolve; });
  });
  const current = () => ({ sessionId: "session-1", model, printers });
  const pending = simulation.submit(selection, current);
  assert.equal(simulation.getStatus(selection), "pending");
  await simulation.submit(selection, current);
  assert.equal(calls.length, 1);
  settle({ status: "accepted" });
  await pending;
  assert.equal(simulation.getStatus(selection), "accepted");
  await simulation.submit({ ...selection }, current);
  assert.deepEqual(calls, [{ artworkName: model.name, meshyTaskId: model.id, printerId: printer.id }]);
});

test("late outcomes stay scoped to the original intent, locks survive closing, and uncertain outcomes never resend", async () => {
  let calls = 0;
  let reject;
  let active = { sessionId: "session-1", model, printers };
  const simulation = loadSimulation()(() => {
    calls++;
    return new Promise((_, fail) => { reject = fail; });
  });
  const current = () => active;
  const pending = simulation.submit(selection, current);
  active = { sessionId: "session-2", model, printers };
  await simulation.submit(selection, current);
  reject(new TypeError("Synthetic connection failure"));
  await pending;
  assert.equal(simulation.getStatus({ ...selection, sessionId: "session-2" }), "idle");
  assert.equal(simulation.getStatus(selection), "uncertain");
  active = { sessionId: "session-1", model, printers };
  await simulation.submit(selection, current);
  assert.equal(calls, 1);
});

test("invalid responses are uncertain and explicit rejection requires a new confirmation", async () => {
  const current = () => ({ sessionId: "session-1", model, printers });
  for (const [reply, status] of [[null, "uncertain"], [{ status: "rejected" }, "rejected"]]) {
    let calls = 0;
    const simulation = loadSimulation()(async () => { calls++; return reply; });
    await simulation.submit(selection, current);
    assert.equal(simulation.getStatus(selection), status);
    assert.equal(calls, 1);
    await simulation.submit(selection, current);
    assert.equal(calls, status === "rejected" ? 2 : 1);
  }
});

test("a logged-out session cannot hold or clear the pending state of the same user's new session", async () => {
  const completions = [];
  const simulation = loadSimulation()(() => new Promise((resolve, reject) => completions.push({ resolve, reject })));
  const relogin = { ...selection, sessionId: "session-2" };
  let active = { sessionId: selection.sessionId, model, printers };
  const current = () => active;
  const first = simulation.submit(selection, current);
  active = { sessionId: null, model: null, printers };
  await simulation.submit(selection, current);
  assert.equal(completions.length, 1);
  active = { sessionId: relogin.sessionId, model, printers };
  assert.equal(simulation.getStatus(relogin), "idle");
  const second = simulation.submit(relogin, current);
  assert.equal(completions.length, 2);
  assert.equal(simulation.getStatus(relogin), "pending");

  completions[0].reject(new Error("Synthetic parse failure"));
  await first;
  assert.equal(simulation.getStatus(selection), "uncertain");
  assert.equal(simulation.getStatus(relogin), "pending");
  await simulation.submit({ ...relogin }, current);
  assert.equal(completions.length, 2, "reopening in the same session must preserve the lock");

  completions[1].resolve({ status: "accepted" });
  await second;
  assert.equal(simulation.getStatus(relogin), "accepted");
  await simulation.submit({ ...relogin }, current);
  assert.equal(completions.length, 2, "accepted and uncertain outcomes never retry automatically");
});

function loadFixtureComponents() {
  let state = [];
  let cursor = 0;
  const dialog = { open: true };
  const openRef = { current: dialog };
  const jsx = (type, props) => ({ type, props });
  const react = {
    useState(initial) {
      const index = cursor++;
      if (!(index in state)) state[index] = initial;
      const slots = state;
      return [slots[index], value => { slots[index] = value; }];
    },
    useId: () => "field-" + ++cursor,
    useRef(initial) {
      const index = cursor++;
      if (!(index in state)) state[index] = { current: initial };
      return state[index];
    },
    useLayoutEffect: (setup) => { setup(); },
    useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
  };
  const modules = new Map();
  const load = (path) => {
    if (modules.has(path)) return modules.get(path);
    const exports = {};
    modules.set(path, exports);
    const source = readFileSync(new URL("../src/features/print-artwork/" + path, import.meta.url), "utf8");
    const { outputText } = ts.transpileModule(source, { fileName: path, compilerOptions: {
      module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
    } });
    const require = (specifier) => {
      if (specifier === "@/shared/i18n") return i18n;
      switch (specifier) {
        case "react": return react;
        case "react/jsx-runtime": return { jsx, jsxs: jsx, Fragment: "fragment" };
        case "@/shared/ui": return { useNativeDialog: ({ onClose }) => ({ dialogRef: openRef, onCancel: onClose }) };
        case "./model/print-simulation": return load("model/print-simulation.ts");
        case "./ui/print-simulation-dialog": return load("ui/print-simulation-dialog.tsx");
        default: throw new Error("Unexpected fixture dependency " + specifier);
      }
    };
    new Script(outputText).runInNewContext({ exports, require });
    return exports;
  };

  return {
    fixture: load("testing.tsx"),
    dialog,
    mount(component) {
      let savedState = [];
      return (props) => {
        state = savedState;
        cursor = 0;
        const tree = component(props);
        savedState = state;
        return tree;
      };
    },
  };
}

function findNode(tree, predicate) {
  if (!tree || typeof tree !== "object") return undefined;
  if (Array.isArray(tree)) {
    for (const item of tree) {
      const found = findNode(item, predicate);
      if (found) return found;
    }
    return undefined;
  }
  return predicate(tree) ? tree : findNode(tree.props?.children, predicate);
}

test("real fixture controls and dialog preserve validation and submission state through close and reopen", async () => {
  const { fixture, mount, dialog } = loadFixtureComponents();
  const calls = [];
  let complete;
  const simulation = fixture.createPrintSimulation(payload => {
    calls.push({ ...payload });
    return new Promise(resolve => { complete = resolve; });
  });
  const context = { sessionId: selection.sessionId, model };
  const controls = mount(fixture.PrintSimulationControls);
  const preview = { type: "div", props: { children: "fixture-preview" } };
  const getCurrent = () => context;
  const byType = type => node => node.type === type;
  const renderControls = (printers = { status: "ready", printers: [printer] }) =>
    controls({ ...context, getCurrent, preview, simulation, printers });
  const dialogNode = tree => findNode(tree, node => typeof node.type === "function");
  const open = () => findNode(renderControls(), byType("button")).props.onClick();
  const confirm = tree => findNode(tree, node => node.type === "button" && node.props.type === "submit");
  const submit = tree => findNode(tree, byType("form")).props.onSubmit({
    currentTarget: { isConnected: true }, preventDefault() {},
  });
  const choose = tree => findNode(tree, byType("select")).props.onChange({ target: { value: printer.id } });

  assert.equal(dialogNode(renderControls()), undefined);
  open();
  let node = dialogNode(renderControls());
  const first = mount(node.type);
  assert.equal(confirm(first(node.props)).props.disabled, true);
  choose(first(node.props));
  const staleForm = first(node.props);
  node = dialogNode(renderControls({ status: "ready", printers: [] }));
  submit(staleForm);
  const invalid = first(node.props);
  assert.equal(confirm(invalid).props.disabled, true);
  submit(invalid);
  assert.equal(calls.length, 0);

  node = dialogNode(renderControls());
  choose(first(node.props));
  const form = first(node.props);
  assert.equal(confirm(form).props.disabled, false);
  submit(form);
  submit(form);
  assert.equal(calls.length, 1);
  assert.equal(confirm(first(node.props)).props.disabled, true);
  findNode(first(node.props), item => item.type === "button" && item.props.type === "button").props.onClick();
  dialog.open = false;
  submit(form);
  assert.equal(dialogNode(renderControls()), undefined);
  dialog.open = true;
  open();
  node = dialogNode(renderControls());
  const reopened = mount(node.type);
  assert.equal(findNode(reopened(node.props), byType("select")).props.disabled, true);
  complete({ status: "accepted" });
  await Promise.resolve();
  choose(reopened(node.props));
  assert.equal(confirm(reopened(node.props)).props.disabled, true);
  submit(reopened(node.props));
  assert.deepEqual(calls, [{ artworkName: model.name, meshyTaskId: model.id, printerId: printer.id }]);
});

// 출력 창(PrintModelButton)의 예상 시간 계산. 계산 함수는 가짜이고 출력 요청은 보내지 않는다.
function mountEstimate() {
  const source = readFileSync(new URL("../src/features/print-artwork/ui/print-model-button.tsx", import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  });
  const slots = [];
  const calls = [];
  let cursor = 0;
  let cancel;
  const jsx = (type, props) => ({ type, props });
  const modules = {
    react: {
      useState(initial) {
        const index = cursor++;
        if (!(index in slots)) slots[index] = initial;
        return [slots[index], next => { slots[index] = typeof next === "function" ? next(slots[index]) : next; }];
      },
      useRef(current) { return slots[cursor++] ??= { current }; },
      useId: () => "id",
      useEffect(setup, dependencies) {
        const index = cursor++;
        if (slots[index]?.every((value, i) => Object.is(value, dependencies[i]))) return;
        slots[index] = dependencies;
        setup();
      },
    },
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "fragment" },
    "@/shared/api": { ApiError: class extends Error {} },
    "@/shared/ui": { useNativeDialog({ onClose }) { cancel = onClose; return { dialogRef: {}, onCancel: onClose }; } },
    "@/entities/print": {
      createPrintTask: () => assert.fail("Unexpected print request"),
      estimatePrint: (_target, { signal }) => new Promise((resolve, reject) => {
        calls.push({ signal, resolve });
        signal.addEventListener("abort", () => { if (!calls.ignoreAbort) reject(signal.reason); });
      }),
      formatPrintDuration: seconds => seconds + "초",
    },
    "../model/print-name": { toPrintName: String },
    "../api/box": { getBoxSlots: async () => [{ slot: 0, color: "#000000", material: "PLA", inserted: true }] },
    "../api/color-preview": { getColorPreview: () => assert.fail("Unexpected color preview") },
    "./print-settings-fields": { PrintSettingsFields: "PrintSettingsFields", toPrintSettings: () => ({}) },
  };
  const exports = {};
  new Script(outputText).runInNewContext({ exports, AbortController, require(name) {
    if (name === "@/shared/i18n") return i18n;
    assert(Object.hasOwn(modules, name), "Unexpected import: " + name);
    return modules[name];
  } });

  const text = node => Array.isArray(node) ? node.map(text).join("")
    : node && typeof node === "object" ? text(node.props?.children)
      : typeof node === "string" || typeof node === "number" ? String(node) : "";
  const find = (node, matches) => Array.isArray(node) ? node.flatMap(child => find(child, matches))
    : node && typeof node === "object" ? [...(matches(node) ? [node] : []), ...find(node.props?.children, matches)] : [];
  const render = () => {
    cursor = 0;
    return exports.PrintModelButton({ sessionId: "", model, getCurrent: () => ({ sessionId: "", model }), preview: null });
  };
  const button = label => find(render(), node => node.type === "button" && text(node) === label)[0]?.props;
  const settle = () => new Promise(resolve => setImmediate(resolve));
  return {
    calls, button, settle,
    async open() { button("출력하기").onClick(); render(); await settle(); },
    escape() { render(); cancel(); },
    status: () => text(find(render(), node => node.props?.role === "status")),
  };
}

for (const [name, close] of [["닫기", view => view.button("닫기").onClick()], ["Esc", view => view.escape()]]) {
  test("closing the dialog while estimating lets the next opening estimate again: " + name, async () => {
    const view = mountEstimate();
    await view.open();
    view.button("계산하기").onClick();
    assert.equal(view.button("계산 중...").disabled, true);
    close(view);
    assert.equal(view.calls[0].signal.aborted, true);
    await view.settle();

    await view.open();
    assert.equal(view.button("계산하기")?.disabled, false);
    view.button("계산하기").onClick();
    assert.equal(view.calls.length, 2);
    view.calls[1].resolve({ status: "done", estimatedSeconds: 60, filamentGrams: 1 });
    await view.settle();
    assert.match(view.status(), /약 60초/);

    // 끝난 계산 결과는 창을 닫았다 열어도 그대로 둔다.
    close(view);
    await view.open();
    assert.match(view.status(), /약 60초/);
    assert.equal(view.calls.length, 2);
  });
}

test("a cancelled estimate that still answers never replaces the new one", async () => {
  const view = mountEstimate();
  view.calls.ignoreAbort = true;
  await view.open();
  view.button("계산하기").onClick();
  view.button("닫기").onClick();
  await view.open();
  view.button("계산하기").onClick();
  view.calls[0].resolve({ status: "done", estimatedSeconds: 1, filamentGrams: 1 });
  await view.settle();
  assert.equal(view.button("계산 중...")?.disabled, true);
  view.calls[1].resolve({ status: "done", estimatedSeconds: 60, filamentGrams: 1 });
  await view.settle();
  assert.match(view.status(), /약 60초/);
});
