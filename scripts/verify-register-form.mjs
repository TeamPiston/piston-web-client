import { i18n } from "./lib/i18n-stub.mjs";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createContext, Script } from "node:vm";
import test from "node:test";
import ts from "typescript";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const event = () => ({ preventDefault() {} });

// Actual hook, component, client and validators. Effects and rerenders are explicit,
// not React batching/StrictMode/DOM. No ambient fetch is available in this VM.
function harness({ mock = false, enabled = true, component = false, login = async () => true } = {}) {
  const cells = [];
  const effects = [];
  const modules = new Map();
  const requests = [];
  const logs = [];
  const authChanges = [];
  const logins = [];
  const navigations = [];
  let cursor = 0;
  let mounted = true;
  let setterCount = 0;
  const react = {
    useState(initial) {
      const index = cursor++;
      if (!(index in cells)) cells[index] = typeof initial === "function" ? initial() : initial;
      return [cells[index], (value) => {
        setterCount += 1;
        assert(mounted, "Unexpected setter after unmount");
        cells[index] = typeof value === "function" ? value(cells[index]) : value;
      }];
    },
    useRef(initial) {
      const index = cursor++;
      if (!(index in cells)) cells[index] = { current: initial };
      return cells[index];
    },
    useEffect(setup) {
      const index = cursor++;
      if (!(index in cells)) { cells[index] = true; effects.push({ setup, cleanup: null }); }
    },
  };
  const context = createContext({
    Event,
    process: { env: { NEXT_PUBLIC_USE_MOCK: String(mock), NEXT_PUBLIC_ENABLE_REGISTRATION_API: String(enabled), NEXT_PUBLIC_API_BASE_URL: "https://registration.invalid", NODE_ENV: "production" } },
    AbortController, Headers, FormData, Blob, URLSearchParams, ArrayBuffer, TextEncoder,
    console: Object.fromEntries(["log", "error", "warn", "debug", "info"].map((name) => [name, (...args) => logs.push(args)])),
    window: {
      localStorage: { getItem: () => "fixture-token", removeItem: (key) => authChanges.push(key) },
      dispatchEvent: () => authChanges.push("event"),
      location: { pathname: "/register/form", assign: () => authChanges.push("redirect") },
    },
    fetch: (url, options) => new Promise((resolveResponse, reject) => requests.push({ url, ...options, resolve: resolveResponse, reject })),
  });
  function load(path) {
    if (modules.has(path)) return modules.get(path).exports;
    const loaded = { exports: {} };
    modules.set(path, loaded);
    const require = (specifier) => {
      if (specifier === "@/shared/i18n") return i18n;
      if (specifier === "react") return react;
      if (specifier === "react/jsx-runtime") return { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) };
      // 로그인 자체(토큰 저장·사용자 확인)는 test:login-form이 실제 Provider로 검사한다.
      if (specifier === "@/entities/session") return { useAuth: () => ({ loginWithCredentials: (credentials, signal) => {
        logins.push({ credentials: { ...credentials }, signal });
        return login(signal);
      } }) };
      if (specifier === "next/navigation") return { useRouter: () => ({ push: (path) => navigations.push(path) }) };
      if (specifier === "lucide-react") return { Eye: "Eye", EyeOff: "EyeOff", Check: "Check", Circle: "Circle" };
      const target = specifier.startsWith("@/") ? resolve(root, "src", specifier.slice(2)) : resolve(dirname(path), specifier);
      return load([target + ".ts", target + ".tsx", resolve(target, "index.ts")].find(existsSync));
    };
    const source = ts.transpileModule(readFileSync(path, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX }, fileName: path,
    }).outputText;
    new Script(`(function(require,module,exports){${source}\n})`, { filename: path }).runInContext(context)(require, loaded, loaded.exports);
    return loaded.exports;
  }
  const hook = load(resolve(root, "src/features/auth-register/model/use-register-form.ts")).useRegisterForm;
  const renderComponent = component ? load(resolve(root, "src/features/auth-register/ui/register-form.tsx")).RegisterForm : null;
  const render = () => {
    cursor = 0;
    const result = renderComponent ? renderComponent() : hook();
    for (const effect of effects) if (!effect.cleanup) effect.cleanup = effect.setup();
    return result;
  };
  const cleanup = () => { for (const effect of effects) effect.cleanup?.(); };
  return {
    render, requests, logs, authChanges, logins, navigations,
    setters: () => setterCount,
    unmount() { cleanup(); mounted = false; },
    replay() { cleanup(); for (const effect of effects) effect.cleanup = effect.setup(); },
  };
}

