import { i18n } from "./lib/i18n-stub.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Script } from "node:vm";
import ts from "typescript";

const path = fileURLToPath(new URL("../src/features/printer-management/ui/printer-modal-shell.tsx", import.meta.url));
const source = ts.transpileModule(readFileSync(path, "utf8"), {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
    jsx: ts.JsxEmit.ReactJSX,
  },
  fileName: path,
}).outputText;

// Simulate DOM focus and the passive-effect cleanup after DOM removal.
// Native browser focus trapping and React commit scheduling are not emulated.
function modalHarness({ print = false, myPage = null } = {}) {
  const document = { activeElement: null, body: { style: { overflow: "auto" } } };
  class Element {
    isConnected = true;
    disabled = false;
    hidden = false;
    inert = false;
    visibility = "visible";
    focusable = true;
    focusCalls = 0;
    tabIndex = 0;
    listeners = new Map();
    addEventListener(type, handler) { this.listeners.set(type, handler); }
    removeEventListener(type) { this.listeners.delete(type); }
    matches() { return this.disabled; }
    closest() { return this.hidden || this.inert ? this : null; }
    getClientRects() { return this.hidden ? [] : [{}]; }
    focus() {
      this.focusCalls += 1;
      if (this.isConnected && !this.disabled && !this.hidden && !this.inert && this.focusable) {
        document.activeElement = this;
      }
    }
  }
  const effects = [];
  const jsx = (type, props) => ({ type, props });
  const react = {
    useRef: () => ({ current: null }),
    useState: (initial) => [initial, () => {}],
    useEffect: (effect) => effects.push(effect),
  };
  const globals = {
    document,
    HTMLElement: Element,
    getComputedStyle: (element) => ({ visibility: element.visibility }),
  };
  const modules = new Map();
  function load(modulePath) {
    if (modules.has(modulePath)) return modules.get(modulePath);
    const exports = {};
    modules.set(modulePath, exports);
    const compiled = modulePath === path ? source : ts.transpileModule(readFileSync(modulePath, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
      fileName: modulePath,
    }).outputText;
    new Script(compiled, { filename: modulePath }).runInNewContext({ ...globals, exports, require(specifier) {
      if (specifier === "@/shared/i18n") return i18n;
      if (specifier === "@/shared/mock/mock-data") return { isMockModeEnabled: () => true };
      if (specifier === "react/jsx-runtime") return { jsx, jsxs: jsx, Fragment: "Fragment" };
      if (specifier === "@/shared/ui/demo-notice") return { DemoNotice: "DemoNotice" };
      if (specifier === "@/features/stl-viewer") return { ArtworkModelPreview: "ArtworkModelPreview" };
      if (specifier === "./print-model-preview") return { PrintModelPreview: "PrintModelPreview" };
      if (specifier === "@/features/printer-webcam") return { PrinterWebcam: "PrinterWebcam" };
      if (specifier === "@/entities/session") return { AccountDeletionSessionChangedError: class extends Error {} };
      if (specifier === "@/shared/ui" || specifier === "@/shared/ui/use-native-dialog") return load(fileURLToPath(new URL("../src/shared/ui/use-native-dialog.ts", import.meta.url)));
      if (specifier === "@/entities/print") return load(fileURLToPath(new URL("../src/entities/print/model/print-time-text.ts", import.meta.url)));
      if (specifier === "./delete-design-confirm-modal") return load(fileURLToPath(new URL("../src/page-slices/mypage/ui/delete-design-confirm-modal.tsx", import.meta.url)));
      if (specifier === "lucide-react") return { X: "X", Move: "Move", Download: "Download" };
      assert.equal(specifier, "react");
      return react;
    } });
    return exports;
  }
  const exports = load(myPage
    ? fileURLToPath(new URL("../src/page-slices/mypage/ui/" + myPage + ".tsx", import.meta.url))
    : print ? fileURLToPath(new URL("../src/features/print-artwork/ui/print-settings-modal.tsx", import.meta.url)) : path);
  return {
    document,
    element: () => new Element(),
    effects,
    exports,
    loadDesignConfirmation: () => load(fileURLToPath(new URL("../src/page-slices/mypage/ui/delete-design-confirm-modal.tsx", import.meta.url))).DeleteDesignConfirmModal,
    mount(previous, getFallbackFocusTargets, returnFocusRef) {
      const dialog = new Element();
      let opened = false;
      let closed = false;
      dialog.showModal = () => { opened = true; document.activeElement = dialog; };
      dialog.close = () => { closed = true; document.activeElement = document.body; };
      dialog.getBoundingClientRect = () => ({ left: 10, right: 100, top: 10, bottom: 100 });
      document.activeElement = previous;
      let closeRequests = 0;
      const render = print ? exports.PrintSettingsModal : exports.PrinterModalShell;
      const tree = render({
        labelledBy: "title",
        isOpen: true, returnFocusRef,
        filamentColors: [], filamentUsage: { length: "1m", weight: "1g" },
        onClose: () => { closeRequests += 1; },
        getFallbackFocusTargets,
      });
      tree.props.ref.current = dialog;
      const cleanup = effects.pop()();
      assert.equal(opened, true);
      assert.equal(document.body.style.overflow, "hidden");
      let prevented = false;
      tree.props.onCancel({ preventDefault: () => { prevented = true; } });
      assert.equal(prevented, true);
      assert.equal(closeRequests, 1, "Native ESC cancel must retain the close handler");
      return (expectedOverflow = "auto") => {
        cleanup();
        assert.equal(closed, true);
        assert.equal(document.body.style.overflow, expectedOverflow);
      };
    },
  };
}

