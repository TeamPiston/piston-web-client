import { i18n } from "./lib/i18n-stub.mjs";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { Script } from "node:vm";
import ts from "typescript";
import { memo } from "react";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const hookPath = "src/page-slices/create/model/use-create-attachments.ts";
const workspacePath = "src/page-slices/create/ui/create-workspace.tsx";
const chatPanelPath = "src/page-slices/create/ui/components/chat-panel.tsx";
const sources = new Map([
  hookPath,
  "src/page-slices/create/model/use-create-generation.ts",
  "src/page-slices/create/model/use-create-print-flow.ts",
  workspacePath,
  chatPanelPath,
  "src/page-slices/create/ui/components/create-workspace-layout.tsx",
  "src/page-slices/create/ui/components/chat-message-image.tsx",
  "src/page-slices/create/model/create-chat-messages.ts",
  "src/page-slices/create/model/model-utils.ts",
  "src/page-slices/create/model/mock-data.ts",
  "src/shared/mock/mock-data.ts",
  "src/shared/mock/mock-printers.ts",
  "src/shared/lib/index.ts",
  "src/shared/lib/use-mounted-ref.ts",
].map((path) => [resolve(root, path), ts.transpileModule(readFileSync(resolve(root, path), "utf8"), {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
    jsx: ts.JsxEmit.ReactJSX,
  },
  fileName: path,
}).outputText]));