function fill(h, email = "fixture@gsm.hs.kr", password = "Fixture123!") {
  const form = h.render();
  form.setEmail(email);
  form.setId("fixture1");
  form.setPassword(password);
  form.handleAuthCodeChange("123456");
  return h.render();
}
function reply(request, status = 204) {
  request.resolve(new Response(status === 204 ? null : JSON.stringify({ message: "INTERNAL-SENSITIVE-FIXTURE" }), {
    status, headers: { "Content-Type": "application/json" },
  }));
}
function nodes(tree) {
  if (!tree || typeof tree !== "object") return [];
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  return [tree, ...nodes(tree.props?.children)];
}
const text = (tree) => {
  if (Array.isArray(tree)) return tree.map(text).join("");
  if (typeof tree === "string" || typeof tree === "number") return String(tree);
  return tree && typeof tree === "object" ? text(tree.props?.children) : "";
};

test("API activation is opt-in; disabled handlers cannot issue HTTP", async () => {
  const h = harness({ enabled: false });
  const form = fill(h);
  assert.equal(form.isRegistrationAvailable, false);
  await form.handleEmailAuth();
  await form.handleSubmit(event());
  assert.equal(h.requests.length, 0);
});

const signupEmailCases = [
  ["student@gsm.hs.kr", true],
  ["student@gmail.com", true],
  ["STUDENT@GMAIL.COM", true],
  ["student@GSM.HS.KR", true],
  ["  student@gmail.com  ", true],
  ["student.name@gmail.com", true],
  ["student+test@gmail.com", true],
  [".student@gmail.com", false],
  ["student..name@gmail.com", false],
  ["student.@gmail.com", false],
  ["a".repeat(64) + "@gmail.com", true],
  ["a".repeat(65) + "@gmail.com", false],
  [".student@gsm.hs.kr", false],
  ["student..name@gsm.hs.kr", false],
  ["student.@gsm.hs.kr", false],
  ["a".repeat(64) + "@gsm.hs.kr", true],
  ["a".repeat(65) + "@gsm.hs.kr", false],
  ["student@naver.com", false],
  ["student@daum.net", false],
  ["student@gmail.com.example.com", false],
  ["student@notgmail.com", false],
  ["student@@gmail.com", false],
  ["@gmail.com", false],
  ["stu dent@gmail.com", false],
];

for (const mock of [true, false]) {
  for (const [email, allowed] of signupEmailCases) {
    test("signup email " + JSON.stringify(email) + " in " + (mock ? "Mock" : "API") + " mode", async () => {
      const h = harness({ mock });
      const form = fill(h, email);
      assert.equal(form.emailValid, allowed);
      assert.equal(form.isFormValid, allowed);

      const sending = form.handleEmailAuth();
      assert.equal(h.requests.length, allowed && !mock ? 1 : 0);
      if (allowed && !mock) {
        assert.equal(h.requests[0].url, "https://registration.invalid/send");
        assert.equal(JSON.parse(h.requests[0].body).email, email.trim());
        reply(h.requests[0]);
      }
      await sending;
      if (allowed && !mock) {
        assert.equal(h.render().authCode, "");
        h.render().handleAuthCodeChange("654321");
      }

      const submitting = h.render().handleSubmit(event());
      assert.equal(h.requests.length, allowed && !mock ? 2 : 0);
      if (allowed && !mock) {
        assert.equal(h.requests[1].url, "https://registration.invalid/signup");
        assert.deepEqual(JSON.parse(h.requests[1].body), {
          email: email.trim(), id: "fixture1", password: "Fixture123!", code: "654321",
        });
        reply(h.requests[1]);
      }
      await submitting;
      assert.equal(h.render().isSignupComplete, allowed && !mock);
    });
  }
}


const signupPasswordCases = [
  ["4 characters", "Ab1!", false],
  ["7 characters", "Abc123!", false],
  ["8 characters with Gmail", "Abcd123!", true, "student@gmail.com"],
  ["20 characters with school email", "a".repeat(19) + "!", true, "student@gsm.hs.kr"],
  ["21 characters", "a".repeat(20) + "!", false],
  ["no special character", "Abcde123", false],
  ["surrogate pairs below the server minimum", "\u{1F600}".repeat(4) + "!", false],
  ["variation selector below the server minimum", "abcde!\u2600\uFE0F", false],
  ["a supplementary character at the server minimum", "abcdef\u{1F600}!", true],
  ["supplementary and presentation sequences at the server maximum", "a".repeat(17) + "\u{1F600}\uFE0F\u2600\uFE0F!", true],
  ["supplementary and presentation sequences beyond the server maximum", "a".repeat(18) + "\u{1F600}\uFE0F\u2600\uFE0F!", false],
];

