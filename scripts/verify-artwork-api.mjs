import { i18n } from "./lib/i18n-stub.mjs";
import assert from "node:assert/strict";
import { createAuthLocks } from "./test-auth-locks.mjs";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createContext, Script } from "node:vm";
import ts from "typescript";

// Feed 공개 작품 API 어댑터를 가짜 fetch로만 확인한다. 실제 네트워크 요청은 없다.
const root = fileURLToPath(new URL("..", import.meta.url));
const baseUrl = "https://artwork-contract.invalid";
const serverArtwork = {
  id: "5", title: "고양이", description: "", author: "cat_maker", mine: true, meshyTaskId: "task-1",
  modelUrl: "https://files.invalid/meshy/7/task-1.stl", glbUrl: "https://files.invalid/meshy/7/task-1.glb",
  colored: true, createdAt: "2026-12-22T00:00:00.000Z",
};

/** 훅과 함수 컴포넌트를 펼쳐 주는 최소 렌더러. key나 자리가 바뀌면 상태를 버린다. */
function createRenderer() {
  const instances = new Map();
  let current, seen, effects;
  const slot = (create) => {
    const owner = current, index = owner.cursor++;
    if (!(index in owner.slots)) owner.slots[index] = create();
    return [owner, index];
  };
  const react = {
    useState(initial) {
      const [owner, index] = slot(() => (typeof initial === "function" ? initial() : initial));
      return [owner.slots[index], (value) => {
        owner.slots[index] = typeof value === "function" ? value(owner.slots[index]) : value;
      }];
    },
    useRef(initial) {
      const [owner, index] = slot(() => ({ current: initial }));
      return owner.slots[index];
    },
    useId() {
      const [owner, index] = slot(() => "id");
      return owner.slots[index];
    },
    useEffect(run, deps) {
      const [owner, index] = slot(() => ({}));
      const effect = owner.slots[index];
      if (effect.deps && deps.every((value, i) => value === effect.deps[i])) return;
      effects.push(() => { effect.cleanup?.(); effect.deps = deps; effect.cleanup = run(); });
    },
  };
  const expand = (node, path) => {
    if (Array.isArray(node)) return node.map((child, index) => expand(child, path + "." + index));
    if (!node || typeof node !== "object") return node;
    if (typeof node.type !== "function") {
      return { ...node, props: { ...node.props, children: expand(node.props.children, path + "/" + node.type) } };
    }
    const id = path + "/" + node.type.name + "#" + (node.key ?? "");
    if (!instances.has(id)) instances.set(id, { slots: [] });
    const instance = instances.get(id), parent = current;
    seen.add(id);
    current = instance;
    instance.cursor = 0;
    const output = node.type(node.props);
    current = parent;
    return expand(output, id);
  };
  const render = (element) => {
    seen = new Set();
    effects = [];
    const tree = expand(element, "");
    for (const [id, instance] of instances) {
      if (seen.has(id)) continue;
      instances.delete(id);
      instance.slots.forEach((value) => value?.cleanup?.());
    }
    effects.forEach((run) => run());
    return tree;
  };
  return { react, render };
}

