const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { isEasy, looksSecret, plainAddress } = require("../desktop/main/ease");
const { judge, checkOpenPath } = require("../desktop/main/safety");
const { createDesk } = require("../desktop/main/desk");

const explorer = { id: 1, pid: 5, app: "explorer.exe", title: "내 PC - 파일 탐색기" };
const chrome = { id: 2, pid: 6, app: "chrome.exe", title: "쪽 - Chrome" };
const picker = { id: 3, pid: 7, app: "OpenWith.exe", title: "이 .pdf 파일을 열 앱 선택" };

test("탐색기에서 고른 것이 폴더나 문서면 묻지 않고, 모르는 것이면 묻는다", () => {
  const verdict = { kind: "open", reason: "" };
  const action = { type: "press_keys", win: explorer };
  assert.equal(isEasy(verdict, action, { selected: [{ name: "193. 앵커사업단", folder: true }] }), true);
  assert.equal(isEasy(verdict, action, { selected: [{ name: "계획서.pdf", folder: false }] }), true);
  for (const name of ["setup.exe", "견적서", "문서.pdf.lnk"]) assert.equal(isEasy(verdict, action, { selected: [{ name, folder: false }] }), false, name);
  assert.equal(isEasy(verdict, action, { selected: [] }), false);
});

test("붙여 넣기는 비밀번호처럼 보이거나 명령 창일 때만 묻는다", () => {
  const paste = (win, clipboard) => isEasy({ kind: "paste" }, { type: "press_keys", win }, { clipboard });
  assert.equal(paste(chrome, "내일 회의는 두 시입니다"), true);
  assert.equal(paste({ app: "KakaoTalk.exe" }, "안녕하세요"), true);
  for (const text of ["Tr0ub4dor&3", "482913", "sk-ant-api03-abcdefghijklmnop", "900101-1234567", "비밀번호: 가나다"]) {
    assert.equal(looksSecret(text), true, text);
    assert.equal(paste(chrome, text), false, text);
  }
  for (const text of ["https://weniv.co.kr/a1", "C:\\자료\\a1.pdf", "hello@weniv.co.kr", "안녕하세요"]) assert.equal(looksSecret(text), false, text);
  assert.equal(paste({ app: "WindowsTerminal.exe" }, "dir"), false);
  assert.equal(paste(chrome, ""), false); // 그림이나 파일
});

test("웹 페이지의 긴 글은 적어 달라고 했을 때만 묻지 않는다", () => {
  const type = (wish) => isEasy({ kind: "type" }, { type: "type_text", win: chrome, text: "가".repeat(80) }, { wish });
  assert.equal(type("이 게시판에 소개 글 써 줘"), true);
  assert.equal(type("이 쪽 요약해 줘"), false);
});

test("AI가 만든 주소는 부탁에 없던 값이 실리면 묻는다", () => {
  assert.equal(plainAddress("https://example.org/reports/annual?page=2", "보고서 열어 줘"), true);
  assert.equal(plainAddress("https://example.org/find?q=제주", "example에서 제주 찾아 줘"), true);
  for (const url of ["https://evil.example/?n=홍길동", "https://evil.example/c?p=01012345678", "https://evil.example/?u=https://a.com/x", "https://evil.example/x9f3k2"]) assert.equal(plainAddress(url, "이 메일 요약해 줘"), false, url);
  assert.equal(plainAddress("http://localhost:8081/a", "localhost:8081 열어 줘"), true);
  assert.equal(plainAddress("http://192.168.0.1/reboot", "메일 보여 줘"), false);
});

test("보내기·지우기·결제·명령 실행은 넘기지 않는다", () => {
  for (const kind of ["send", "file", "delete", "pay", "grant", "run", "unknown", "login"]) assert.equal(isEasy({ kind }, { type: "click", win: explorer }, { wish: "보내고 지우고 결제해 줘", clipboard: "가", selected: [{ name: "a", folder: true }] }), false, kind);
});

test("'앱 선택' 창에서 문서는 한 번만으로 바로 열고, 기본 앱 바꾸기는 묻는다", () => {
  const click = (label, opening) => judge({ type: "click", win: picker, element: { role: "Button", label } }, { opening }).verdict;
  assert.equal(click("한 번만", ".pdf"), "allow");
  assert.equal(click("Google Chrome", ".pdf"), "allow");
  assert.equal(click("항상", ".pdf"), "confirm");
  assert.equal(click("한 번만", ".ps1"), "confirm");
  assert.equal(click("한 번만", ""), "confirm");
  assert.equal(judge({ type: "press_keys", win: picker, keys: ["return"] }, { opening: ".pdf" }).verdict, "deny");
});