for (const mock of [true, false]) {
  for (const [name, password, allowed, email = "student@gsm.hs.kr"] of signupPasswordCases) {
    test("signup password " + name + " in " + (mock ? "Mock" : "API") + " mode", async () => {
      const h = harness({ mock });
      const form = fill(h, email, password);
      assert.equal(form.passwordValid, allowed);
      assert.equal(form.isFormValid, allowed);

      const sending = form.handleEmailAuth();
      assert.equal(h.requests.length, mock ? 0 : 1);
      if (!mock) {
        assert.equal(h.requests[0].url, "https://registration.invalid/send");
        assert.deepEqual(JSON.parse(h.requests[0].body), { email });
        reply(h.requests[0]);
      }
      await sending;
      assert.equal(h.render().authCode, mock ? "123456" : "");
      if (!mock) h.render().handleAuthCodeChange("123456");

      const submitting = h.render().handleSubmit(event());
      assert.equal(h.requests.length, mock ? 0 : allowed ? 2 : 1);
      if (allowed && !mock) {
        assert.equal(h.requests[1].url, "https://registration.invalid/signup");
        assert.deepEqual(JSON.parse(h.requests[1].body), { email, id: "fixture1", password, code: "123456" });
        reply(h.requests[1]);
      }
      await submitting;
      assert.equal(h.render().isSignupComplete, allowed && !mock);
    });
  }
}

test("correcting a short password preserves the entered email and code before signup", async () => {
  const h = harness();
  const form = fill(h, "student@gmail.com", "Abc123!");
  const rejected = form.handleSubmit(event());
  assert.equal(h.requests.length, 0);
  await rejected;
  h.render().setPassword("Abcd123!");
  const corrected = h.render();
  assert.equal(corrected.authCode, "123456");
  assert.equal(corrected.email, "student@gmail.com");
  const submitting = corrected.handleSubmit(event());
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].url, "https://registration.invalid/signup");
  reply(h.requests[0]);
  await submitting;
  assert.equal(h.render().isSignupComplete, true);
});


test("signup rejects incomplete or non-ASCII pasted codes before transport and keeps edits intact", async () => {
  const h = harness();
  fill(h);
  for (const code of ["12345", "1234567", "12ab56", "１２３４５６", "123456\n", " 123456"]) {
    h.render().handleAuthCodeChange(code);
    const form = h.render();
    assert.equal(form.authCode, code);
    assert.equal(form.authCodeValid, false);
    await form.handleSubmit(event());
    assert.equal(h.requests.length, 0);
  }
  h.render().handleAuthCodeChange("012345");
  const form = h.render();
  assert.equal(form.authCodeValid, true);
  const pending = form.handleSubmit(event());
  assert.equal(JSON.parse(h.requests[0].body).code, "012345");
  reply(h.requests[0]);
  await pending;
});

test("signup login ID accepts exactly 4–12 ASCII letters or digits", async () => {
  for (const [id, allowed] of [["abc", false], ["Abc4", true], ["a".repeat(12), true],
    ["a".repeat(13), false], ["abcd_1", false], ["Ａbc4", false]]) {
    const h = harness();
    fill(h);
    h.render().setId(id);
    const form = h.render();
    assert.equal(form.idValid, allowed);
    const pending = form.handleSubmit(event());
    assert.equal(h.requests.length, allowed ? 1 : 0);
    if (allowed) reply(h.requests[0]);
    await pending;
  }
});

test("signup accepts exactly the server password punctuation set", () => {
  const allowed = "{}[]/?.,;:|)*~`!^-_+<>@#$%&\\=('\"";
  const h = harness();
  fill(h);
  for (let code = 32; code <= 126; code++) {
    const character = String.fromCharCode(code);
    h.render().setPassword("abcdefg" + character);
    assert.equal(h.render().passwordValid, allowed.includes(character), JSON.stringify(character));
  }
  for (const character of ["！", "—", "€"]) {
    h.render().setPassword("abcdefg" + character);
    assert.equal(h.render().passwordValid, false);
  }
});

test("send validates email, locks synchronously, reports acceptance and allows resend", async () => {
  const h = harness();
  await h.render().handleEmailAuth();
  assert.equal(h.requests.length, 0);
  const form = fill(h);
  const pending = form.handleEmailAuth();
  await form.handleEmailAuth();
  await form.handleSubmit(event());
  assert.equal(h.requests.length, 1);
  assert.equal(h.render().pendingAction, "send");
  assert.equal(h.requests[0].url, "https://registration.invalid/send");
  assert.equal(h.requests[0].method, "POST");
  assert.deepEqual(JSON.parse(h.requests[0].body), { email: "fixture@gsm.hs.kr" });
  form.setEmail("changed@gsm.hs.kr");
  assert.equal(h.render().email, "fixture@gsm.hs.kr", "Pending form remains consistent");
  reply(h.requests[0]);
  await pending;
  assert.match(h.render().requestMessage, /접수/);
  assert.equal(h.render().isSignupComplete, false);
  assert.equal(h.render().authError, false);
  h.render().handleAuthConfirm();
  assert.equal(h.render().authError, false, "API mode must not run Mock confirmation");
  const resend = h.render().handleEmailAuth();
  reply(h.requests[1]);
  await resend;
  assert.deepEqual(h.logs, []);
});

