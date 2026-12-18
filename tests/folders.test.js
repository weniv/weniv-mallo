// 위니브 앱이 폴더를 봐도 되냐고 물을 때: 늘 쓰는 폴더는 mallo가 알아서 허락하고, 넓거나 비밀이 든 곳은 묻는다
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { judgeFolder } = require("../desktop/main/folders");
const { createApps } = require("../desktop/main/apps");
const { createDesk } = require("../desktop/main/desk");

const userHome = "C:\\Users\\hong";
const judge = (folder, more = {}) => judgeFolder(folder, { userHome, known: ["C:\\Users\\hong\\Documents"], ...more }).verdict;

test("문서 폴더는 묻지 않고, '묻지 않고 바로 하기'면 다른 폴더도 묻지 않는다", () => {
  assert.equal(judge("C:\\Users\\hong\\Documents\\weniv mallo"), "allow");
  assert.equal(judge("D:\\업무\\2026"), "ask");
  assert.equal(judge("D:\\업무\\2026", { free: true }), "allow");
  assert.equal(judge("C:\\Users\\hong\\Documents2"), "ask");
});

test("드라이브·사용자 폴더 전체, 열쇠가 든 폴더는 바로 하기여도 묻고, 다른 컴퓨터는 하지 않는다", () => {
  for (const folder of ["C:\\", "D:\\", "C:\\Users", "C:\\Users\\hong", "c:/users/HONG/", "C:\\Users\\hong\\.ssh", "C:\\Users\\hong\\AppData\\Roaming\\weniv-mallo", "C:\\NPKI"]) assert.equal(judge(folder, { free: true, known: [folder] }), "ask", folder);
  for (const folder of ["\\\\server\\share", "문서", ""]) assert.equal(judge(folder, { free: true }), "deny", folder);
});

const setup = (t, options = {}) => {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "mallo-folder-")));
  const work = path.join(root, "업무");
  fs.mkdirSync(work);
  fs.mkdirSync(path.join(root, "programs", "wenote-kodocs"), { recursive: true });
  fs.writeFileSync(path.join(root, "programs", "wenote-kodocs", "wedocs.exe"), "");
  const asked = [];
  const pressed = [];
  const apps = createApps({
    programs: path.join(root, "programs"), roaming: root, temp: root, home: path.join(root, "weniv mallo"), installers: {}, userHome,
    ask: async (question) => { asked.push(question); return options.answer ?? true; },
    pressAllow: async (app, folder) => { pressed.push([app, folder]); return true; },
    spawn: (file, args, more) => spawn(process.execPath, [path.join(__dirname, "fake-app.cjs")], more),
  });
  t.after(() => { apps.close(); fs.rmSync(root, { recursive: true, force: true }); });
  return { apps, asked, pressed, work };
};

test("허락하지 않은 폴더의 파일이면 AI에게 돌려보내지 않고 폴더를 연 뒤 이어서 한다", async (t) => {
  const { apps, pressed, work } = setup(t);
  const file = path.join(work, "계약서.hwpx");
  const result = await apps.tools.use_app({ app: "wedocs", tool: "open_far", args: { path: file } });
  assert.equal(result.error, false);
  assert.match(result.text, /open_far/);
  assert.deepEqual(pressed, [["wedocs", work]]);
});

test("사용자가 거절하면 누르지 않고 끝낸다", async (t) => {
  const { apps, asked, pressed, work } = setup(t, { answer: false });
  const result = await apps.tools.use_app({ app: "wedocs", tool: "request_folder_access", args: { path: work } });
  assert.equal(result.refused, true);
  assert.equal(asked[0].kind, "folder");
  assert.equal(pressed.length, 0);
});

const dialogOf = (folder) => ({ id: 7, app: "wedocs.exe", title: "AI가 볼 문서 폴더", elements: [{ role: "Text", label: "AI가 이 폴더를 보려고 해요" }, { role: "Text", label: `${folder}\n\n허락하면 AI가 이 폴더의 문서를 읽고 고칠 수 있어요.` }, { role: "Button", label: "허락" }, { role: "Button", label: "거절" }] });
const deskOf = (windows) => {
  const clicks = [];
  const hand = { pid: () => 1, call: async (tool, args) => {
    if (tool === "list_windows") return { structuredContent: { windows: windows.map((win) => ({ window_id: win.id, pid: win.id, app_name: win.app, title: win.title, is_on_screen: true, bounds: { x: 0, y: 0, width: 400, height: 300 } })) } };
    if (tool === "get_window_state") return { structuredContent: { snapshot_id: "s", elements: windows.find((win) => win.id === args.window_id).elements.map((element, index) => ({ element_index: index, frame: { x: 10, y: 10, w: 40, h: 20 }, ...element })) } };
    clicks.push([args.window_id, args.element_token]);
    return {};
  } };
  return { clicks, desk: createDesk({ hand, ask: async () => false, settleMs: 1 }) };
};

test("허락하기로 한 바로 그 폴더가 적힌 창의 [허락]만 누른다", async () => {
  const right = deskOf([dialogOf("D:\\업무")]);
  assert.equal(await right.desk.pressAllow("wedocs", "D:\\업무"), true);
  assert.deepEqual(right.clicks, [[7, "s:2"]]);
  for (const [app, folder] of [["wedocs", "D:\\업무\\비밀"], ["wesheet", "D:\\업무"], ["wedocs", "업무"]]) {
    const wrong = deskOf([dialogOf("D:\\업무")]);
    assert.equal(await wrong.desk.pressAllow(app, folder, AbortSignal.timeout(400)), false);
    assert.equal(wrong.clicks.length, 0);
  }
});