function createHarness(context, { workspace = false, desktop = false, mock = true, messageImage = false } = {}) {
  const slots = [];
  const effects = new Map();
  const pendingEffects = new Set();
  const modules = new Map();
  const liveUrls = new Map();
  const created = [];
  const revoked = [];
  const timers = new Map();
  let cursor = 0;
  let rendering = false;
  let nextTimerId = 0;
  let networkRequests = 0;
  function registerEffect(setup, dependencies, phase) {
    const slot = cursor++;
    const previous = effects.get(slot);
    if (!previous || !dependencies || !previous.dependencies ||
        dependencies.length !== previous.dependencies.length ||
        !dependencies.every((dependency, index) => Object.is(dependency, previous.dependencies[index]))) {
      effects.set(slot, { setup, dependencies, phase, cleanup: previous?.cleanup });
      pendingEffects.add(slot);
    }
  }
  const react = {
    memo,
    useState(initial) {
      const slot = cursor++;
      if (!(slot in slots)) {
        slots[slot] = { value: typeof initial === "function" ? initial() : initial };
      }
      const cell = slots[slot];
      return [cell.value, (next) => {
        if (typeof next === "function") next(cell.value);
        cell.value = typeof next === "function" ? next(cell.value) : next;
      }];
    },
    useRef(initial) {
      const slot = cursor++;
      if (!(slot in slots)) slots[slot] = { current: initial };
      return slots[slot];
    },
    useEffect(setup, dependencies) {
      registerEffect(setup, dependencies, "passive");
    },
    useLayoutEffect(setup, dependencies) {
      registerEffect(setup, dependencies, "layout");
    },
    useCallback: (callback) => callback,
    useSyncExternalStore: () => desktop,
  };
  const jsx = (type, props) => ({ type, props });
  const unexpected = () => assert.fail("Attachment tests must not navigate or call print APIs");
  const stubs = {
    react,
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "next/image": { default: "Image" },
    "lucide-react": { CornerDownLeft: "Send", Menu: "Menu", Plus: "Plus", X: "X", ImageOff: "ImageOff" },
    "@/shared/ui/demo-notice": { DemoNotice: "DemoNotice" },
    "./chat-message-cards": {},
    "./chat-markdown": { ChatMarkdown: "ChatMarkdown" },
    "next/navigation": { useRouter: () => ({ push: unexpected }) },
    "@/entities/printer": { usePrinterQuery: () => ({ connectedPrinter: null, isPrinterConnected: false }) },
    "@/entities/print": { createPrintTask: unexpected, getCurrentPrintTask: unexpected },
    "@/features/print-artwork": { PrintSettingsModal: "PrintSettingsModal" },
    "@/widgets/header": { Header: "Header" },
    "./components/chat-panel": { ChatPanel: "ChatPanel" },
    "./components/history-sidebar": { HistorySidebar: "HistorySidebar" },
    "./components/preview-panel": { PreviewPanel: "PreviewPanel" },
    "./components/print-in-progress-modal": { PrintInProgressModal: "PrintInProgressModal" },
    "./components/printer-disconnected-modal": { PrinterDisconnectedModal: "PrinterDisconnectedModal" },
    "./components/version-history": { VersionHistory: "VersionHistory" },
  };
  function load(path) {
    if (modules.has(path)) return modules.get(path).exports;
    assert(sources.has(path), "Unexpected module: " + path);
    const loaded = { exports: {} };
    modules.set(path, loaded);
    const requireSource = (specifier) => {
      if (specifier === "@/shared/i18n") return i18n;
      if (Object.hasOwn(stubs, specifier)) return stubs[specifier];
      const target = specifier.startsWith("@/")
        ? resolve(root, "src", specifier.slice(2))
        : resolve(dirname(path), specifier);
      return load(sources.has(target + ".ts") ? target + ".ts"
        : sources.has(target + ".tsx") ? target + ".tsx" : resolve(target, "index.ts"));
    };
    new Script("(function(require, module, exports) {\n" + sources.get(path) + "\n})", {
      filename: path,
    }).runInNewContext({
      crypto: { randomUUID }, queueMicrotask,
      process: { env: { NODE_ENV: "production", NEXT_PUBLIC_USE_MOCK: String(mock) } },
      fetch() { networkRequests++; return unexpected(); },
      URL: class extends URL {
        static createObjectURL(file) {
          assert.equal(rendering, false, "URLs must not be allocated during render");
          const url = "blob:attachment-" + (created.length + 1);
          created.push(url);
          liveUrls.set(url, file);
          return url;
        }
        static revokeObjectURL(url) {
          assert.equal(rendering, false, "URLs must not be revoked during render");
          assert(liveUrls.delete(url), "Duplicate or unknown URL revocation: " + url);
          revoked.push(url);
        }
      },
      window: {
        setTimeout(callback) {
          timers.set(++nextTimerId, callback);
          return nextTimerId;
        },
        clearTimeout: (timerId) => timers.delete(timerId),
      },
    })(requireSource, loaded, loaded.exports);
    return loaded.exports;
  }
  let imageSource;
  const run = messageImage
    ? () => load(resolve(root, "src/page-slices/create/ui/components/chat-message-image.tsx")).ChatMessageImage({ image: imageSource })
    : workspace ? load(resolve(root, workspacePath)).default : load(resolve(root, hookPath)).useCreateAttachments;
  function unmount() {
    for (const effect of effects.values()) effect.cleanup?.();
    effects.clear();
    pendingEffects.clear();
  }
  context.after(() => {
    unmount();
    assert.equal(liveUrls.size, 0, "Every allocated URL must be released");
    assert.equal(created.length, revoked.length);
    assert.equal(timers.size, 0);
    assert.equal(networkRequests, 0, "Create attachment and Mock generation must not fetch");
  });
  return {
    created, revoked, liveUrls, timers, unmount,
    renderChatPanel: (props) => load(resolve(root, chatPanelPath)).ChatPanel(props),
    setMessageImage: (source) => { imageSource = source; },
    render() {
      cursor = 0;
      rendering = true;
      let result;
      try {
        const entry = run();
        result = entry?.type?.name === "CreateWorkspaceLayout" ? entry.type(entry.props) : entry;
      } finally {
        rendering = false;
      }
      for (const phase of ["layout", "passive"]) {
        for (const slot of pendingEffects) {
          const effect = effects.get(slot);
          if (effect.phase !== phase) continue;
          effect.cleanup?.();
          effect.cleanup = effect.setup();
        }
      }
      pendingEffects.clear();
      return result;
    },
    replayMountEffects() {
      for (const effect of effects.values()) effect.cleanup?.();
      for (const phase of ["layout", "passive"]) {
        for (const effect of effects.values()) {
          if (effect.phase === phase) effect.cleanup = effect.setup();
        }
      }
    },
  };
}

const imageFile = (name = "reference.png") => new File(["image"], name, { type: "image/png" });
const textFile = () => new File(["text"], "notes.txt", { type: "text/plain" });
const eventWith = (fields = {}) => ({
  ...fields,
  defaultPrevented: false,
  preventDefault() { this.defaultPrevented = true; },
});
const selectFiles = (files) => ({ target: { files, value: "selected-file" } });
const names = (images) => Array.from(images, (image) => image.name);

