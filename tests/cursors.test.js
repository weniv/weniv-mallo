// 일하는 커서: 자리 계산, 실제 창이 보일 때만 그 자리로 가는지, 보내기를 거절하면 누르는 커서가 나오지 않는지
const test = require("node:test");
const assert = require("node:assert/strict");
const { locate, createCursors } = require("../desktop/main/cursors");
const { createDesk } = require("../desktop/main/desk");

// 왼쪽 모니터는 150%, 오른쪽 모니터는 100%
const displays = [{ id: 1, bounds: { x: 0, y: 0, width: 1000, height: 800 } }, { id: 2, bounds: { x: 1000, y: 0, width: 1920, height: 1080 } }];
const screen = {
  screenToDipPoint: ({ x, y }) => (x < 1500 ? { x: x / 1.5, y: y / 1.5 } : { x: x - 500, y }),
  getDisplayNearestPoint: ({ x }) => displays[x < 1000 ? 0 : 1],
};

test("물리 점을 그 모니터 안의 자리로 바꾸고, 다른 모니터의 자리는 뺀다", () => {
  const place = locate([{ x: 300, y: 150, w: 150, h: 30 }, { x: 1600, y: 10, w: 20, h: 20 }], screen);
  assert.equal(place.display.id, 1);
  assert.deepEqual(place.rects, [{ x: 200, y: 100, w: 100, h: 20 }]);
  assert.equal(locate([], screen), null);
});

test("설정에서 끄면 커서 창을 만들지 않는다", async () => {
  const cursors = createCursors({ BrowserWindow: class { constructor() { throw new Error("만들면 안 된다"); } }, screen, enabled: () => false });
  await cursors.act({ type: "click", label: "누르기", rects: [] });
  cursors.finish();
  cursors.close();
});

test("누르고 쓰는 자리에서만, 커서 하나가 바로 나타난다", async () => {
  const sent = [];
  class Overlay {
    constructor() { this.webContents = { setWindowOpenHandler() {}, on() {}, send: (channel, message) => sent.push(message), getOSProcessId: () => 1 }; }
    setIgnoreMouseEvents() {} setMenu() {} async loadFile() {} setBounds() {} setAlwaysOnTop() {} showInactive() {} hide() {} destroy() {} isDestroyed() { return false; }
  }
  const cursors = createCursors({ BrowserWindow: Overlay, screen, enabled: () => true });
  const spot = { x: 300, y: 150, w: 150, h: 30 };
  for (const type of ["near", "read", "stay"]) await cursors.act({ type, label: "읽는 중", rects: [spot] });
  await cursors.act({ type: "click", label: "누르기", rects: [] });
  assert.deepEqual(sent, []);
  await cursors.act({ type: "click", label: "전송 누르기", rects: [spot] });
  assert.deepEqual(sent, [{ type: "click", text: "전송 누르기", x: 250, y: 110, fresh: true }]);
  // 보이지 않는 곳에서 일하면 앞의 자리에 남지 않는다
  await cursors.act({ type: "type", label: "글 쓰는 중", rects: [] });
  assert.deepEqual(sent[1], { type: "hide" });
  cursors.close();
});

const rig = (windows, { answer = true } = {}) => {
  const acts = [];
  const elements = [{ element_index: 0, element_token: "s:0", role: "Edit", label: "메시지 입력", value: "안녕", frame: { x: 110, y: 110, w: 200, h: 30 } }, { element_index: 1, element_token: "s:1", role: "Button", label: "전송", frame: { x: 320, y: 110, w: 40, h: 30 } }];
  const hand = {
    async call(tool) {
      if (tool === "list_windows") return { structuredContent: { windows: windows.map(({ id, z, bounds, app = "KakaoTalkUI.exe" }) => ({ window_id: id, pid: id, app_name: app, title: `창 ${id}`, is_on_screen: true, z_index: z, bounds })) } };
      if (tool === "get_window_state") return { structuredContent: { snapshot_id: "s", elements, tree_markdown: '- [0] Edit "메시지 입력" [value="안녕"]\n- [1] Button "전송"', frame_scale: 1, screenshot_width: 400, screenshot_height: 400 }, content: [] };
      return { content: [{ type: "text", text: "ok" }], structuredContent: {} };
    },
  };
  const desk = createDesk({ hand, settleMs: 1, ask: async () => answer, onAct: async (act) => void acts.push(act) });
  return { desk, acts };
};
const FRONT = { id: 1, z: 9, bounds: { x: 100, y: 100, width: 400, height: 400 } };

test("맨 앞 창의 단추를 누를 때는 그 단추 자리로 간다", async () => {
  const { desk, acts } = rig([FRONT]);
  await desk.call("look", { window: 1 });
  await desk.call("click", { window: 1, element: 1, label: "전송" });
  const click = acts.find((act) => act.type === "click");
  assert.deepEqual(click.rects.map(({ x, y, w, h }) => [x, y, w, h]), [[320, 110, 40, 30]]);
});

test("다른 창에 가린 창에서 일할 때는 자리를 보내지 않는다 (엉뚱한 창을 누르는 것처럼 보이지 않게)", async () => {
  const { desk, acts } = rig([{ ...FRONT, z: 1 }, { id: 2, z: 9, app: "chrome.exe", bounds: { x: 0, y: 0, width: 900, height: 900 } }]);
  await desk.call("look", { window: 1 });
  await desk.call("click", { window: 1, element: 1, label: "전송" });
  assert.ok(acts.length);
  assert.ok(acts.filter((act) => ["read", "click"].includes(act.type)).every((act) => act.rects.length === 0), JSON.stringify(acts));
});

test("보내기를 거절하면 누르는 커서가 나오지 않는다", async () => {
  const { desk, acts } = rig([FRONT], { answer: false });
  await desk.call("look", { window: 1 });
  await desk.call("click", { window: 1, element: 1, label: "전송" });
  assert.equal(acts.some((act) => act.type === "click"), false);
});
