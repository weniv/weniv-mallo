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

const setup = ({ answer = true, during = () => {}, room = {}, waitUntilFree, buttons = [], popup = null, pickError = "", openPicker = false, copyError = "", copyThrows = false } = {}) => {
  const win = { id: 1, app: "KakaoTalk.exe", title: "김하나", value: "", ...room };
  const calls = [];
  const asked = [];
  let clipboard = "복사해 둔 글";
  /** 카카오톡처럼: 파일을 고르면 작은 확인 창이 뜨고, 그 창의 전송을 눌러야 대화방에 파일이 보인다 */
  let chosen = "";
  let sent = "";
  const spot = { x: 0, y: 0, w: 10, h: 10 };
  const list = () => [{ window_id: 1, pid: 10, app_name: win.app, title: win.title, is_on_screen: true, bounds: { x: 0, y: 0, width: 500, height: 700 } }, ...(chosen && popup && !sent ? [{ window_id: 2, pid: 10, app_name: win.app, title: "파일 전송", is_on_screen: true, bounds: { x: 0, y: 0, width: 300, height: 200 } }] : [])];
  const room1 = () => [{ element_index: 0, role: "Edit", label: "메시지 입력", value: win.value, frame: spot }, ...buttons.map((label, i) => ({ element_index: i + 1, role: "Button", label, frame: { ...spot, x: 50 * (i + 1) } })), ...(sent ? [{ element_index: 90, role: "Text", label: sent, frame: spot }] : [])];
  const hand = {
    async call(tool, args) {
      if (tool === "list_windows") return { structuredContent: { windows: list() } };
      if (tool === "get_window_state") {
        const elements = args.window_id === 1 ? room1() : popup(path.basename(chosen)).map(([role, label], i) => ({ element_index: i, role, label, frame: spot }));
        return { structuredContent: { snapshot_id: `s${args.window_id}`, elements, tree_markdown: elements.map((e) => `- [${e.element_index}] ${e.role} "${e.label}"`).join("\n") } };
      }
      if (tool === "picker_open") return { open: openPicker };
      calls.push([tool, args]);
      if (tool === "copy_file") {
        clipboard = "";
        if (copyError) return { isError: true, content: [{ type: "text", text: copyError }] };
        if (copyThrows) throw Object.assign(new Error("멈췄어요."), { code: "STOPPED" });
      }
      if (tool === "hotkey") sent = path.basename(calls.at(-2)[1].path);
      if (tool === "pick_file") {
        if (pickError) return { isError: true, content: [{ type: "text", text: pickError }] };
        chosen = args.path;
        if (!popup) sent = path.basename(chosen);
      }
      if (tool === "click" && args.window_id === 2) sent = path.basename(chosen);
      return { content: [], structuredContent: {} };
    },
  };
  const desk = createDesk({ hand, settleMs: 1, ...(waitUntilFree ? { waitUntilFree: () => waitUntilFree(calls) } : {}), readClipboard: async () => clipboard, keepClipboard: async () => { const kept = clipboard; return async () => { clipboard = kept; }; }, ask: async (question) => { asked.push(question); during(win); return answer; } });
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
  assert.match(result.text, /화면에서 확인했어요/);
});

test("파일을 복사하다 실패해도 사용자가 복사해 둔 것을 돌려놓는다", onWindows, async () => {
  // 손이 클립보드를 비운 채 실패하는 경우 (다른 프로그램이 클립보드를 잡고 있을 때)
  const { send, calls, clipboard } = setup({ copyError: "클립보드를 쓰지 못했어요." });
  assert.match((await send(report)).text, /붙이지 못했어요/);
  assert.deepEqual(calls.map(([tool]) => tool), ["copy_file"]);
  assert.equal(clipboard(), "복사해 둔 글");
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
  for (let i = 0; i < 5; i += 1) { const file = path.join(folder, `보고${i}.hwpx`); fs.writeFileSync(file, "글"); await send(file); }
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
  assert.match((await busy.send(report)).text, /마우스나 키보드를 쓰고 있어서/);
  assert.deepEqual(busy.calls, []);
  assert.equal(busy.clipboard(), "복사해 둔 글");
});

const kakao = (name) => [["Window", "파일 전송"], ["ListItem", `${name}, 39KB`], ["Button", "1개 전송"]];
const files = (calls) => calls.map(([tool, args]) => (tool === "click" ? `click ${args.window_id}` : tool));

test("파일 단추가 있으면 파일 고르기 창으로 넣고, 다시 묻는 창은 한 번 더 묻지 않고 누른다", onWindows, async () => {
  const { send, calls, asked, clipboard } = setup({ buttons: ["이모티콘", "파일 전송", "전송"], popup: kakao });
  const result = await send(report);
  assert.equal(asked.length, 1);
  assert.deepEqual(files(calls), ["click 1", "pick_file", "click 2"]);
  assert.deepEqual([calls[1][1].pid, calls[1][1].window_id, calls[1][1].path], [10, 1, report]);
  assert.equal(clipboard(), "복사해 둔 글");
  assert.match(result.text, /화면에서 확인했어요/);
});