function harness(respond, { react = null, stubs: extraStubs = {} } = {}) {
  const requests = [];
  const context = createContext({
    AbortController, AbortSignal, Event, setTimeout, clearTimeout,
    process: { env: { NODE_ENV: "production", NEXT_PUBLIC_API_BASE_URL: baseUrl } },
    Headers, FormData, File, Blob, URL, URLSearchParams, ArrayBuffer,
    window: {
      navigator: { locks: createAuthLocks() },
      localStorage: { getItem: (key) => (key === "piston-access-token" ? "synthetic-access-token" : null), removeItem() {} },
      location: { origin: "https://frontend.invalid", pathname: "/feed", assign() {} },
      dispatchEvent() {},
    },
    async fetch(url, init) {
      requests.push({ url, ...init });
      return respond({ url, ...init });
    },
  });
  const modules = new Map();
  const jsx = (type, props, key) => ({ type, props, key });
  const stubs = {
    react,
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "fragment" },
    "@/shared/ui": { TextInput: "input", useNativeDialog: ({ onClose }) => ({ dialogRef: { current: null }, onCancel: onClose }) },
    "next/image": { default: "Image" },
    ...extraStubs,
  };
  function load(target) {
    const file = [target + ".ts", target + ".tsx", resolve(target, "index.ts")].find(existsSync);
    assert.ok(file, "Unresolved source module: " + target);
    if (modules.has(file)) return modules.get(file).exports;
    const loadedModule = { exports: {} };
    modules.set(file, loadedModule);
    const source = ts.transpileModule(readFileSync(file, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
      fileName: file,
    }).outputText;
    const require = (name) => name === "@/shared/i18n" ? i18n : stubs[name] ?? load(name === "@/entities/artwork" ? resolve(root, "src/entities/artwork/api/artworks") : name.startsWith("@/") ? resolve(root, "src", name.slice(2)) : resolve(dirname(file), name));
    new Script("(function(require, module, exports) {\n" + source + "\n})", { filename: file })
      .runInContext(context)(require, loadedModule, loadedModule.exports);
    return loadedModule.exports;
  }
  return { ...load(resolve(root, "src/entities/artwork/api/artworks")), requests, load: (path) => load(resolve(root, path)) };
}

test("목록은 서버 modelUrl을 stlUrl로 바꾸고 mine=true면 내 작품만 요청한다", async () => {
  const h = harness(() => Response.json([serverArtwork]));
  const [artwork] = await h.listArtworks({ mine: true });
  assert.equal(h.requests[0].url, baseUrl + "/api/artworks?mine=true");
  assert.equal(h.requests[0].method, "GET");
  assert.equal(artwork.stlUrl, serverArtwork.modelUrl);
  assert.equal(artwork.glbUrl, serverArtwork.glbUrl);
  assert.equal(artwork.thumbnailUrl, undefined);
  assert.equal(artwork.mine, true);

  await h.listArtworks();
  assert.equal(h.requests[1].url, baseUrl + "/api/artworks");
});

test("필수 필드가 없거나 목록이 아니면 거부한다", async () => {
  await assert.rejects(harness(() => Response.json({ ...serverArtwork, modelUrl: 3 })).getArtwork("5"));
  await assert.rejects(harness(() => Response.json(serverArtwork)).listArtworks());
});

test("공개는 meshyTaskId와 제목, 입력한 설명만 POST하고, 공개 취소는 id를 인코딩해 DELETE한다", async () => {
  const h = harness((request) =>
    request.method === "DELETE" ? new Response(null, { status: 204 }) : Response.json(serverArtwork, { status: 201 }));
  const artwork = await h.publishArtwork({ meshyTaskId: "task-1", title: "고양이" });
  assert.equal(artwork.id, "5");
  assert.equal(h.requests[0].url, baseUrl + "/api/artworks");
  assert.deepEqual(JSON.parse(h.requests[0].body), { meshyTaskId: "task-1", title: "고양이" });

  await h.publishArtwork({ meshyTaskId: "task-1", title: "고양이", description: "첫 줄\n둘째 줄" });
  assert.deepEqual(JSON.parse(h.requests.pop().body), { meshyTaskId: "task-1", title: "고양이", description: "첫 줄\n둘째 줄" });

  await h.unpublishArtwork("5/../x");
  assert.equal(h.requests[1].method, "DELETE");
  assert.equal(h.requests[1].url, baseUrl + "/api/artworks/" + encodeURIComponent("5/../x"));
});

const tick = () => new Promise((done) => setImmediate(done));
const textOf = (node) => Array.isArray(node) ? node.map(textOf).join("")
  : node && typeof node === "object" ? textOf(node.props.children)
    : ["string", "number"].includes(typeof node) ? String(node) : "";