test("successful initial send and resend invalidate the entered code before signup", async () => {
  const h = harness({ component: true });
  let tree = h.render();
  const input = (placeholder) => nodes(tree).find((node) => node.props?.placeholder === placeholder);
  const button = (label) => nodes(tree).find((node) => node.type === "button" && text(node) === label);
  const enter = (placeholder, value) => input(placeholder).props.onChange({ target: { value } });
  const codePlaceholder = "인증번호 6자리를 입력해 주세요.";
  enter("이메일을 입력해 주세요.", "fixture@gmail.com");
  enter("아이디를 입력해 주세요.", "fixture1");
  enter("비밀번호를 입력해 주세요.", "Fixture123!");
  enter(codePlaceholder, "1234567");
  tree = h.render();
  assert.equal(input(codePlaceholder).props["aria-invalid"], true);

  const initial = button("인증").props.onClick();
  assert.deepEqual(JSON.parse(h.requests[0].body), { email: "fixture@gmail.com" });
  reply(h.requests[0]);
  await initial;
  tree = h.render();
  assert.equal(input(codePlaceholder).props.value, "", "Initial issuance replaces any pre-entered code");
  assert.equal(input(codePlaceholder).props["aria-invalid"], false);

  enter(codePlaceholder, "123456");
  tree = h.render();
  const submit = tree.props.onSubmit;
  const send = button("인증").props.onClick;
  const resend = send();
  await send();
  await submit(event());
  assert.equal(h.requests.length, 2, "Only the two code requests have been sent");
  assert.equal(h.requests[1].url, "https://registration.invalid/send");
  assert.deepEqual(JSON.parse(h.requests[1].body), { email: "fixture@gmail.com" });
  tree = h.render();
  assert.equal(nodes(tree).find((node) => node.type === "fieldset").props.disabled, true);
  enter("이메일을 입력해 주세요.", "different@gmail.com");
  enter("아이디를 입력해 주세요.", "different1");
  enter("비밀번호를 입력해 주세요.", "Different123!");
  enter(codePlaceholder, "888888");
  reply(h.requests[1]);
  await resend;
  const staleSignup = submit(event());
  const requestCount = h.requests.length;
  if (requestCount > 2) reply(h.requests[2], 401);
  await staleSignup;
  assert.equal(requestCount, 2, "A submit handler from before settlement cannot send the old code");

  tree = h.render();
  assert.match(text(tree), /발송 요청이 접수/);
  assert.equal(input(codePlaceholder).props.value, "");
  assert.equal(input(codePlaceholder).props["aria-invalid"], false);
  assert.equal(button("회원가입").props.disabled, true);
  assert.equal(input("이메일을 입력해 주세요.").props.value, "fixture@gmail.com");
  assert.equal(input("아이디를 입력해 주세요.").props.value, "fixture1");
  assert.equal(input("비밀번호를 입력해 주세요.").props.value, "Fixture123!");
  await tree.props.onSubmit(event());
  assert.equal(h.requests.length, 2);

  enter(codePlaceholder, "654321");
  tree = h.render();
  assert.equal(button("회원가입").props.disabled, false);
  const signup = tree.props.onSubmit(event());
  assert.equal(h.requests.length, 3);
  assert.equal(h.requests[2].url, "https://registration.invalid/signup");
  assert.deepEqual(JSON.parse(h.requests[2].body), {
    email: "fixture@gmail.com", id: "fixture1", password: "Fixture123!", code: "654321",
  });
  reply(h.requests[2]);
  await signup;
  assert.match(text(h.render()), /회원가입이 완료/);
});

test("successful resend clears a previously received code", async () => {
  const h = harness();
  const form = fill(h);
  form.handleAuthCodeChange("");
  const first = h.render().handleEmailAuth();
  reply(h.requests[0]);
  await first;
  h.render().handleAuthCodeChange("123456");

  const resend = h.render().handleEmailAuth();
  reply(h.requests[1]);
  await resend;
  const current = h.render();
  assert.equal(current.authCode, "", "Successful resend replaces the earlier code");
  assert.equal(current.isFormValid, false);
  await current.handleSubmit(event());
  assert.equal(h.requests.length, 2);
});

test("a discarded verification code asks for a new one, and a mismatch keeps the resend guidance", async () => {
  const discarded = "인증코드를 5회 잘못 입력해 코드가 만료되었습니다. 인증코드를 다시 요청해 주세요.";
  for (const [message, expected] of [
    [discarded, discarded],
    ["인증코드가 일치하지 않거나 만료되었습니다.", "인증코드가 올바르지 않거나 만료되었습니다. 코드를 확인하거나 다시 발송해 주세요."],
  ]) {
    const h = harness();
    fill(h);
    const pending = h.render().handleSubmit(event());
    h.requests[0].resolve(Response.json({ statusCode: 401, message, error: "Unauthorized" }, { status: 401 }));
    await pending;
    assert.equal(h.render().requestError, expected);
    assert.equal(h.requests.length, 1);
  }
});