const cancelled = modalHarness();
const deleteButton = cancelled.element();
const addButton = cancelled.element();
cancelled.mount(deleteButton, () => [addButton])();
assert.equal(cancelled.document.activeElement, deleteButton);
assert.equal(addButton.focusCalls, 0);

for (const lastPrinter of [false, true]) {
  const deleted = modalHarness();
  const trigger = deleted.element();
  const add = deleted.element();
  const list = deleted.element();
  list.children = lastPrinter ? [trigger] : [trigger, deleted.element()];
  const cleanup = deleted.mount(trigger, () => [add, list]);
  trigger.isConnected = false;
  list.children = list.children.filter((child) => child !== trigger);
  cleanup();
  assert.equal(deleted.document.activeElement, add, "Deleting a card must focus Add, including empty state");
  assert.equal(trigger.focusCalls, 0);
  assert.equal(list.focusCalls, 0);
  assert.equal(list.children.length, lastPrinter ? 0 : 1);
}

for (const reason of ["disabled", "hidden", "inert", "unfocusable", "disconnected", "visibility"]) {
  const fallback = modalHarness();
  const trigger = fallback.element();
  const add = fallback.element();
  const list = fallback.element();
  const cleanup = fallback.mount(trigger, () => [add, list]);
  trigger.isConnected = false;
  if (reason === "unfocusable") add.focusable = false;
  else if (reason === "disconnected") add.isConnected = false;
  else if (reason === "visibility") add.visibility = "hidden";
  else add[reason] = true;
  cleanup();
  assert.equal(fallback.document.activeElement, list, reason + " Add button must use list fallback");
}

const hiddenTrigger = modalHarness();
const original = hiddenTrigger.element();
const replacement = hiddenTrigger.element();
const cleanup = hiddenTrigger.mount(original, () => [replacement]);
original.disabled = true;
cleanup();
assert.equal(hiddenTrigger.document.activeElement, replacement);

const otherModal = modalHarness();
const editButton = otherModal.element();
otherModal.mount(editButton)();
assert.equal(otherModal.document.activeElement, editButton);
console.log("PASS simulated DOM modal focus: cancel, deletion, unavailable targets, ordinary close and ESC handler");

const printModal = modalHarness({ print: true });
const previous = printModal.element();
const printTrigger = printModal.element();
printModal.mount(previous, undefined, { current: printTrigger })();
assert.equal(printModal.document.activeElement, printTrigger, "Print must prefer its explicit return target");