const nodesOf = (node) => Array.isArray(node) ? node.flatMap(nodesOf)
  : node && typeof node === "object" ? [node, ...nodesOf(node.props.children)] : [];

/** 공개 버튼과 창을 가짜 fetch로 조작한다. respond는 목록 조회가 아닌 요청만 받는다. mine이 함수면 목록 조회의 응답을 직접 정한다. */
async function publishScreen(respond, mine = []) {
  const renderer = createRenderer();
  const h = harness((request) => request.method === "GET" ? (typeof mine === "function" ? mine() : Response.json(mine)) : respond(request), { react: renderer.react });
  const { PublishArtworkButton } = h.load("src/features/publish-artwork/ui/publish-artwork-button");
  let meshyTaskId = "task-1";
  const nodes = () => nodesOf(renderer.render({ type: PublishArtworkButton, props: { meshyTaskId } }));
  const find = (match) => nodes().find(match);
  const byId = (id) => find((node) => node.props.id === "id-" + id);
  const button = (label) => find((node) => node.type === "button" && textOf(node) === label);
  const focused = [];
  const screen = {
    find, byId, button, focused,
    writes: () => h.requests.filter(({ method }) => method !== "GET"),
    reads: () => h.requests.filter(({ method }) => method === "GET"),
    dialog: () => find((node) => node.type === "dialog"),
    alert: () => { const node = find((item) => item.props.role === "alert"); return node && Array.from(node.props.children, textOf); },
    status: () => textOf(find((node) => node.props.role === "status")),
    type: (id, value) => byId(id).props.onChange({ target: { value } }),
    submit() {
      for (const id of ["title", "description"]) byId(id).props.ref.current = { focus: () => focused.push(id) };
      find((node) => node.type === "form").props.onSubmit({ preventDefault() {} });
    },
    async switchModel(id) { meshyTaskId = id; nodes(); await tick(); },
  };
  nodes();
  await tick();
  return screen;
}
const created = () => Response.json(serverArtwork, { status: 201 });

test("공개 버튼은 빈 입력 창을 열고, 공백 제목과 글자 수 초과는 보내지 않는다", async () => {
  const s = await publishScreen(created);
  assert.equal(s.dialog(), undefined);
  s.button("Feed에 공개").props.onClick();
  assert.equal(s.byId("title").props.value, "");
  assert.equal(s.byId("description").props.value, "");
  assert.equal(textOf(s.byId("title-error")), "");

  s.type("title", "  \n ");
  assert.equal(textOf(s.byId("title-count")), "0/100");
  s.submit();
  assert.equal(textOf(s.byId("title-error")), "제목을 입력해 주세요.");
  assert.equal(s.byId("title").props["aria-invalid"], true);
  assert.deepEqual(s.focused, ["title"]);

  s.type("title", "\u{1F600}".repeat(100));
  assert.equal(textOf(s.byId("title-count")), "100/100");
  assert.equal(textOf(s.byId("title-error")), "");
  s.type("title", "a".repeat(101));
  assert.equal(textOf(s.byId("title-error")), "제목은 100자 이내로 입력해 주세요.");
  s.submit();
  s.type("title", "고양이");
  s.type("description", "a".repeat(1001));
  assert.equal(textOf(s.byId("description-count")), "1001/1000");
  s.submit();
  assert.deepEqual(s.focused, ["title", "title", "description"]);
  assert.equal(s.writes().length, 0);
});

test("앞뒤 공백을 지우고 빈 설명은 빼며, 전송 중 중복 제출과 닫기를 막는다", async () => {
  for (const [description, body] of [
    ["  \n ", { meshyTaskId: "task-1", title: "고양이" }],
    [" 첫 줄\n둘째 줄 ", { meshyTaskId: "task-1", title: "고양이", description: "첫 줄\n둘째 줄" }],
  ]) {
    let finish;
    const s = await publishScreen(() => new Promise((done) => { finish = done; }));
    s.button("Feed에 공개").props.onClick();
    s.type("title", "  고양이 ");
    s.type("description", description);
    s.submit();
    s.submit();
    await tick();
    assert.equal(s.writes().length, 1);
    assert.deepEqual(JSON.parse(s.writes()[0].body), body);
    assert.equal(s.button("공개 중...").props.disabled, true);
    assert.equal(s.button("취소").props.disabled, true);
    s.dialog().props.onCancel();
    assert(s.dialog(), "Escape must not hide a pending request");
    finish(created());
    await tick();
    assert.equal(s.dialog(), undefined);
    assert(s.button("Feed 공개 취소"));
    assert.equal(s.status(), "Feed에 공개했어요.");
  }
});