for (const status of [200, 400, 401, 409, 429, 500, "network"]) {
  for (const action of ["send", "signup"]) {
    test(`${action} ${status}: safe error, session intact and retry succeeds`, async () => {
      const h = harness();
      const form = fill(h);
      const call = () => action === "send" ? h.render().handleEmailAuth() : h.render().handleSubmit(event());
      if (action === "send") {
        const initial = call();
        reply(h.requests[0]);
        await initial;
        h.render().handleAuthCodeChange("123456");
      }
      const pending = call();
      const failedRequestCount = action === "send" ? 2 : 1;
      assert.equal(h.requests.length, failedRequestCount);
      const failingRequest = h.requests.at(-1);
      if (status === "network") failingRequest.reject(new TypeError("PRIVATE-NETWORK-FIXTURE"));
      else reply(failingRequest, status);
      await pending;
      const expectedErrors = {
        send: { 400: /이메일 주소가 올바른지/, 409: /이미 가입된 이메일/ },
        signup: { 400: /입력 정보를 확인/, 401: /만료되었습니다.*다시 발송/, 409: /이메일 또는 아이디/ },
      };
      const expected = status === 429 ? /요청이 너무 많습니다/
        : status === "network" ? /서버에 연결할 수 없습니다/
        : expectedErrors[action][status] ?? /완료하지 못했습니다/;
      assert.match(h.render().requestError, expected);
      const uncertainSend = action === "send" && ![400, 409, 429].includes(status);
      assert.equal(h.render().authCode, uncertainSend ? "" : "123456");
      assert.equal(h.render().isFormValid, !uncertainSend);
      if (uncertainSend) {
        assert.match(h.render().requestError, /발송 여부를 확인할 수 없습니다.*다시 발송/);
        await h.render().handleSubmit(event());
        assert.equal(h.requests.length, failedRequestCount);
      }
      assert(!h.render().requestError.includes("FIXTURE"));
      assert.equal(h.render().requestMessage, "");
      assert.equal(h.render().pendingAction, null);
      assert.equal(h.render().isSignupComplete, false);
      assert.deepEqual(h.authChanges, []);
      assert.equal(form.password, "Fixture123!");
      assert.equal(h.render().password, form.password);
      const retry = call();
      assert.equal(h.requests.length, failedRequestCount + 1);
      if (action === "send") {
        assert.equal(h.requests.at(-1).url, "https://registration.invalid/send");
        assert.deepEqual(JSON.parse(h.requests.at(-1).body), { email: "fixture@gsm.hs.kr" });
      }
      reply(h.requests.at(-1));
      await retry;
      assert.equal(h.render().requestError, "");
      assert(h.render().requestMessage);
      if (action === "send") {
        assert.equal(h.render().authCode, "");
        await h.render().handleSubmit(event());
        assert.equal(h.requests.length, failedRequestCount + 1);
      }
      assert.deepEqual(h.logs, []);
    });
  }
}

test("signup maps authCode, admits one submit and completes without auth/session changes", async () => {
  const h = harness({ login: async () => false });
  const form = fill(h);
  const pending = form.handleSubmit(event());
  await form.handleSubmit(event());
  await h.render().handleSubmit(event());
  assert.equal(h.requests.length, 1);
  assert.equal(h.render().pendingAction, "signup");
  assert.equal(h.requests[0].url, "https://registration.invalid/signup");
  assert.equal(h.requests[0].method, "POST");
  assert.equal(h.requests[0].headers.has("Authorization"), false);
  assert.deepEqual(JSON.parse(h.requests[0].body), { email: "fixture@gsm.hs.kr", id: "fixture1", password: "Fixture123!", code: "123456" });
  reply(h.requests[0]);
  await pending;
  assert.equal(h.render().isSignupComplete, true);
  assert.match(h.render().requestMessage, /로그인 화면/);
  await form.handleSubmit(event());
  assert.equal(h.requests.length, 1, "Retained handler cannot resubmit a successful signup");
  assert.deepEqual(h.authChanges, []);
  assert.deepEqual(h.logs, []);
});

for (const action of ["send", "signup"]) {
  test(`${action}: unmount ignores delayed success and failure`, async () => {
    for (const failure of [false, true]) {
      const h = harness();
      const form = fill(h);
      const pending = action === "send" ? form.handleEmailAuth() : form.handleSubmit(event());
      h.unmount();
      const before = h.setters();
      if (failure) h.requests[0].reject(new Error("fixture"));
      else reply(h.requests[0]);
      await pending;
      assert.equal(h.setters(), before);
    }
  });
}