function findProps(tree, type, matches = () => true) {
  if (Array.isArray(tree)) {
    for (const child of tree) {
      const props = findProps(child, type, matches);
      if (props) return props;
    }
  } else if (tree && typeof tree === "object") {
    if (tree.type === type && matches(tree.props)) return tree.props;
    return findProps(tree.props?.children, type, matches);
  }
}

test("file selection filters non-images, clears input and keeps the fallback name", (context) => {
  const harness = createHarness(context);
  let hook = harness.render();
  for (const files of [null, [], [textFile()]]) {
    const event = selectFiles(files);
    hook.handleFileChange(event);
    assert.equal(event.target.value, "");
  }
  assert.equal(harness.created.length, 0);
  const selected = imageFile();
  hook.handleFileChange(selectFiles([textFile(), selected, imageFile("")]));
  hook = harness.render();
  assert.deepEqual(names(hook.attachedImages), ["reference.png", "붙여넣은 이미지"]);
  assert.equal(hook.attachmentError, null);
  assert.equal(harness.liveUrls.get(hook.attachedImages[0].url), selected);
  assert.equal(hook.attachedImages[0].file, selected);
  assert.notEqual(hook.attachedImages[0].id, hook.attachedImages[1].id);
});

for (const method of ["handleFileChange", "handlePaste", "handleDrop"]) {
  test(method + " enforces two images without allocating rejected URLs", (context) => {
    const harness = createHarness(context);
    let hook = harness.render();
    const files = [imageFile("first.png"), textFile(), imageFile("second.png"), imageFile("third.png")];
    const event = eventWith({ ...selectFiles(files), clipboardData: { files }, dataTransfer: { files } });
    hook[method](event);
    hook = harness.render();
    assert.deepEqual(names(hook.attachedImages), ["first.png", "second.png"]);
    assert.equal(hook.attachmentError, "사진은 최대 2장까지 첨부할 수 있어요.");
    assert.equal(harness.created.length, 2);
    if (method !== "handleFileChange") assert.equal(event.defaultPrevented, true);
    hook[method](event);
    hook.handleFileChange(selectFiles([textFile()]));
    assert.equal(harness.render().attachmentError, "사진은 최대 2장까지 첨부할 수 있어요.");
    assert.equal(harness.created.length, 2);
    assert.equal(harness.revoked.length, 0);
  });
}

test("paste preserves text defaults; drop and drag-over prevent navigation", (context) => {
  const harness = createHarness(context);
  const hook = harness.render();
  const textPaste = eventWith({ clipboardData: { files: [textFile()] } });
  hook.handlePaste(textPaste);
  assert.equal(textPaste.defaultPrevented, false);
  const emptyDrop = eventWith({ dataTransfer: { files: [textFile()] } });
  hook.handleDrop(emptyDrop);
  assert.equal(emptyDrop.defaultPrevented, true);
  const dragOver = eventWith();
  hook.handleDragOver(dragOver);
  assert.equal(dragOver.defaultPrevented, true);
  assert.equal(harness.created.length, 0);
});

test("back-to-back additions, removals and resets use current ownership before rerender", (context) => {
  const harness = createHarness(context);
  let hook = harness.render();
  hook.handleFileChange(selectFiles([imageFile("first.png")]));
  hook.handleFileChange(selectFiles([imageFile("second.png"), imageFile("rejected.png")]));
  hook.handleFileChange(selectFiles([imageFile("also-rejected.png")]));
  hook = harness.render();
  assert.deepEqual(names(hook.attachedImages), ["first.png", "second.png"]);
  assert.equal(hook.attachmentError, "사진은 최대 2장까지 첨부할 수 있어요.");
  assert.equal(harness.created.length, 2);
  const [removed, retained] = hook.attachedImages;
  hook.fileInputRef.current = { value: "selected-file" };
  hook.handleRemoveAttachment(removed.id);
  hook.handleRemoveAttachment(removed.id);
  hook.handleRemoveAttachment("missing-id");
  assert.equal(hook.fileInputRef.current.value, "");
  assert.deepEqual(harness.revoked, [removed.url]);
  assert.equal(harness.render().attachmentError, null);
  hook.handleFileChange(selectFiles([imageFile("replacement.png")]));
  hook = harness.render();
  assert.deepEqual(names(hook.attachedImages), ["second.png", "replacement.png"]);
  assert.equal(hook.attachedImages[0].url, retained.url);
  hook.resetAttachments();
  hook.resetAttachments();
  hook.handleFileChange(selectFiles([imageFile("after-reset.png")]));
  assert.deepEqual(names(harness.render().attachedImages), ["after-reset.png"]);
  harness.unmount();
});

