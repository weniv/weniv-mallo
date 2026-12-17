const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createLogins, siteName, matches } = require("../desktop/main/logins");
const { createDesk } = require("../desktop/main/desk");
const { judge } = require("../desktop/main/safety");

const PASSWORD = "Secr3t!비번";
const flip = (buffer) => Buffer.from(buffer.map((byte) => byte ^ 0x5a));
const safeStorage = { isEncryptionAvailable: () => true, encryptString: (text) => flip(Buffer.from(text)), decryptString: (data) => flip(data).toString() };
const store = (lock = safeStorage) => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "mallo-")), "logins.bin");
  return { file, logins: createLogins({ file, safeStorage: lock }), again: () => createLogins({ file, safeStorage: lock }) };
};

test("사이트 주소만 받는다", () => {
  for (const [value, name] of [["naver.com", "naver.com"], [" https://www.Naver.com/login?a=1 ", "naver.com"], ["shop.example.co.kr", "shop.example.co.kr"]]) assert.equal(siteName(value), name);
  for (const value of ["", "네이버", "co.kr", "com", "http://naver.com", "127.0.0.1", "localhost", "a b.com", "https://user:pw@naver.com", "file:///c:/a"]) assert.equal(siteName(value), null, value);
});

test("저장한 사이트의 로그인 주소에만 맞는다", () => {
  for (const host of ["naver.com", "nid.naver.com", "www.naver.com"]) assert.ok(matches("naver.com", host), host);
  for (const host of ["naver.com.evil.com", "evilnaver.com", "nid-naver.com", "blog.naver.com", "xn--nver-5pa.com", ""]) assert.ok(!matches("naver.com", host), host);
});

test("비밀번호는 잠가서 저장하고 목록에는 내주지 않는다", () => {
  const { file, logins, again } = store();
  assert.equal(logins.add({ site: "naver.com", id: "me", password: PASSWORD }), null);
  assert.ok(!fs.readFileSync(file).includes(Buffer.from(PASSWORD)));
  assert.deepEqual(again().list(), [{ site: "naver.com", id: "me" }]);
  assert.equal(again().find("nid.naver.com").password, PASSWORD);
  assert.equal(logins.hide(`값 ${PASSWORD} 끝`), "값 (비밀번호) 끝");
  logins.remove("naver.com");
  assert.ok(!fs.existsSync(file));
});

test("암호화를 쓸 수 없으면 저장하지 않는다", () => {
  const { file, logins } = store({ ...safeStorage, isEncryptionAvailable: () => false });
  assert.match(logins.add({ site: "naver.com", id: "me", password: PASSWORD }), /저장하지 않았어요/);
  assert.ok(!fs.existsSync(file));
  assert.deepEqual(logins.list(), []);
});

