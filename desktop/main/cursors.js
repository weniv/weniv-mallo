// 일하는 커서: mallo가 읽고 누르고 쓰는 자리로 커서 여러 개가 위젯에서 날아가 일하고, 끝나면 위젯으로 돌아온다.
// 보여 주기만 한다. 실제 마우스가 아니고, 이 창은 클릭을 모두 통과시키며, 쉬는 동안에는 숨는다.
const path = require("node:path");

const FLIGHT = 420; // 커서가 닿을 때까지. 누르기·쓰기는 이만큼 기다렸다가 한다 (cursors.js와 같은 값)
const HOME_TIME = 700;
const IDLE = 12000;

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

/**
 * @param {{ BrowserWindow: any, screen: any, enabled: () => boolean, center: () => { x: number, y: number }, home: () => { x: number, y: number } }} options
 *   home은 커서가 나오고 들어가는 곳(위젯의 동그라미), center는 위젯의 가운데 (화면 좌표)
 */
const createCursors = ({ BrowserWindow, screen, enabled, center, home }) => {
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
  const inside = ({ x, y }, { bounds }) => ({ x: Math.min(Math.max(x - bounds.x, 0), bounds.width), y: Math.min(Math.max(y - bounds.y, 0), bounds.height) });

  const finish = () => {
    if (!out) return;
    out = false;
    send({ type: "home", home: inside(home(), display) });
    later(() => {
      if (!overlay || overlay.isDestroyed()) return;
      overlay.hide();
      // 한동안 일이 없으면 창을 없애 메모리를 돌려준다
      later(() => !overlay.isDestroyed() && overlay.destroy(), 60_000);
    }, HOME_TIME + 250);
  };

  return {
    /** 한 가지 일을 보여 준다. 누르기·쓰기는 커서가 닿을 때까지 기다린다 */
    async act({ type, label, rects }) {
      if (!enabled()) return;
      await open();
      const place = locate(rects, screen);
      const next = place?.display || (out ? display : screen.getDisplayNearestPoint(center()));
      // 다른 모니터로 일이 옮겨 가면 거기서 다시 나온다
      const moved = !out || next.id !== display?.id;
      display = next;
      if (moved) {
        const { x, y, width, height } = display.bounds;
        // 화면을 꽉 채운 맨 위 창은 Windows가 전체 화면 프로그램으로 여겨 작업 표시줄·알림을 숨긴다. 1점 작게 둔다
        overlay.setBounds({ x, y, width, height: height - 1 });
        overlay.setAlwaysOnTop(true, "screen-saver");
      }
      out = true;
      overlay.showInactive();
      send({ type, label, rects: place?.rects || [], home: inside(home(), display), center: inside(center(), display), fresh: moved });
      later(finish, IDLE);
      if (type === "click" || type === "type") await new Promise((done) => setTimeout(done, FLIGHT));
    },
    /** 생각하는 동안에는 자리에 머문다 */
    think: () => {
      if (!out) return;
      send({ type: "think" });
      later(finish, 60_000);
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