test("실패하면 창과 입력값을 유지하고 문자열·배열 오류를 보여준 뒤 다시 보낼 수 있다", async () => {
  const fallback = ["Feed에 공개하지 못했어요. 잠시 후 다시 시도해 주세요."];
  for (const [failure, expected] of [
    [() => Response.json({ message: "이미 Feed에 공개한 모델입니다." }, { status: 409 }), ["이미 Feed에 공개한 모델입니다."]],
    [() => Response.json({ message: ["첫 번째 오류", 3, "", "두 번째 오류"] }, { status: 400 }), ["첫 번째 오류", "두 번째 오류"]],
    [() => Response.json({ message: [] }, { status: 400 }), fallback],
    [() => { throw new TypeError("private-fixture"); }, fallback],
  ]) {
    let respond = failure;
    const s = await publishScreen(() => respond());
    s.button("Feed에 공개").props.onClick();
    s.type("title", "고양이");
    s.type("description", "설명");
    s.submit();
    await tick();
    assert.deepEqual(s.alert(), expected);
    assert.equal(s.byId("title").props.value, "고양이");
    assert.equal(s.byId("description").props.value, "설명");
    assert.equal(s.writes().length, 1, "Failures are never retried automatically");
    respond = created;
    s.submit();
    await tick();
    assert.equal(s.writes().length, 2);
    assert.equal(s.dialog(), undefined);
  }
});

test("모델을 바꾸면 창·입력값·메시지를 버리고 이전 모델의 늦은 응답도 무시한다", async () => {
  let finish;
  const s = await publishScreen(() => new Promise((done) => { finish = done; }));
  s.button("Feed에 공개").props.onClick();
  s.type("title", "이전 모델 제목");
  s.submit();
  await tick();
  await s.switchModel("task-2");
  assert.equal(s.dialog(), undefined);
  finish(created());
  await tick();
  assert(s.button("Feed에 공개"), "The previous model's result must not mark the new model as published");
  assert.equal(s.status(), "");
  s.button("Feed에 공개").props.onClick();
  assert.equal(s.byId("title").props.value, "");
});

test("취소와 Esc는 입력값을 버리고 닫으며, 공개 취소는 창 없이 바로 요청한다", async () => {
  const s = await publishScreen(created);
  for (const close of [() => s.button("취소").props.onClick(), () => s.dialog().props.onCancel()]) {
    s.button("Feed에 공개").props.onClick();
    s.type("title", "버릴 제목");
    close();
    assert.equal(s.dialog(), undefined);
  }
  s.button("Feed에 공개").props.onClick();
  assert.equal(s.byId("title").props.value, "");
  assert.equal(s.writes().length, 0);

  const published = await publishScreen(() => new Response(null, { status: 204 }), [serverArtwork]);
  published.button("Feed 공개 취소").props.onClick();
  assert.equal(published.dialog(), undefined);
  await tick();
  assert.deepEqual(published.writes().map(({ method }) => method), ["DELETE"]);
  assert(published.button("Feed에 공개"));
});