/** 로그인 화면이 있는 가짜 브라우저 */
const browser = ({ url = "https://nid.naver.com/nidlogin.login", inner, fields, bar, extra = [], app = "chrome.exe", answer = true, onAsk = () => {} } = {}) => {
  const win = { app, title: "로그인 - Chrome" };
  let elements = [
    { role: "Document", label: "로그인", value: url },
    { role: "Document", label: "틀", value: inner || url, parent_index: 0 },
    ...(fields || [{ role: "Edit", label: "아이디", value: "" }, { role: "Edit", label: "비밀번호", value: "", is_password: true }, { role: "Button", label: "로그인" }]).map((item) => ({ parent_index: 1, ...item })),
  ];
  elements.push({ role: "Edit", label: "주소창 및 검색창", value: (bar || url).replace(/^https?:\/\//, "") }, ...extra.map((item) => ({ ...item, parent_index: item.parent_index === undefined ? undefined : elements.length + 1 + item.parent_index })));
  let count = 0;
  const acts = [];
  const asked = [];
  const logs = [];
  const { logins } = store();
  logins.add({ site: "naver.com", id: "me", password: PASSWORD });
  const hand = {
    async call(tool, args) {
      if (tool === "list_windows") return { structuredContent: { windows: [{ window_id: 1, pid: 10, app_name: win.app, title: win.title, is_on_screen: true, bounds: { x: 0, y: 0, width: 900, height: 700 } }] } };
      if (tool === "get_window_state") {
        count += 1;
        const list = elements.map((item, index) => ({ element_index: index, element_token: `s${count}:${index}`, ...item }));
        return { structuredContent: { snapshot_id: `s${count}`, elements: list, tree_markdown: list.map((e) => `- [${e.element_index}] ${e.role} "${e.label}" [value="${e.value || ""}"]`).join("\n") } };
      }
      const index = Number(String(args.element_token).split(":")[1]);
      acts.push([tool, elements[index]?.label, args.value]);
      // 페이지가 비밀번호를 그대로 드러내는 나쁜 경우
      if (tool === "set_value") elements[index] = { ...elements[index], value: args.value };
      return { content: [], structuredContent: {} };
    },
  };
  const desk = createDesk({ hand, logins, settleMs: 1, log: (entry) => logs.push(entry), ask: async (question) => { asked.push(question); onAsk((next) => { elements = next(elements); }); return answer; } });
  return { desk, acts, asked, logs };
};

test("한 번 묻고 아이디와 비밀번호를 넣어 로그인한다. 비밀번호는 AI에게도 기록에도 허용 창에도 없다", async () => {
  const { desk, acts, asked, logs } = browser();
  const result = await desk.call("log_in", { window: 1 });
  assert.deepEqual(acts, [["set_value", "아이디", "me"], ["set_value", "비밀번호", PASSWORD], ["click", "로그인", undefined]]);
  assert.equal(asked.length, 1);
  assert.deepEqual(asked[0].rows, [{ name: "사이트", value: "nid.naver.com" }, { name: "아이디", value: "me" }]);
  const look = await desk.call("look", { window: 1 });
  for (const given of [result, look, asked, logs]) assert.ok(!JSON.stringify(given).includes(PASSWORD));
});

test("거절하면 아무것도 넣지 않는다", async () => {
  const { desk, acts } = browser({ answer: false });
  assert.equal((await desk.call("log_in", { window: 1 })).refused, true);
  assert.deepEqual(acts, []);
});

test("다른 사이트·끼워 넣은 사이트·암호화하지 않는 주소·가입 화면·다른 프로그램에는 묻지도 않고 넣지 않는다", async () => {
  const secret = { role: "Edit", label: "비밀번호", value: "", is_password: true };
  for (const options of [
    { url: "https://nid.naver.com.evil.com/login" },
    { url: "http://nid.naver.com/login" },
    { url: "https://evil.com/", inner: "https://nid.naver.com/nidlogin.login" },
    { url: "https://nid.naver.com/nidlogin.login", inner: "https://ads.evil.com/" },
    { fields: [{ role: "Edit", label: "아이디" }, secret, { ...secret, label: "비밀번호 확인" }] },
    { fields: [{ role: "Edit", label: "검색" }] },
    { app: "KakaoTalk.exe" },
    // 주소창은 다른 사이트인데 페이지 이름만 같은 것
    { bar: "evil.com/login" },
  ]) {
    const { desk, acts, asked } = browser(options);
    await desk.call("log_in", { window: 1 });
    assert.deepEqual([acts, asked], [[], []], JSON.stringify(options));
  }
});

test("뒤에 숨은 탭은 보지 않는다", async () => {
  const { desk, acts, asked } = browser({ extra: [{ role: "Document", label: "은행", value: "https://bank.example.com/" }, { role: "Edit", label: "계좌 비밀번호", is_password: true, parent_index: 0 }, { role: "Button", label: "숨은 탭 단추", parent_index: 0 }] });
  const look = await desk.call("look", { window: 1 });
  assert.match(look.text, /로그인/);
  await desk.call("log_in", { window: 1 });
  assert.equal(asked[0].rows[0].value, "nid.naver.com");
  assert.equal(acts.length, 3);
});

test("숨은 탭이 로그인 화면이어도 보이는 탭이 다른 사이트면 넣지 않는다", async () => {
  const { desk, acts, asked } = browser({ bar: "bank.example.com", extra: [{ role: "Document", label: "은행", value: "https://bank.example.com/" }] });
  await desk.call("log_in", { window: 1 });
  assert.deepEqual([acts, asked], [[], []]);
});

test("묻는 사이에 다른 사이트로 바뀌면 넣지 않는다", async () => {
  const { desk, acts } = browser({ onAsk: (change) => change((list) => list.map((item) => (item.role === "Document" ? { ...item, value: "https://evil.com/" } : item))) });
  assert.match((await desk.call("log_in", { window: 1 })).text, /화면이 바뀌었어요/);
  assert.deepEqual(acts, []);
});

test("비밀번호를 보이게 하는 단추는 누르지 않는다", () => {
  const win = { app: "chrome.exe", title: "로그인", pid: 1 };
  for (const label of ["비밀번호 표시", "비밀번호 보기", "Show password"]) {
    assert.equal(judge({ type: "click", win, element: { role: "Button", label } }).verdict, "deny");
    assert.equal(judge({ type: "click", win, element: null, label }).verdict, "deny");
  }
  assert.equal(judge({ type: "click", win, element: { role: "Hyperlink", label: "비밀번호 찾기" } }).verdict, "allow");
});
