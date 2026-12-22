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

function harness(respond) {
  const requests = [];
  const context = createContext({
    AbortSignal, Event,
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
  function load(target) {
    const file = [target + ".ts", resolve(target, "index.ts")].find(existsSync);
    assert.ok(file, "Unresolved source module: " + target);
    if (modules.has(file)) return modules.get(file).exports;
    const loadedModule = { exports: {} };
    modules.set(file, loadedModule);
    const source = ts.transpileModule(readFileSync(file, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
      fileName: file,
    }).outputText;
    const require = (name) => load(name.startsWith("@/") ? resolve(root, "src", name.slice(2)) : resolve(dirname(file), name));
    new Script("(function(require, module, exports) {\n" + source + "\n})", { filename: file })
      .runInContext(context)(require, loadedModule, loadedModule.exports);
    return loadedModule.exports;
  }
  return { ...load(resolve(root, "src/entities/artwork/api/artworks")), requests };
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

test("공개는 meshyTaskId와 제목만 POST하고, 공개 취소는 id를 인코딩해 DELETE한다", async () => {
  const h = harness((request) =>
    request.method === "DELETE" ? new Response(null, { status: 204 }) : Response.json(serverArtwork, { status: 201 }));
  const artwork = await h.publishArtwork({ meshyTaskId: "task-1", title: "고양이" });
  assert.equal(artwork.id, "5");
  assert.equal(h.requests[0].url, baseUrl + "/api/artworks");
  assert.deepEqual(JSON.parse(h.requests[0].body), { meshyTaskId: "task-1", title: "고양이" });

  await h.unpublishArtwork("5/../x");
  assert.equal(h.requests[1].method, "DELETE");
  assert.equal(h.requests[1].url, baseUrl + "/api/artworks/" + encodeURIComponent("5/../x"));
});