test("공개 상태 확인 중임을 알리고, 실패하면 다시 시도 버튼으로 상태만 다시 조회한다", async () => {
  const replies = [];
  const s = await publishScreen(() => assert.fail("Unexpected write"), () => new Promise((resolve, reject) => replies.push({ resolve, reject })));
  const checking = () => {
    assert.equal(s.status(), "Feed 공개 상태를 확인하는 중이에요.");
    assert.equal(s.find((node) => node.type === "button"), undefined);
  };
  const failures = [
    ({ resolve }) => resolve(Response.json({ message: "오류" }, { status: 500 })),
    ({ reject }) => reject(new TypeError("Failed to fetch")),
  ];
  for (const [index, fail] of failures.entries()) {
    checking();
    fail(replies[index]);
    await tick();
    assert.equal(textOf(s.find((node) => node.props.role === "alert")), "Feed 공개 상태를 확인하지 못했어요.");
    assert.equal(s.button("Feed에 공개"), undefined);
    assert.equal(s.reads().length, index + 1, "A failed check must not be retried automatically");
    s.button("다시 시도").props.onClick();
    checking();
    await tick();
    assert.equal(s.reads().length, index + 2);
    assert.equal(s.reads().at(-1).url, baseUrl + "/api/artworks?mine=true");
  }
  replies.at(-1).resolve(Response.json([serverArtwork]));
  await tick();
  assert(s.button("Feed 공개 취소"));
  assert.equal(s.button("다시 시도"), undefined);
  assert.equal(s.status(), "");
  assert.equal(s.writes().length, 0);
});

test("좋아요는 POST, 취소는 DELETE로 본문 없이 보내고 서버의 개수와 상태를 돌려준다", async () => {
  const h = harness(({ method }) => Response.json({ likeCount: method === "POST" ? 4 : 3, liked: method === "POST" }));
  const { setArtworkLike } = h.load("src/features/like-artwork/api/set-artwork-like");
  assert.deepEqual({ ...await setArtworkLike("5/../x", true) }, { likeCount: 4, liked: true });
  assert.deepEqual({ ...await setArtworkLike("5", false) }, { likeCount: 3, liked: false });
  assert.deepEqual(h.requests.map(({ method, url, body }) => [method, url, body]), [
    ["POST", baseUrl + "/api/artworks/" + encodeURIComponent("5/../x") + "/like", undefined],
    ["DELETE", baseUrl + "/api/artworks/5/like", undefined],
  ]);
  for (const body of [{}, { likeCount: 1 }, { liked: true }, { likeCount: -1, liked: true }, { likeCount: "1", liked: true }]) {
    await assert.rejects(harness(() => Response.json(body)).load("src/features/like-artwork/api/set-artwork-like").setArtworkLike("5", true));
  }
});

test("목록의 좋아요 값은 둘 다 올바를 때만 읽고, 없어도 작품은 그대로 읽는다", async () => {
  const read = async (fields) => (await harness(() => Response.json([{ ...serverArtwork, ...fields }])).listArtworks())[0];
  assert.deepEqual({ ...(await read({ likeCount: 0, liked: false })).like }, { likeCount: 0, liked: false });
  for (const fields of [{}, { likeCount: 2 }, { liked: true }, { likeCount: null, liked: false }]) {
    const artwork = await read(fields);
    assert.equal(artwork.like, undefined);
    assert.equal(artwork.title, serverArtwork.title);
  }
});

/** 응답을 직접 끝낼 수 있는 좋아요 버튼. 확정값은 화면처럼 바깥에서 보관한다. */
function likeButton(like) {
  const renderer = createRenderer();
  const replies = [];
  const h = harness(() => new Promise((resolve, reject) => replies.push({ resolve, reject })), { react: renderer.react });
  const { ApiLikeButton } = h.load("src/features/like-artwork/ui/api-like-button");
  const render = () => nodesOf(renderer.render({
    type: ApiLikeButton, props: { artworkId: "5", like, onChange: (next) => { like = next; } },
  }));
  const button = () => render().find((node) => node.type === "button");
  return {
    requests: h.requests, replies,
    click: () => button().props.onClick(),
    shown: () => { const node = button(); return [textOf(node), node.props["aria-pressed"], node.props["aria-busy"]]; },
    alert: () => textOf(render().find((node) => node.props.role === "alert")),
    unmount: () => renderer.render(null),
  };
}