test("mount effect replay and rerenders keep previews alive; unmount sees the latest addition", (context) => {
  const harness = createHarness(context);
  const hook = harness.render();
  harness.replayMountEffects();
  hook.handleFileChange(selectFiles([imageFile()]));
  const previewUrl = harness.render().attachedImages[0].url;
  for (let iteration = 0; iteration < 3; iteration += 1) {
    assert.equal(harness.render().attachedImages[0].url, previewUrl);
    assert.equal(harness.revoked.length, 0);
  }
  hook.handleFileChange(selectFiles([imageFile("latest.png")]));
  harness.unmount();
  assert.equal(harness.revoked.length, 2);
});

test("repeated attach/remove cycles allow the same file and release each URL exactly once", (context) => {
  const harness = createHarness(context);
  const selected = imageFile();
  let hook = harness.render();
  for (let iteration = 0; iteration < 20; iteration += 1) {
    const event = selectFiles([selected]);
    hook.handleFileChange(event);
    assert.equal(event.target.value, "");
    hook = harness.render();
    assert.equal(hook.attachedImages.length, 1);
    hook.handleRemoveAttachment(hook.attachedImages[0].id);
    hook = harness.render();
    assert.equal(hook.attachedImages.length, 0);
    assert.equal(harness.liveUrls.size, 0);
  }
  assert.equal(harness.created.length, 20);
  assert.equal(harness.revoked.length, 20);
});

for (const draft of ["", "  디자인 요청  "]) {
  test("workspace submits image names and resets attachments: " + JSON.stringify(draft), (context) => {
    const harness = createHarness(context, { workspace: true });
    let chat = findProps(harness.render(), "ChatPanel");
    chat.onSubmit(eventWith());
    assert.equal(findProps(harness.render(), "ChatPanel").messages.length, 0);
    chat.onFileChange(selectFiles([imageFile("selected.png")]));
    chat.onPaste(eventWith({ clipboardData: { files: [imageFile("pasted.png")] } }));
    chat.onDrop(eventWith({ dataTransfer: { files: [imageFile("rejected.png")] } }));
    chat = findProps(harness.render(), "ChatPanel");
    assert.equal(chat.attachmentError, "사진은 최대 2장까지 첨부할 수 있어요.");
    chat.onDraftChange(draft);
    chat = findProps(harness.render(), "ChatPanel");
    assert.equal(chat.attachmentError, null);
    chat.fileInputRef.current = { value: "selected-file" };
    chat.onSubmit(eventWith());
    chat = findProps(harness.render(), "ChatPanel");
    assert.equal(chat.messages.length, 1);
    assert.equal(chat.messages[0].role, "user");
    assert.equal(chat.messages[0].content,
      (draft.trim() || "참고 이미지를 바탕으로 디자인을 만들어 주세요.") +
      "\n참고 이미지: selected.png, pasted.png");
    assert.equal(chat.attachedImages.length, 0);
    assert.equal(chat.fileInputRef.current.value, "");
    assert.equal(chat.draft, "");
    assert.equal(chat.attachmentError, null);
    assert.equal(harness.liveUrls.size, 0);
    chat.onDrop(eventWith({ dataTransfer: { files: [imageFile("while-loading.png")] } }));
    chat = findProps(harness.render(), "ChatPanel");
    assert.equal(chat.isLoading, true);
    chat.onSubmit(eventWith());
    chat = findProps(harness.render(), "ChatPanel");
    assert.equal(chat.messages.length, 1);
    assert.deepEqual(names(chat.attachedImages), ["while-loading.png"]);
  });
}