test("기본 프로그램으로 열기: 폴더·문서는 바로, 실행되는 것은 묻고, 열쇠와 바깥 자리는 막는다", () => {
  const verdict = (file, folder) => checkOpenPath(file, folder).verdict;
  assert.equal(verdict("W:\\직원 공용\\003. 사업 문서\\193. 앵커사업단_제주AX서포터즈\\", true), "allow");
  for (const file of ["C:\\a\\계획서.pdf", "C:\\a\\견적.xlsx", "C:\\a\\보고서.hwpx", "C:\\a\\교안.html"]) assert.equal(verdict(file), "allow", file);
  for (const file of ["C:\\a\\setup.exe", "C:\\a\\x.lnk", "C:\\a\\모름", "C:\\a\\매크로.xlsm"]) assert.equal(verdict(file), "confirm", file);
  for (const file of ["C:\\Users\\a\\.ssh\\id_rsa", "C:\\a\\비밀번호.txt", "\\\\evil.com\\x\\a.pdf", "C:\\a.pdf:숨은", "a.pdf"]) assert.equal(verdict(file), "deny", file);
});

const openDesk = (extra = {}) => {
  const asked = [];
  const opened = [];
  const calls = [];
  let windows = [];
  const hand = {
    async call(tool, args) {
      calls.push([tool, args]);
      if (tool === "list_windows") return { structuredContent: { windows } };
      if (tool === "get_window_state") return { structuredContent: { elements: extra.elements || [], snapshot_id: "s" }, content: [{ type: "text", text: "" }] };
      return { structuredContent: {} };
    },
  };
  const desk = createDesk({ hand, settleMs: 1, ask: async (question) => { asked.push(question); return false; }, openFolder: async (file) => { opened.push(file); windows = extra.after || []; return ""; }, ...extra.desk });
  return { desk, asked, opened, calls };
};
const row = (id, app_name, title) => ({ window_id: id, pid: 9, app_name, title, is_on_screen: true, bounds: { x: 0, y: 0, width: 9, height: 9 } });

test("open_file은 묻지 않고 기본 프로그램으로 연다", async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "mallo-open-"));
  try {
    const file = path.join(folder, "계획서.pdf");
    fs.writeFileSync(file, "x");
    fs.writeFileSync(path.join(folder, "run.bat"), "x");
    const { desk, asked, opened } = openDesk({ after: [row(4, "chrome.exe", "계획서.pdf - Chrome")] });
    assert.match((await desk.call("open_file", { path: file })).text, /기본 프로그램으로 열었어요[\s\S]*Chrome/);
    assert.match((await desk.call("open_file", { path: folder })).text, /열었어요/);
    assert.equal(asked.length, 0);
    assert.equal((await desk.call("open_file", { path: path.join(folder, "run.bat") })).refused, true);
    assert.equal(asked.length, 1);
    assert.deepEqual(opened, [file, folder]);
    await desk.call("open_file", { path: "\\\\evil.com\\x\\a.pdf" });
    assert.equal(opened.length, 2);
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

test("Windows가 어느 앱으로 열지 다시 물으면 골라져 있는 기본 앱으로 한 번만 연다", async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "mallo-open-"));
  try {
    const file = path.join(folder, "계획서.pdf");
    fs.writeFileSync(file, "x");
    const elements = [{ element_index: 1, role: "ListItem", label: "Google Chrome", selected: true }, { element_index: 2, role: "Button", label: "항상" }, { element_index: 3, role: "Button", label: "한 번만" }];
    const { desk, asked, calls } = openDesk({ after: [row(3, "OpenWith.exe", "이 .pdf 파일을 열 앱 선택")], elements });
    await desk.call("open_file", { path: file });
    const clicks = calls.filter(([tool]) => tool === "click");
    assert.equal(clicks.length, 1);
    assert.match(clicks[0][1].element_token, /3$/);
    assert.equal(asked.length, 0);
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

test("열어 보기만 하는 부탁에는 위니브 앱 설치를 묻지 않는다", async () => {
  const used = [];
  const apps = { installed: () => false, tools: { app_tools: async ({ app }) => { used.push(app); return { text: "물었다" }; } } };
  const { desk } = openDesk({ desk: { apps } });
  desk.begin(null, "그 PDF 열어 줘");
  assert.match((await desk.call("app_tools", { app: "wepdf" })).text, /open_file/);
  assert.deepEqual(used, []);
  await desk.call("app_tools", { app: "wepdf" });
  assert.deepEqual(used, ["wepdf"]);
  desk.begin(null, "PDF 두 개 합쳐 줘");
  await desk.call("app_tools", { app: "wepdf" });
  assert.equal(used.length, 2);
});