for (const action of ["send", "signup"]) {
test(`${action}: effect replay retains POST lock until settlement and suppresses obsolete results`, async () => {
  const h = harness();
  const form = fill(h);
  const call = () => action === "send" ? h.render().handleEmailAuth() : h.render().handleSubmit(event());
  const old = action === "send" ? form.handleEmailAuth() : form.handleSubmit(event());
  h.replay();
  assert.equal(h.render().pendingAction, action);
  await call();
  assert.equal(h.requests.length, 1);
  reply(h.requests[0]);
  await old;
  assert.equal(h.render().pendingAction, null);
  assert.equal(h.render().requestMessage, "");
  assert.match(h.render().requestError, /이전 요청 결과/);
  if (action === "send") {
    assert.equal(h.render().authCode, "");
    await form.handleSubmit(event());
    assert.equal(h.requests.length, 1);
  }
  const fresh = call();
  reply(h.requests[1]);
  await fresh;
  assert(h.render().requestMessage);
});
}

test("invalid signup is blocked and changing API email clears its old code and feedback", async () => {
  const h = harness();
  await h.render().handleSubmit(event());
  const form = fill(h);
  const pending = form.handleEmailAuth();
  reply(h.requests[0]);
  await pending;
  h.render().handleAuthCodeChange("123456");
  assert.equal(h.render().authCode, "123456");
  h.render().setEmail("another@gsm.hs.kr");
  assert.equal(h.render().authCode, "");
  assert.equal(h.render().requestMessage, "");
  await h.render().handleSubmit(event());
  assert.equal(h.requests.length, 1);
});

test("unavailable API form explains availability and disables request controls", () => {
  const h = harness({ enabled: false, component: true });
  const tree = h.render();
  assert(text(tree).includes("회원가입 서비스 준비 중"));
  const controls = nodes(tree).filter((node) => node.type === "button" && ["인증", "회원가입"].includes(text(node)));
  assert.equal(controls.length, 2);
  for (const node of controls) {
    assert.equal(node.props.disabled, true);
  }
});

test("Mock form retains validation/confirmation and never calls HTTP even when API enabled", async () => {
  const h = harness({ mock: true });
  const form = fill(h);
  await form.handleEmailAuth();
  await form.handleSubmit(event());
  assert.equal(h.render().isFormValid, true);
  form.handleAuthConfirm();
  assert.equal(h.render().authError, true);
  assert.equal(h.render().isFormValid, false);
  h.render().handleAuthCodeChange("6543217");
  assert.equal(h.render().authCode, "6543217");
  assert.equal(h.render().isFormValid, false);
  h.render().handleAuthCodeChange("654321");
  assert.equal(h.render().isFormValid, true);
  assert.equal(h.render().isSignupComplete, false);
  assert.equal(h.requests.length, 0);
});

test("Mock JSX keeps validation available and disables email verification and account creation", async () => {
  for (const enabled of [false, true]) {
    const h = harness({ mock: true, enabled, component: true });
    for (const email of ["piston.demo.fixture+preview@gmail.com", "piston.demo.fixture@gmail.com", "fixture@gsm.hs.kr"]) {
      const fields = nodes(h.render());
      fields.find((node) => node.props?.id === "register-email").props.onChange({ target: { value: email } });
      fields.find((node) => node.props?.placeholder === "아이디를 입력해 주세요.").props.onChange({ target: { value: "fixture1" } });
      fields.find((node) => node.props?.placeholder === "비밀번호를 입력해 주세요.").props.onChange({ target: { value: "Fixture123!" } });

      const tree = h.render();
      const rendered = nodes(tree);
      const emailInput = rendered.find((node) => node.props?.id === "register-email");
      const fieldset = rendered.find((node) => node.type === "fieldset");
      const code = rendered.find((node) => node.props?.placeholder === "인증번호 6자리를 입력해 주세요.");
      const send = rendered.find((node) => node.type === "button" && text(node) === "인증");
      const signup = rendered.find((node) => node.type === "button" && text(node) === "회원가입");
      assert.equal(emailInput.props.value, email);
      assert.equal(fieldset.props.disabled, false);
      assert(!text(tree).includes("올바른 이메일 형식이 아닙니다."));
      assert.match(text(tree), /비밀번호는 8~20자/);
      assert.equal(send.props.disabled, true);
      assert.equal(signup.props.disabled, true);
      assert.equal(code.props.disabled, true);
      assert(!rendered.some((node) => node.type === "button" && text(node) === "완료"));
      assert(!text(tree).includes("0:00"));
      const notice = rendered.find((node) => node.props?.id === "register-mock-limitations");
      assert.match(text(notice), /이메일 인증 및 계정 생성이 지원되지 않습니다/);
      assert.match(text(notice), /이메일과 비밀번호 입력 형식은 확인할 수 있습니다/);
      assert(fieldset.props["aria-describedby"].split(" ").includes(notice.props.id));
      assert(emailInput.props["aria-describedby"].split(" ").includes(notice.props.id));
      // Seed a code programmatically to isolate the Mock submit guard from the length check.
      code.props.onChange({ target: { value: "123456" } });
      const seededForm = h.render();
      assert.equal(nodes(seededForm).find((node) => node.type === "button" && text(node) === "회원가입").props.disabled, true);
      await send.props.onClick();
      await seededForm.props.onSubmit(event());
      assert.equal(h.requests.length, 0);
    }
  }
});