for (const desktop of [false, true]) {
  test("workspace new chat clears attachments, warning and input; desktop=" + desktop, (context) => {
    const harness = createHarness(context, { workspace: true, desktop });
    let chat = findProps(harness.render(), "ChatPanel");
    chat.onDrop(eventWith({ dataTransfer: { files: [imageFile("remove.png")] } }));
    chat = findProps(harness.render(), "ChatPanel");
    chat.onRemoveAttachment(chat.attachedImages[0].id);
    chat.onFileChange(selectFiles([imageFile(), imageFile(), imageFile()]));
    if (!desktop) chat.onToggleHistory(); // 넓은 화면은 처음부터 펼쳐져 있다.
    const tree = harness.render();
    chat = findProps(tree, "ChatPanel");
    assert.equal(chat.attachmentError, "사진은 최대 2장까지 첨부할 수 있어요.");
    chat.fileInputRef.current = { value: "selected-file" };
    findProps(tree, "HistorySidebar").onNewChat();
    chat = findProps(harness.render(), "ChatPanel");
    assert.equal(chat.attachedImages.length, 0);
    assert.equal(chat.attachmentError, null);
    assert.equal(chat.fileInputRef.current.value, "");
    assert.equal(harness.liveUrls.size, 0);
    chat.onFileChange(selectFiles([imageFile("fresh.png")]));
    assert.deepEqual(names(findProps(harness.render(), "ChatPanel").attachedImages), ["fresh.png"]);
  });
}

const apiMimeError = "JPEG, PNG 또는 WebP 이미지만 첨부할 수 있어요.";
const apiSizeError = "이미지 크기는 최대 10 MiB까지 허용돼요.";
const apiLimitError = "사진은 최대 1장까지 첨부할 수 있어요.";
const maxApiImageSize = 10 * 1024 * 1024;

function attachWith(hook, method, files) {
  const event = eventWith({ ...selectFiles(files), clipboardData: { files }, dataTransfer: { files } });
  hook[method](event);
  return event;
}

for (const method of ["handleFileChange", "handlePaste", "handleDrop"]) {
  test(method + " validates API uploads before creating a URL and keeps the current file", (context) => {
    const harness = createHarness(context, { mock: false });
    const hook = harness.render();
    const unsupported = new File(["fixture"], "reference.gif", { type: "image/gif" });
    const oversized = new File([new Uint8Array(maxApiImageSize + 1)], "oversized.png", { type: "image/png" });

    const unsupportedEvent = attachWith(hook, method, [unsupported]);
    if (method !== "handleFileChange") assert.equal(unsupportedEvent.defaultPrevented, true);
    assert.equal(harness.render().attachmentError, apiMimeError);
    assert.equal(harness.created.length, 0);

    attachWith(hook, method, [oversized]);
    assert.equal(harness.render().attachmentError, apiSizeError);
    assert.equal(harness.created.length, 0);

    const file = new File(["fixture"], "reference.jpeg", { type: "image/jpeg" });
    attachWith(hook, method, [file]);
    const success = harness.render();
    assert.equal(success.attachmentError, null);
    assert.equal(success.attachedImages[0].file, file);
    assert.equal(success.imageAccept, "image/jpeg,image/png,image/webp");

    attachWith(hook, method, [unsupported]);
    assert.equal(harness.render().attachmentError, apiMimeError);
    attachWith(hook, method, [imageFile("second.png")]);
    const retained = harness.render();
    assert.equal(retained.attachmentError, apiLimitError);
    assert.equal(retained.attachedImages.length, 1);
    assert.equal(retained.attachedImages[0], success.attachedImages[0]);
    assert.equal(harness.created.length, 1);
    assert.deepEqual(harness.revoked, []);
  });
}

test("API accepts PNG at 10 MiB and WebP after removal, and releases new URLs on reset and unmount", (context) => {
  const harness = createHarness(context, { mock: false });
  const hook = harness.render();
  const png = new File([new Uint8Array(maxApiImageSize)], "boundary.png", { type: "image/png" });
  const webp = new File(["fixture"], "replacement.webp", { type: "image/webp" });
  hook.handleFileChange(selectFiles([png, webp]));
  let current = harness.render();
  assert.equal(current.attachmentError, apiLimitError);
  assert.equal(current.attachedImages.length, 1);
  assert.equal(current.attachedImages[0].file, png);

  hook.handleRemoveAttachment(current.attachedImages[0].id);
  assert.equal(harness.render().attachmentError, null);
  assert.equal(harness.liveUrls.size, 0);
  hook.handleFileChange(selectFiles([webp]));
  current = harness.render();
  assert.equal(current.attachedImages[0].file, webp);

  hook.resetAttachments();
  assert.equal(harness.render().attachedImages.length, 0);
  assert.equal(harness.liveUrls.size, 0);
  hook.handleFileChange(selectFiles([webp]));
  harness.unmount();
  assert.equal(harness.liveUrls.size, 0);
  assert.equal(harness.revoked.length, 3);
});