for (const reason of ["disabled", "hidden", "inert", "disconnected", "visibility"]) {
  const print = modalHarness({ print: true });
  const trigger = print.element();
  const cleanup = print.mount(trigger);
  if (reason === "disconnected") trigger.isConnected = false;
  else if (reason === "visibility") trigger.visibility = "hidden";
  else trigger[reason] = true;
  cleanup();
  assert.equal(trigger.focusCalls, 0, "Print return target must reject " + reason);
  assert.equal(print.document.activeElement, print.document.body);
}
console.log("PASS print modal uses the same native dialog lifecycle and rejects hidden/inert/disabled return targets");

const overlapping = modalHarness();
const closeFirst = overlapping.mount(overlapping.element());
const closeSecond = overlapping.mount(overlapping.element());
closeFirst("hidden");
closeSecond();
const stacked = modalHarness();
stacked.document.body.style.overflow = "clip";
const closeLower = stacked.mount(stacked.element());
const closeUpper = stacked.mount(stacked.element());
closeUpper("hidden");
closeLower("clip");
console.log("PASS shared dialog scroll lock remains owned until the last overlapping dialog closes");

function flatten(tree) {
  if (Array.isArray(tree)) return tree.flatMap(flatten);
  if (!tree?.props) return [];
  return [tree, ...flatten(tree.props.children)];
}

for (const isAccount of [true, false]) {
  const ui = modalHarness({ myPage: isAccount ? "delete-account-modal" : "print-status-detail-modal" });
  const render = isAccount ? ui.exports.DeleteAccountModal : ui.exports.PrintStatusDetailModal;
  const trigger = ui.element();
  const fallback = ui.element();
  const dialog = ui.element();
  const firstFocus = ui.element();
  const title = ui.element();
  let closes = 0;
  let submissions = 0;
  let resolveSubmission;
  const submit = () => {
    submissions += 1;
    return new Promise((resolve) => { resolveSubmission = resolve; });
  };
  const props = {
    isOpen: true, onClose: () => { closes += 1; }, returnFocusRef: { current: trigger },
    onConfirm: submit, onCancel: submit, getFallbackFocusTargets: () => [fallback],
    printTask: { artworkName: "Example", printerName: "Demo", status: "PRINTING", progress: 10, remainingMinutes: 20 },
  };
  const tree = render(props);
  assert.equal(tree.type, "dialog", "The browser must contain focus in a native modal");
  const items = flatten(tree);
  const titleNode = items.find((node) => node.type === "h2");
  assert.equal(tree.props["aria-labelledby"], titleNode.props.id);
  assert(items.some((node) => node.props.id === tree.props["aria-describedby"]));
  titleNode.props.ref.current = title;
  const buttons = items.filter((node) => node.type === "button");
  const confirm = buttons.find((node) => node.props.children === (isAccount ? "탈퇴하기" : "출력 취소"));
  const safe = buttons.find((node) => node.props.children === (isAccount ? "취소" : "확인"));
  safe.props.ref.current = firstFocus;
  tree.props.ref.current = dialog;
  dialog.showModal = () => { ui.document.activeElement = dialog; };
  dialog.close = () => { ui.document.activeElement = ui.document.body; };
  const cleanup = ui.effects.pop()();
  assert.equal(ui.document.activeElement, firstFocus);
  assert.equal(ui.document.body.style.overflow, "hidden");
  const other = ui.element();
  dialog.querySelectorAll = () => [firstFocus, other];
  dialog.contains = (element) => [firstFocus, other, title].includes(element);
  const pressTab = (shiftKey) => {
    let prevented = false;
    dialog.listeners.get("keydown")({
      key: "Tab", currentTarget: dialog, shiftKey,
      preventDefault() { prevented = true; },
    });
    assert.equal(prevented, true);
  };
  pressTab(true);
  assert.equal(ui.document.activeElement, other);
  pressTab(false);
  assert.equal(ui.document.activeElement, firstFocus);
  other.disabled = true;
  pressTab(false);
  pressTab(true);
  assert.equal(ui.document.activeElement, firstFocus);
  confirm.props.onClick();
  confirm.props.onClick();
  assert.equal(submissions, 1, "Synchronous duplicate activation must be blocked");
  assert.equal(ui.document.activeElement, title, "Focus must stay in the dialog while buttons are disabled");
  firstFocus.disabled = true;
  pressTab(false);
  pressTab(true);
  assert.equal(ui.document.activeElement, title);
  let prevented = 0;
  const escape = () => tree.props.onCancel({ preventDefault: () => { prevented += 1; } });
  escape();
  assert.equal(closes, 0, "Escape must not dismiss a pending operation");
  resolveSubmission();
  await new Promise(setImmediate);
  escape();
  assert.equal(closes, 1);
  assert.equal(prevented, 2);
  if (!isAccount) trigger.isConnected = false;
  cleanup();
  assert.equal(dialog.listeners.has("keydown"), false);
  assert.equal(ui.document.activeElement, isAccount ? trigger : fallback);
  assert.equal(ui.document.body.style.overflow, "auto");
}