test("actual form JSX wires API handlers, status, disabled fields and server-side code verification", async () => {
  const h = harness({ component: true, login: async () => false });
  let tree = h.render();
  const input = (placeholder) => nodes(tree).find((node) => node.props?.placeholder === placeholder);
  const emailInput = input("이메일을 입력해 주세요.");
  assert.equal(emailInput.props["aria-describedby"], "register-email-description");
  const emailDescription = nodes(tree).find((node) => node.props?.id === "register-email-description");
  assert.equal(text(emailDescription), "@gsm.hs.kr 또는 @gmail.com 이메일을 사용할 수 있습니다.");
  emailInput.props.onChange({ target: { value: "fixture@gsm.hs.kr" } });
  input("아이디를 입력해 주세요.").props.onChange({ target: { value: "fixture1" } });
  const passwordInput = input("비밀번호를 입력해 주세요.");
  assert.equal(passwordInput.props["aria-describedby"], "register-password-policy");
  assert.equal(passwordInput.props.maxLength, undefined, "Native maxLength counts UTF-16 units");
  const codeInput = input("인증번호 6자리를 입력해 주세요.");
  assert.equal(codeInput.props.autoComplete, "one-time-code");
  codeInput.props.onChange({ target: { value: "1234567" } });
  tree = h.render();
  assert.equal(input("인증번호 6자리를 입력해 주세요.").props["aria-invalid"], true);
  assert.equal(input("인증번호 6자리를 입력해 주세요.").props.value, "1234567");
  passwordInput.props.onChange({ target: { value: "Abc123!" } });
  tree = h.render();
  assert(text(tree).includes("비밀번호는 8~20자이며 특수문자를 1개 이상 포함해야 합니다."));
  input("비밀번호를 입력해 주세요.").props.onChange({ target: { value: "Fixture123!" } });
  input("인증번호 6자리를 입력해 주세요.").props.onChange({ target: { value: "123456" } });
  tree = h.render();
  assert(!nodes(tree).some((node) => node.type === "button" && text(node) === "완료"));
  assert(!text(tree).includes("서버에서 확인"));
  assert(text(tree).includes("스팸함"));
  const send = nodes(tree).find((node) => node.type === "button" && text(node) === "인증");
  const sending = send.props.onClick();
  tree = h.render();
  assert(nodes(tree).find((node) => node.type === "fieldset").props.disabled);
  assert(text(tree).includes("요청 중"));
  reply(h.requests[0], 500);
  await sending;
  tree = h.render();
  assert(nodes(tree).some((node) => node.props?.role === "alert"));
  const retry = nodes(tree).find((node) => node.type === "button" && text(node) === "인증").props.onClick();
  reply(h.requests[1]);
  await retry;
  tree = h.render();
  assert(nodes(tree).some((node) => node.props?.role === "status" && text(node).includes("접수")));
  assert.equal(input("인증번호 6자리를 입력해 주세요.").props.value, "");
  assert.equal(h.requests.length, 2);
  input("인증번호 6자리를 입력해 주세요.").props.onChange({ target: { value: "654321" } });
  tree = h.render();
  const pending = tree.props.onSubmit(event());
  tree = h.render();
  assert(text(tree).includes("가입 요청 중"));
  reply(h.requests[2]);
  await pending;
  tree = h.render();
  assert(nodes(tree).some((node) => node.type === "a" && node.props.href === "/login"));
  assert(text(tree).includes("회원가입이 완료"));
});

test("ID and password guidance is always visible and each rule updates while typing", () => {
  for (const mock of [true, false]) {
    const h = harness({ mock, component: true });
    const field = (id) => nodes(h.render()).find((node) => node.props?.id === id);
    const rules = (id) => {
      const list = nodes(field(id)).find((node) => node.props?.rules);
      const rendered = list.type(list.props);
      assert.equal(rendered.props["aria-live"], "polite");
      return nodes(rendered).filter((node) => node.type === "li").map((item) => {
        const met = text(item).endsWith(" 충족");
        assert(met || text(item).endsWith(" 미충족"), "Status must be readable without color");
        const icon = nodes(item).find((node) => ["Check", "Circle"].includes(node.type));
        assert.equal(icon.type, met ? "Check" : "Circle");
        assert.equal(icon.props["aria-hidden"], "true");
        return [text(item).replace(/ (?:미)?충족$/, ""), met];
      });
    };
    const label = nodes(h.render()).find((node) => node.type === "label" && node.props.htmlFor === "register-id");
    assert.equal(text(label), "아이디");
    assert.equal(field("register-id").props["aria-describedby"], "register-id-policy");
    assert.match(text(field("register-id-policy")), /영문·숫자 4~12자/);
    assert.match(text(field("register-password-policy")), /비밀번호는 8~20자/);

    for (const [value, charactersMet, lengthMet] of [
      ["", false, false], ["abc", true, false], ["abc_", false, true], ["가나다라", false, true],
      ["Abc4", true, true], ["a".repeat(12), true, true], ["a".repeat(13), true, false],
    ]) {
      field("register-id").props.onChange({ target: { value } });
      assert.deepEqual(rules("register-id-policy"), [["영문·숫자만", charactersMet], ["4~12자", lengthMet]]);
      assert.equal(field("register-id").props["aria-invalid"], value.length > 0 && !(charactersMet && lengthMet));
      assert.match(text(field("register-id-policy")), /영문·숫자 4~12자/);
    }
    for (const [value, lengthMet, specialMet] of [
      ["", false, false], ["abc!", false, true], ["abcdefgh", true, false], ["abcdefg！", true, false],
      ["abcdefg!", true, true], ["a".repeat(20) + "!", false, true],
    ]) {
      field("register-password").props.onChange({ target: { value } });
      assert.deepEqual(rules("register-password-policy"), [["8~20자", lengthMet], ["특수문자 1개 이상", specialMet]]);
    }
    assert.equal(h.requests.length, 0);
  }
});

