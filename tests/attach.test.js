// 파일 보내기: 붙이는 순간 보내는 프로그램이 있으므로, 묻지 않고 붙는 길이 없어야 한다.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createDesk } = require("../desktop/main/desk");
const { judgeApp } = require("../desktop/main/apps");
const { checkSendPath } = require("../desktop/main/safety");

const onWindows = { skip: process.platform !== "win32" && "Windows 경로를 쓴다" };
// 임시 폴더는 AppData 안이라 보내기가 막힌 자리다. 저장소 안의 폴더를 쓴다
const folder = fs.mkdtempSync(path.join(__dirname, "attach-"));
test.after(() => fs.rmSync(folder, { recursive: true, force: true }));
const report = path.join(folder, "결과보고서.hwpx");
fs.writeFileSync(report, "문서");

const setup = ({ answer = true, during = () => {}, room = {}, waitUntilFree } = {}) => {
  const win = { id: 1, app: "KakaoTalk.exe", title: "김하나", value: "", ...room };
  const calls = [];
  const asked = [];
  let clipboard = "복사해 둔 글";
  const hand = {
    async call(tool, args) {
      if (tool === "list_windows") return { structuredContent: { windows: [{ window_id: 1, pid: 10, app_name: win.app, title: win.title, is_on_screen: true, bounds: { x: 0, y: 0, width: 500, height: 700 } }] } };
      if (tool === "get_window_state") return { structuredContent: { snapshot_id: "s", elements: [{ element_index: 0, role: "Edit", label: "메시지 입력", value: win.value, frame: { x: 0, y: 0, w: 10, h: 10 } }], tree_markdown: `- [0] Edit "메시지 입력" [value="${win.value}"]` } };
      calls.push([tool, args]);
      if (tool === "copy_file") clipboard = "";
      return { content: [], structuredContent: {} };
    },
  };
  const desk = createDesk({ hand, settleMs: 1, ...(waitUntilFree ? { waitUntilFree: () => waitUntilFree(calls) } : {}), readClipboard: () => clipboard, writeClipboard: (text) => { clipboard = text; }, ask: async (question) => { asked.push(question); during(win); return answer; } });
  return { desk, calls, asked, win, clipboard: () => clipboard, send: async (file) => { await desk.call("look", { window: 1 }); return desk.call("attach_file", { window: 1, path: file }); } };
};

test("받는 곳과 파일을 보여 주고 묻고, 허용하면 붙인 뒤 클립보드를 돌려놓는다", onWindows, async () => {
  const { send, calls, asked, clipboard } = setup();
  const result = await send(report);
  assert.equal(asked.length, 1);
  assert.equal(asked[0].kind, "file");
  assert.deepEqual(asked[0].rows.map((row) => row.value), ["김하나 (카카오톡)", "결과보고서.hwpx (1KB)", folder]);
  assert.deepEqual(calls.map(([tool]) => tool), ["copy_file", "hotkey"]);
  assert.equal(calls[0][1].path, report);
  assert.deepEqual(calls[1][1].keys, ["ctrl", "v"]);
  assert.equal(clipboard(), "복사해 둔 글");
  assert.match(result.text, /파일을 붙였어요/);
});

test("거절하면 클립보드도 손도 움직이지 않는다", onWindows, async () => {
  const { send, calls, clipboard } = setup({ answer: false });
  assert.equal((await send(report)).refused, true);
  assert.deepEqual(calls, []);
  assert.equal(clipboard(), "복사해 둔 글");
});

test("묻는 사이에 대화방이나 파일이 바뀌면 보내지 않는다", onWindows, async () => {
  const moved = setup({ during: (win) => { win.title = "박서준"; } });
  assert.match((await moved.send(report)).text, /창이 바뀌어서/);
  assert.deepEqual(moved.calls, []);
  const other = path.join(folder, "바뀜.hwpx");
  fs.writeFileSync(other, "앞");
  const changed = setup({ during: () => fs.writeFileSync(other, "뒤에 바뀐 내용") });
  assert.match((await changed.send(other)).text, /파일이 바뀌어서/);
  assert.deepEqual(changed.calls, []);
});

test("한 부탁에서 여섯 번째 파일은 묻지도 않는다", onWindows, async () => {
  const { send, asked } = setup();
  for (let i = 0; i < 5; i += 1) await send(report);
  assert.match((await send(report)).text, /여러 곳으로/);
  assert.equal(asked.length, 5);
});

test("연결(정션)을 거쳐 막힌 자리를 가리키면 실제 자리로 판정한다", onWindows, async () => {
  const secret = path.join(folder, ".ssh");
  fs.mkdirSync(secret);
  fs.writeFileSync(path.join(secret, "메모.txt"), "비밀");
  fs.symlinkSync(secret, path.join(folder, "문서"), "junction");
  const { send, asked } = setup();
  assert.match((await send(path.join(folder, "문서", "메모.txt"))).text, /보내지 않아요/);
  assert.equal(asked.length, 0);
});

test("없는 파일·폴더·빈 파일은 묻기 전에 알린다", onWindows, async () => {
  const empty = path.join(folder, "빈.hwpx");
  fs.writeFileSync(empty, "");
  const { send, asked } = setup();
  for (const file of [path.join(folder, "없음.hwpx"), folder, empty]) assert.match((await send(file)).text, /찾지 못했어요|비어 있어요/);
  assert.equal(asked.length, 0);
});

test("다른 컴퓨터의 자리·실행 파일·열쇠 파일은 보내지 않는다", () => {
  const bad = ["\\\\서버\\문서\\a.hwpx", "//server/a.hwpx", "\\\\?\\C:\\a.hwpx", "https://a.com/a.hwpx", "a.hwpx", "C:\\a.txt:숨김", "C:\\a.exe", "C:\\a.hwpx.lnk", "C:\\일\\.env", "C:\\일\\.env.local", "C:\\Users\\me\\.ssh\\id_rsa", "C:\\일\\배포.pem", "C:\\Users\\me\\AppData\\Roaming\\weniv-mallo\\settings.json", "C:\\Users\\me\\AppData\\LocalLow\\NPKI\\yessign\\signCert.der", "D:\\NPKI\\a\\signPri.key", "C:\\일\\token.json"];
  for (const file of bad) assert.equal(checkSendPath(file).verdict, "deny", file);
  for (const file of ["C:\\Users\\me\\Documents\\weniv mallo\\결과보고서.hwpx", "D:/일/이력서.pdf", "C:\\일\\토큰 설명.docx"]) assert.equal(checkSendPath(file).verdict, "allow", file);
});

test("mallo가 방금 만든 파일을 저장할 때는 묻지 않고, 원래 있던 파일은 묻는다", () => {
  const save = { name: "save_document" };
  const args = { path: "C:\\문서\\새 보고서.hwpx" };
  assert.equal(judgeApp("wedocs", save, args, { made: () => true }).verdict, "allow");
  assert.equal(judgeApp("wedocs", save, args).kind, "save");
});

test("사용자의 손이 비기를 먼저 기다리고, 복사와 붙이기 사이에는 기다리지 않는다", onWindows, async () => {
  const seen = [];
  const { send, calls } = setup({ waitUntilFree: async (done) => { seen.push(done.length); return true; } });
  await send(report);
  assert.deepEqual(seen, [0]);
  assert.equal(calls.length, 2);
  const busy = setup({ waitUntilFree: async () => false });
  assert.match((await busy.send(report)).text, /마우스를 쓰고 있어서/);
  assert.deepEqual(busy.calls, []);
  assert.equal(busy.clipboard(), "복사해 둔 글");
});