console.log("PASS MyPage dialogs: native semantics, safe initial focus, Escape, busy guard, opener/fallback focus, and scroll restoration");

{
  const ui = modalHarness({ myPage: "design-detail-modal" });
  const opener = ui.element();
  const fallback = ui.element();
  ui.document.activeElement = opener;
  let detailCloses = 0;
  let confirmations = 0;
  const tree = ui.exports.DesignDetailModal({
    design: { id: "plant-tray", title: "Example design", stlUrl: "/models/mini-tray.stl" },
    onClose: () => { detailCloses++; },
    onDelete: (id) => { assert.equal(id, "plant-tray"); confirmations++; },
    onTogglePublished() {},
    returnFocusRef: { current: opener },
    getFallbackFocusTargets: () => [fallback],
  });
  const items = flatten(tree);
  const detail = items.find(({ type }) => type === "dialog");
  assert(detail);
  const title = items.find(({ props }) => props.id === detail.props["aria-labelledby"]);
  const deleteButton = items.find(({ type, props }) => type === "button" && props.children === "삭제");
  const confirmation = items.find(({ type }) => type === ui.loadDesignConfirmation());
  const titleElement = ui.element();
  title.props.ref.current = titleElement;
  deleteButton.props.ref.current = ui.element();
  const mountDialog = (node) => {
    const element = ui.element();
    element.showModal = () => { ui.document.activeElement = element; };
    element.close = () => { ui.document.activeElement = ui.document.body; };
    node.props.ref.current = element;
    return ui.effects.pop()();
  };
  const closeDetail = mountDialog(detail);
  assert.equal(ui.document.activeElement, titleElement);
  assert.equal(detail.props["aria-modal"], "true");
  const clickInside = { target: {}, currentTarget: {} };
  detail.props.onMouseDown(clickInside);
  assert.equal(detailCloses, 0);

  let confirmationCloses = 0;
  const confirm = ui.loadDesignConfirmation()({
    ...confirmation.props, isOpen: true, onClose: () => { confirmationCloses++; },
  });
  assert.equal(confirm.type, "dialog");
  const cancel = flatten(confirm).find(({ type, props }) => type === "button" && props.children === "취소");
  const submit = flatten(confirm).find(({ type, props }) => type === "button" && props.children === "삭제하기");
  cancel.props.ref.current = ui.element();
  const closeConfirm = mountDialog(confirm);
  assert.equal(ui.document.activeElement, cancel.props.ref.current);
  confirm.props.onCancel({ preventDefault() {} });
  assert.equal(confirmationCloses, 1);
  assert.equal(detailCloses, 0);
  assert.equal(ui.document.body.style.overflow, "hidden");
  closeConfirm();
  assert.equal(ui.document.activeElement, deleteButton.props.ref.current);
  confirm.props.onMouseDown(clickInside);
  assert.equal(confirmationCloses, 1);
  const backdrop = {};
  confirm.props.onMouseDown({ target: backdrop, currentTarget: backdrop });
  assert.equal(confirmationCloses, 2);

  submit.props.onClick();
  assert.equal(confirmations, 1);
  opener.isConnected = false;
  closeDetail();
  assert.equal(ui.document.activeElement, fallback);
  assert.equal(ui.document.body.style.overflow, "auto");
}
console.log("PASS design dialogs: native semantics, initial focus, top-only Escape, backdrop and focus fallback");