test("다시 묻는 창에 다른 파일이 있거나 여러 개면 누르지 않고, 보냈다고 하지 않는다", onWindows, async () => {
  for (const popup of [() => [["ListItem", "통장.pdf, 1KB"], ["Button", "1개 전송"]], (name) => [["ListItem", name], ["ListItem", "통장.pdf"], ["Button", "2개 전송"]]]) {
    const { send, calls } = setup({ buttons: ["파일 전송"], popup });
    assert.match((await send(report)).text, /확인하지 못했어요/);
    assert.deepEqual(files(calls), ["click 1", "pick_file"]);
  }
});

test("거절하거나 파일 고르기 창이 이미 떠 있으면 단추를 누르지 않는다", onWindows, async () => {
  const no = setup({ buttons: ["파일 전송"], popup: kakao, answer: false });
  assert.equal((await no.send(report)).refused, true);
  assert.deepEqual(no.calls, []);
  const busy = setup({ buttons: ["파일 전송"], popup: kakao, openPicker: true });
  assert.match((await busy.send(report)).text, /이미 떠 있어요/);
  assert.deepEqual(busy.calls, []);
});

test("파일 단추가 여럿이면 고르게 하고, 파일 단추가 아닌 번호는 누르지 않는다", onWindows, async () => {
  const { desk, calls, asked } = setup({ buttons: ["파일 첨부", "결제", "파일 첨부"] });
  await desk.call("look", { window: 1 });
  assert.match((await desk.call("attach_file", { window: 1, path: report })).text, /\[1\] 파일 첨부, \[3\] 파일 첨부/);
  assert.match((await desk.call("attach_file", { window: 1, path: report, button: 2 })).text, /단추가 아니에요/);
  assert.equal(asked.length, 0);
  assert.match((await desk.call("attach_file", { window: 1, path: report, button: 3 })).text, /화면에서 확인했어요/);
  assert.equal(calls[0][1].element_token, "s1:3");
});

test("파일 고르기 창이 안 뜨면 앞에서 한 번 더 하고, 받지 않으면 되풀이하지 않는다", onWindows, async () => {
  const none = setup({ buttons: ["파일 첨부"], pickError: "파일 고르기 창이 뜨지 않았어요." });
  assert.match((await none.send(report)).text, /붙이지 못했어요/);
  assert.equal(none.calls.filter(([tool]) => tool === "click").length, 2);
  const refused = setup({ buttons: ["파일 첨부"], pickError: "파일 고르기 창이 그 파일을 받지 않았어요." });
  await refused.send(report);
  assert.equal(refused.calls.filter(([tool]) => tool === "click").length, 1);
});

test("클립보드에 있던 글·서식·그림을 돌려놓고, 되돌릴 수 없는 것이면 비운다", async () => {
  const { keepClipboard } = require("../desktop/main/clipboard");
  class Item { constructor(data) { this.data = data; this.types = Object.keys(data); } async getType(type) { return this.data[type]; } }
  const fake = (data) => ({ held: [new Item(data)], async read() { return this.held; }, async write(items) { this.held = items; }, clear() { this.held = []; } });
  const rich = fake({ "text/plain": "글", "text/html": "<b>글</b>", "image/png": "그림", "text/uri-list": "x" });
  const back = await keepClipboard(rich, Item);
  rich.held = [];
  await back();
  assert.deepEqual(rich.held.map((item) => item.data), [{ "text/plain": "글", "text/html": "<b>글</b>", "image/png": "그림" }]);
  const files = fake({ "text/uri-list": "x" });
  await (await keepClipboard(files, Item))();
  assert.deepEqual(files.held, []);
});

test("같은 파일을 두 번 붙이거나, 카카오톡에 붙인 뒤 빈 전송을 누르지 않는다", onWindows, async () => {
  const { desk, send, asked, calls } = setup({ buttons: ["전송"] });
  assert.match((await send(report)).text, /이미 보내졌어요/);
  assert.match((await desk.call("click", { window: 1, element: 1, label: "전송" })).text, /붙일 때 이미 보내졌고/);
  assert.match((await desk.call("click", { window: 1, element: 1, label: "전송" })).text, /붙일 때 이미 보내졌고/);
  const count = calls.length;
  assert.match((await send(report)).text, /이미 붙였어요/);
  assert.deepEqual([asked.length, calls.length], [1, count]);
  await send(report);
  assert.match(asked[1].reason, /이미 한 번 붙인 파일/);
  desk.begin(null, "보고서 한 번 더 보내 줘");
  await send(report);
  assert.equal(asked.length, 3, "다음 부탁에서는 다시 보낼 수 있다");
});

test("파일을 복사하는 중에 손이 멈춰도(멈추기·시간 초과) 사용자가 복사해 둔 것을 돌려놓는다", onWindows, async () => {
  const { send, clipboard } = setup({ copyThrows: true });
  await assert.rejects(() => send(report), { code: "STOPPED" });
  assert.equal(clipboard(), "복사해 둔 글");
});
