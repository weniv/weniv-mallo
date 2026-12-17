// 일하는 커서: mallo가 누르고 쓰는 자리를 커서 하나로 보여 준다. 할 일이 있는 자리로 갈 때만 움직이고, 일이 없으면 사라진다.
// 보여 주기만 한다. 실제 마우스가 아니고, 이 창은 클릭을 모두 통과시킨다.
const path = require("node:path");

const FLIGHT = 240; // 커서가 닿을 때까지. 누르기·쓰기는 이만큼 기다렸다가 한다 (cursors.css와 같은 값)
const STAY = { click: 2500, type: 2500, app: 12_000 }; // 다음 일이 없으면 이만큼 뒤에 사라진다

/** 화면 자리(물리 점)를 그 자리가 있는 모니터 안의 자리로 바꾼다. 모니터가 여럿이면 첫 자리의 모니터만 쓴다 */
const locate = (rects, screen) => {
  if (!rects.length) return null;
  const spots = rects.map(({ x, y, w, h }) => {
    const { x: left, y: top } = screen.screenToDipPoint({ x: Math.round(x), y: Math.round(y) });
    const { x: right, y: bottom } = screen.screenToDipPoint({ x: Math.round(x + w), y: Math.round(y + h) });
    return { left, top, right, bottom };
  });
  const display = screen.getDisplayNearestPoint({ x: Math.round((spots[0].left + spots[0].right) / 2), y: Math.round((spots[0].top + spots[0].bottom) / 2) });
  const { x, y, width, height } = display.bounds;
  const inside = spots.filter((spot) => (spot.left + spot.right) / 2 >= x && (spot.left + spot.right) / 2 < x + width && (spot.top + spot.bottom) / 2 >= y && (spot.top + spot.bottom) / 2 < y + height);
  return { display, rects: inside.map((spot) => ({ x: spot.left - x, y: spot.top - y, w: spot.right - spot.left, h: spot.bottom - spot.top })) };
};

/** @param {{ BrowserWindow: any, screen: any, enabled: () => boolean }} options */
const createCursors = ({ BrowserWindow, screen, enabled }) => {
  let overlay = null;
  let loaded = null;
  let out = false;
  let display = null;
  let timer = null;

  const open = () => {
    if (overlay && !overlay.isDestroyed()) return loaded;
    overlay = new BrowserWindow({
      show: false,
      frame: false,
      transparent: true,
      hasShadow: false,
      resizable: false,
      movable: false,
      focusable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      title: "weniv mallo 커서",
      webPreferences: { preload: path.join(__dirname, "../cursors-preload.js"), contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false },
    });
    overlay.setIgnoreMouseEvents(true);
    overlay.setMenu(null);
    overlay.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    overlay.webContents.on("will-navigate", (event) => event.preventDefault());
    loaded = overlay.loadFile(path.join(__dirname, "../renderer/cursors.html"));
    return loaded;
  };
  const send = (message) => {
    if (overlay && !overlay.isDestroyed()) overlay.webContents.send("cursors", message);
  };
  const later = (run, ms) => {
    clearTimeout(timer);
    timer = setTimeout(run, ms);
  };

  const finish = () => {
    if (!out) return;
    out = false;
    send({ type: "hide" });
    later(() => {
      if (!overlay || overlay.isDestroyed()) return;
      overlay.hide();
      // 한동안 일이 없으면 창을 없애 메모리를 돌려준다
      later(() => !overlay.isDestroyed() && overlay.destroy(), 60_000);
    }, 200);
  };

  return {
    /** 누르기·쓰기·위니브 앱의 일만, 그 자리가 화면에 보일 때만 보여 준다. 누르기·쓰기는 커서가 닿을 때까지 기다린다 */
    async act({ type, label, rects }) {
      if (!enabled() || !Object.hasOwn(STAY, type)) return;
      const place = locate(rects, screen);
      const rect = place?.rects[0];
      if (!rect) return finish(); // 안 보이는 데서 일하는 동안 앞의 자리에 남아 있지 않게
      await open();
      const fresh = !out || place.display.id !== display?.id;
      display = place.display;
      if (fresh) {
        const { x, y, width, height } = display.bounds;
        // 화면을 꽉 채운 맨 위 창은 Windows가 전체 화면 프로그램으로 여겨 작업 표시줄·알림을 숨긴다. 1점 작게 둔다
        overlay.setBounds({ x, y, width, height: height - 1 });
        overlay.setAlwaysOnTop(true, "screen-saver");
      }
      out = true;
      overlay.showInactive();
      // 쓰는 칸은 앞쪽에, 누르는 것은 가운데에
      const spot = type === "type" ? { x: rect.x + Math.min(12, rect.w / 2), y: rect.y + Math.min(rect.h / 2, 24) } : { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 };
      send({ type, text: label, ...spot, fresh });
      later(finish, STAY[type]);
      if (type !== "app") await new Promise((done) => setTimeout(done, FLIGHT));
    },
    finish,
    pid: () => (overlay && !overlay.isDestroyed() ? overlay.webContents.getOSProcessId() : 0),
    close() {
      clearTimeout(timer);
      if (overlay && !overlay.isDestroyed()) overlay.destroy();
    },
  };
};

module.exports = { createCursors, locate, FLIGHT };