test("좋아요를 누르면 바로 반영하고, 연속 클릭은 한 번만 보내며, 서버 값으로 맞춘다", async () => {
  const b = likeButton({ likeCount: 3, liked: false });
  assert.deepEqual(b.shown(), ["3", false, false]);
  b.click();
  assert.deepEqual(b.shown(), ["4", true, true]);
  b.click();
  b.click();
  await tick();
  assert.equal(b.requests.length, 1);
  assert.equal(b.requests[0].method, "POST");

  // 그 사이 다른 사람이 누른 것까지 서버 값에 들어 있다.
  b.replies[0].resolve(Response.json({ likeCount: 9, liked: true }, { status: 201 }));
  await tick();
  assert.deepEqual(b.shown(), ["9", true, false]);

  b.click();
  await tick();
  assert.deepEqual(b.shown(), ["8", false, true]);
  assert.equal(b.requests[1].method, "DELETE");
  b.replies[1].resolve(Response.json({ likeCount: 8, liked: false }));
  await tick();
  assert.deepEqual(b.shown(), ["8", false, false]);
  assert.equal(b.alert(), "");
});

test("좋아요가 실패하면 이전 값으로 되돌리고 안내하며, 다시 누를 수 있다", async () => {
  const failures = [
    ({ resolve }) => resolve(Response.json({ message: "오류" }, { status: 500 })),
    ({ resolve }) => resolve(Response.json({ ok: true })),
    ({ reject }) => reject(new TypeError("Failed to fetch")),
  ];
  for (const fail of failures) {
    const b = likeButton({ likeCount: 3, liked: true });
    b.click();
    await tick();
    assert.deepEqual(b.shown(), ["2", false, true]);
    fail(b.replies[0]);
    await tick();
    assert.deepEqual(b.shown(), ["3", true, false]);
    assert.equal(b.alert(), "좋아요를 반영하지 못했어요. 다시 눌러 주세요.");
    assert.equal(b.requests.length, 1, "A failed like must not be retried automatically");

    b.click();
    await tick();
    assert.equal(b.alert(), "");
    b.replies[1].resolve(Response.json({ likeCount: 2, liked: false }));
    await tick();
    assert.deepEqual(b.shown(), ["2", false, false]);
    b.unmount();
  }
});

test("Feed는 좋아요 값이 있는 작품에만 버튼을 넣고, 확정된 값을 목록에 보관한다", async () => {
  const renderer = createRenderer();
  const list = [{ ...serverArtwork, likeCount: 3, liked: false }, { ...serverArtwork, id: "6" }];
  const h = harness(() => Response.json(list), { react: renderer.react, stubs: {
    "@/features/like-artwork": { ApiLikeButton: "ApiLikeButton", LikeButton: "LikeButton" },
    "@/features/feed-search": { EmptyResult: "EmptyResult", FeedSearchInput: "FeedSearchInput", useFeedSearch: (items) => ({ query: "", setQuery() {}, filteredItems: items }) },
    "@/shared/mock/mock-data": { isMockModeEnabled: () => false },
    "@/widgets/header": { Header: "Header" },
  } });
  const { default: FeedPage } = h.load("src/page-slices/feed/ui/feed-page");
  const cards = () => nodesOf(renderer.render({ type: FeedPage, props: {} })).filter((node) => node.props.artwork);
  cards();
  await tick();
  const [supported, unsupported] = cards();
  assert.equal(supported.props.likeSlot.type, "ApiLikeButton");
  assert.equal(unsupported.props.likeSlot, undefined);
  assert.equal(nodesOf(renderer.render({ type: FeedPage, props: {} })).some((node) => node.props.role === "alert"), false);

  supported.props.likeSlot.props.onChange({ likeCount: 4, liked: true });
  assert.deepEqual(cards()[0].props.likeSlot.props.like, { likeCount: 4, liked: true });
  assert.equal(cards()[1].props.likeSlot, undefined);
});