test("Mock still accepts broad image MIME and sizes above the API limit", (context) => {
  const harness = createHarness(context);
  const hook = harness.render();
  const gif = new File([new Uint8Array(maxApiImageSize + 1)], "fixture.gif", { type: "image/gif" });
  hook.handleFileChange(selectFiles([gif, imageFile()]));
  const state = harness.render();
  assert.equal(state.imageAccept, "image/*");
  assert.equal(state.attachedImages.length, 2);
  assert.equal(state.attachedImages[0].file, gif);
  assert.equal(state.attachmentError, null);
});

test("API paste leaves text alone and uses the same MIME validation for pasted files", (context) => {
  const harness = createHarness(context, { mock: false });
  const hook = harness.render();
  const text = attachWith(hook, "handlePaste", []);
  assert.equal(text.defaultPrevented, false);
  assert.equal(harness.render().attachmentError, null);
  const file = attachWith(hook, "handlePaste", [textFile()]);
  assert.equal(file.defaultPrevented, false);
  assert.equal(harness.render().attachmentError, apiMimeError);
  assert.equal(harness.created.length, 0);
});

test("API attachment error is announced and the file picker shows supported types", (context) => {
  const harness = createHarness(context, { workspace: true, mock: false });
  const chat = findProps(harness.render(), "ChatPanel");
  chat.onDrop(eventWith({ dataTransfer: { files: [textFile()] } }));
  const panel = harness.renderChatPanel(findProps(harness.render(), "ChatPanel"));
  const alert = findProps(panel, "p", (props) => props.role === "alert");
  const picker = findProps(panel, "input", (props) => props.type === "file");
  const attach = findProps(panel, "button", (props) => props["aria-label"] === "참고 이미지 첨부");
  assert.equal(alert.children, apiMimeError);
  assert.equal(attach["aria-describedby"], alert.id);
  assert.equal(picker.accept, "image/jpeg,image/png,image/webp");
});

test("sent message images own a distinct URL, release it on replacement and show a load-error fallback", async (context) => {
  const harness = createHarness(context, { messageImage: true });
  const first = imageFile("sent.png");
  harness.setMessageImage({ file: first, name: first.name });
  harness.render();
  await Promise.resolve();
  let preview = findProps(harness.render(), "Image");
  assert.equal(preview.alt, "sent.png");
  assert.match(preview.className, /object-contain/);
  assert.equal(harness.liveUrls.get(preview.src), first);
  const firstUrl = preview.src;
  preview.onError();
  assert.equal(findProps(harness.render(), "Image"), undefined);
  const second = imageFile("next.png");
  harness.setMessageImage({ file: second, name: second.name });
  harness.render();
  await Promise.resolve();
  preview = findProps(harness.render(), "Image");
  assert.equal(harness.liveUrls.has(firstUrl), false);
  assert.equal(harness.liveUrls.get(preview.src), second);
  harness.setMessageImage({ url: "https://storage.invalid/history.png", name: "전송된 이미지" });
  const remote = findProps(harness.render(), "Image");
  assert.equal(remote.src, "https://storage.invalid/history.png");
  assert.equal(harness.liveUrls.size, 0);
  harness.setMessageImage({ url: "javascript:alert(1)", name: "잘못된 URL" });
  assert.equal(findProps(harness.render(), "Image"), undefined);
});

test("a Mock message retains the actual submitted File after its composer URL is released", (context) => {
  const harness = createHarness(context, { workspace: true });
  const file = imageFile("retained.png");
  let chat = findProps(harness.render(), "ChatPanel");
  chat.onFileChange(selectFiles([file]));
  chat = findProps(harness.render(), "ChatPanel");
  const composerUrl = chat.attachedImages[0].url;
  chat.onSubmit({ preventDefault() {} });
  chat = findProps(harness.render(), "ChatPanel");
  assert.equal(chat.attachedImages.length, 0);
  assert.equal(chat.messages[0].images[0].file, file);
  assert.equal(harness.liveUrls.has(composerUrl), false);
});