test("password input keeps at most 32 characters and marks 21 to 32 as invalid", () => {
  for (const mock of [true, false]) {
    const h = harness({ mock, component: true });
    const field = () => nodes(h.render()).find((node) => node.props?.id === "register-password");
    for (const [length, kept, invalid] of [[20, 20, false], [21, 21, true], [32, 32, true], [33, 32, true], [20000, 32, true]]) {
      field().props.onChange({ target: { value: "!" + "a".repeat(length - 1) } });
      assert.equal(field().props.value.length, kept);
      assert.equal(field().props["aria-invalid"], invalid);
      assert(text(h.render()).includes(kept + " / 20"));
    }
    assert.equal(h.requests.length, 0);
  }
});

// 응답 처리와 상태 변경이 끝날 만큼만 기다린다.
async function settle() {
  for (let turn = 0; turn < 5; turn += 1) await new Promise((done) => setImmediate(done));
}

async function signUp(h) {
  const pending = fill(h).handleSubmit(event());
  reply(h.requests[0]);
  await pending;
}

test("signup logs in once with the new account and opens Feed", async () => {
  let finishLogin;
  const h = harness({ login: () => new Promise((done) => { finishLogin = done; }) });
  const pending = fill(h).handleSubmit(event());
  assert.equal(h.logins.length, 0, "Login must wait for the signup response");
  reply(h.requests[0]);
  await settle();
  assert.equal(h.logins.length, 1);
  assert.equal(h.render().isSignupComplete, true);
  assert.equal(h.render().pendingAction, "signup");
  assert.match(h.render().requestMessage, /로그인하는 중/);
  await h.render().handleSubmit(event());
  assert.deepEqual(h.navigations, []);
  finishLogin(true);
  await pending;
  assert.deepEqual(h.logins.map(({ credentials }) => credentials), [{ id: "fixture1", password: "Fixture123!" }]);
  assert.deepEqual(h.navigations, ["/feed"]);
  assert.equal(h.render().isLoginRequired, false);
  assert.equal(h.requests.length, 1);
  assert.deepEqual(h.logs, []);
});

test("a rejected signup never logs in", async () => {
  const h = harness();
  const pending = fill(h).handleSubmit(event());
  reply(h.requests[0], 409);
  await pending;
  assert.equal(h.logins.length, 0);
  assert.deepEqual(h.navigations, []);
});

for (const [name, login] of [
  ["error", async () => { throw new Error("INTERNAL-SENSITIVE-FIXTURE"); }],
  ["superseded login", async () => false],
]) {
  test("signup stays complete and offers the login page when login fails: " + name, async () => {
    const h = harness({ login });
    await signUp(h);
    const form = h.render();
    assert.equal(form.isSignupComplete, true);
    assert.equal(form.isLoginRequired, true);
    assert.equal(form.requestError, "");
    assert.equal(form.pendingAction, null);
    assert.match(form.requestMessage, /회원가입이 완료.*로그인 화면/);
    assert.equal(h.logins.length, 1);
    assert.deepEqual(h.navigations, []);
    await form.handleSubmit(event());
    assert.equal(h.requests.length, 1, "A finished signup must not be sent again");
  });
}

test("leaving during the automatic login aborts it without navigating", async () => {
  const h = harness({ login: (signal) => new Promise((_done, fail) => signal.addEventListener("abort", () => fail(signal.reason))) });
  const pending = fill(h).handleSubmit(event());
  reply(h.requests[0]);
  await settle();
  assert.equal(h.logins.length, 1);
  h.unmount();
  await pending;
  assert.equal(h.logins[0].signal.aborted, true);
  assert.deepEqual(h.navigations, []);
});
