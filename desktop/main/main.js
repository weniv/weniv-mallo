// weniv mallo: 말로 부탁하면 사용자의 AI가 생각하고, 이 컴퓨터의 손(마우스·키보드)이 움직인다.
//
//   말 → 귀(stt, 이 컴퓨터) → AI(사용자의 ChatGPT·Claude) → 안전 검사(safety) → 손(native/hand) → 화면 다시 읽기
//
// 밖으로 보내는 곳은 사용자가 고른 AI뿐이고(net.js), 설정·열쇠·기록은 이 컴퓨터에만 둔다(store.js).
// 휴대폰에서 쓰기를 켰을 때만 내 휴대폰과 주고받는 잠긴 봉투가 중계 서버를 지나간다(phone.js). 서버는 열지 못한다.
const os = require("node:os");
const { execFile } = require("node:child_process");
const path = require("node:path");
const fs = require("node:fs");
const { app, BrowserWindow, Menu, Tray, clipboard, globalShortcut, ipcMain, nativeImage, powerMonitor, powerSaveBlocker, safeStorage, screen, session, shell } = require("electron");

// 시험할 때 실제 설정을 건드리지 않게 다른 폴더를 쓴다
if (process.env.MALLO_USER_DATA) app.setPath("userData", process.env.MALLO_USER_DATA);
// 화면을 그리는 Chromium이 스스로 하는 통신도 끈다
for (const name of ["disable-background-networking", "disable-component-update", "disable-domain-reliability", "no-pings"]) app.commandLine.appendSwitch(name);
app.commandLine.appendSwitch("disable-features", "OptimizationHints,MediaRouter,DnsOverHttps,AutofillServerCommunication,CertificateTransparencyComponentUpdater");

const { createAgent } = require("./agent");
const { createApps } = require("./apps");
const { wordAsk } = require("./asks");
const { startBridge } = require("./bridge");
const { createChatGPT, USAGE_URL } = require("./ai/chatgpt");
const { createChatGPTAuth } = require("./ai/chatgptAuth");
const { createClaude, MODELS: CLAUDE_MODELS } = require("./ai/claude");
const { createClaudeConfig, serverEntry } = require("./claudeConfig");
const claudeCode = require("./claudeCode");
const { createDesk } = require("./desk");
const { createHand } = require("./hand");
const { loadHints } = require("./hints");
const { createLogins } = require("./logins");
const net = require("./net");
const { createPhone } = require("./phone");
const { createLog, createSecrets, createSettings } = require("./store");
const { createStt } = require("./stt");

const ROOT = path.join(__dirname, "../..");
const RESOURCES = app.isPackaged ? process.resourcesPath : path.join(ROOT, "resources");
const USER_DATA = app.getPath("userData");
const LINKS = {
  usage: USAGE_URL,
  source: "https://github.com/weniv/weniv-mallo",
  store: "https://weniversity.co.kr/store/",
  claudeKey: "https://platform.claude.com/settings/keys",
  claudeCode: "https://claude.com/claude-code",
};
const HOTKEYS = ["Control+Alt+H", "Control+Alt+Space", "Control+Shift+Space", "F9"];
const ASK_TIMEOUT = 3 * 60_000;
const ASK_TIMEOUT_PHONE = 10 * 60_000;
const PANEL = { width: 392, height: 600, margin: 16 };

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

if (!app.requestSingleInstanceLock()) app.quit();
else app.whenReady().then(start);

function start() {
  const settings = createSettings(path.join(USER_DATA, "settings.json"));
  const secrets = createSecrets(path.join(USER_DATA, "secrets.bin"), safeStorage);
  const logins = createLogins({ file: path.join(USER_DATA, "logins.bin"), safeStorage });
  const log = createLog(path.join(USER_DATA, "logs"), () => settings.get("keepLogDays"));
  const hints = () => loadHints([path.join(ROOT, "hints"), path.join(USER_DATA, "hints")]);

  // ── 귀·손 ──
  const stt = createStt({ engineDir: path.join(RESOURCES, "engines"), modelDir: path.join(RESOURCES, "models"), workDir: path.join(USER_DATA, "voice"), earFile: path.join(RESOURCES, "hand", "mallo-ear.exe") });
  const hand = createHand({ file: path.join(RESOURCES, "hand", "mallo-hand.exe") });

  // ── AI ──
  const chatgptAuth = createChatGPTAuth({ fetch: net.createFetch("chatgpt"), secrets, openBrowser: (url) => shell.openExternal(url) });
  const chatgpt = createChatGPT({ fetch: net.createFetch("chatgpt"), auth: chatgptAuth });
  const claude = createClaude({ fetch: net.createFetch("claude"), getKey: () => secrets.get("claudeKey") });
  const claudeDesktop = createClaudeConfig({ serverName: "weniv-mallo" });
  const connectionEntry = () =>
    serverEntry({
      execPath: process.execPath,
      serverPath: path.join(__dirname.replace("app.asar", "app.asar.unpacked"), "../mcp/server.js"),
      userDataDir: USER_DATA,
      appDir: app.isPackaged ? undefined : ROOT,
    });

  // ── 위니브 앱 (한글문서·엑셀·PDF·영상 편집) ──
  const family = createApps({
    download: net.download,
    programs: path.join(process.env.LOCALAPPDATA || path.join(app.getPath("home"), "AppData/Local"), "Programs"),
    roaming: app.getPath("appData"),
    temp: path.join(USER_DATA, "downloads"),
    places: { 문서: app.getPath("documents"), "바탕 화면": app.getPath("desktop"), 다운로드: app.getPath("downloads"), 동영상: app.getPath("videos") },
    home: path.join(app.getPath("documents"), "weniv mallo"),
    ask: (question) => ask(question),
    onStep: (text) => setStep(text),
    log: (entry) => log.add(entry),
  });

  // ── 화면에 보이는 것 ──
  const state = {
    version: app.getVersion(),
    messages: [],
    step: "",
    busy: false,
    listening: false,
    hearing: false,
    ask: null,
    welcome: false,
    chatgpt: { connected: false, email: "", planEnabled: false, signing: false, models: [], error: "" },
    claude: { connected: false, models: CLAUDE_MODELS, error: "" },
    apps: { desktopInstalled: false, desktop: false, codeInstalled: false, code: false, message: "" },
    family: family.list(),
    familyStep: "",
    phone: null,
    logins: logins.list(),
    loginError: "",
    hotkeys: HOTKEYS,
    hotkeyOk: true,
    sttReady: stt.ready(),
    settings: settings.all(),
    autoStart: false,
  };
  let panel = null;
  let tray = null;
  let quitting = false;
  let sending = null;
  const push = () => {
    phone?.changed();
    if (sending) return;
    sending = setTimeout(() => {
      sending = null;
      if (panel && !panel.isDestroyed()) panel.webContents.send("state", state);
    }, 30);
  };
  let phone = null;
  let lastMessage = Date.now();
  const say = (role, text, extra = {}) => {
    state.messages.push({ id: (lastMessage += 1), role, text, ...extra });
    if (state.messages.length > 200) state.messages.shift();
    push();
  };
  const setStep = (text) => {
    state.step = text;
    push();
  };

  const refreshAccounts = () => {
    Object.assign(state.chatgpt, chatgptAuth.status());
    state.claude.connected = !!secrets.get("claudeKey");
  };
  const refreshApps = () => {
    Object.assign(state.apps, {
      desktopInstalled: claudeDesktop.isClaudeInstalled(),
      desktop: claudeDesktop.isConnected(),
      codeInstalled: !!claudeCode.findClaude(),
      code: claudeCode.isConnected(),
    });
    state.family = family.list();
  };
  const loadModels = async () => {
    if (!state.chatgpt.connected) return;
    try {
      state.chatgpt.models = await chatgpt.listModels();
      state.chatgpt.error = "";
    } catch (error) {
      state.chatgpt.error = error.message;
    }
    refreshAccounts();
    push();
  };
  /** 고르지 않았으면 빠른 쪽(sol)의 가장 새 모델, 없으면 목록의 첫째 */
  const chatgptModel = async () => {
    if (!state.chatgpt.models.length) state.chatgpt.models = await chatgpt.listModels();
    const { models } = state.chatgpt;
    const chosen = models.find((model) => model.id === settings.get("chatgptModel"));
    const picked = chosen || models.find((model) => /-sol$/.test(model.id)) || models[0];
    if (!picked) throw new Error("이 ChatGPT 계정에서 쓸 수 있는 모델이 없어요.");
    return picked.id;
  };

  // ── 묻기 ──
  let answerAsk = null;
  let byPhone = false; // 지금 하는 일을 휴대폰에서 부탁했다
  const ask = ({ kind, reason, rows }) =>
    new Promise((resolve) => {
      const id = Date.now();
      const timer = setTimeout(() => answerAsk?.(id, false), byPhone ? ASK_TIMEOUT_PHONE : ASK_TIMEOUT);
      answerAsk = (given, allowed) => {
        if (given !== id) return;
        clearTimeout(timer);
        answerAsk = null;
        state.ask = null;
        push();
        resolve(allowed);
      };
      state.ask = wordAsk({ id, kind, reason, rows });
      showPanel({ focus: false });
      push();
    });

  // ── 행동 ──
  /** 사용자가 마우스를 움직이는 동안에는 앞으로 나서는 일을 미룬다 */
  const waitUntilFree = async (signal) => {
    const limit = Date.now() + 20_000;
    while (Date.now() < limit && !signal?.aborted) {
      const before = screen.getCursorScreenPoint();
      await sleep(350);
      const after = screen.getCursorScreenPoint();
      if (before.x === after.x && before.y === after.y) return true;
    }
    return false;
  };
  /** 앞으로 나서는 동안 이 창이 다른 창의 단추를 가리지 않게 마우스를 통과시킨다 */
  const onFront = (active) => {
    if (panel && !panel.isDestroyed()) panel.setIgnoreMouseEvents(active);
  };
  const ownPids = () => [process.pid, hand.pid(), ...app.getAppMetrics().map((item) => item.pid)].filter(Boolean);
  /** 켜져 있는 프로그램이면 사용자가 두 번 누른 것처럼 연다. 꺼져 있으면 null (손이 뒤에서 연다) */
  const reopen = async (file) => {
    const list = await new Promise((done) => execFile(path.join(process.env.SystemRoot || "C:/Windows", "System32/tasklist.exe"), ["/FI", `IMAGENAME eq ${path.basename(file)}`, "/FO", "CSV", "/NH"], { windowsHide: true }, (error, text) => done(error ? "" : text)));
    return list.toLowerCase().includes(`"${path.basename(file).toLowerCase()}"`) ? { problem: await shell.openPath(file) } : null;
  };

  const newDesk = () => createDesk({ hand, readClipboard: () => clipboard.readText(), writeClipboard: (text) => (text ? clipboard.writeText(text) : clipboard.clear()), reopen, hints: hints(), logins, apps: family, ask, ownPids, waitUntilFree, onFront, onStep: setStep, log: log.add });

  const createConversation = (options) => {
    if (settings.get("ai") === "claude") return claude.createConversation({ ...options, model: () => settings.get("claudeModel") });
    return chatgpt.createConversation({ ...options, model: chatgptModel });
  };
  // 답은 꾸밈 없는 글로 보여 준다: 링크는 이름만, 별표는 뺀다
  const plain = (text) => text.replace(/!?\[([^\]]+)\]\([^)\s]*\)?/g, "$1").replace(/\*\*/g, "");
  let reply = null;
  let raw = "";
  const agent = createAgent({
    desk: newDesk(),
    createConversation,
    onEvent: (event) => {
      if (event.type === "thinking") {
        reply = null;
        setStep("생각하고 있어요");
      } else if (event.type === "delta") {
        if (!reply) {
          reply = { id: (lastMessage += 1), role: "ai", text: "" };
          raw = "";
          state.messages.push(reply);
        }
        raw += event.text;
        reply.text = plain(raw);
        push();
      } else if (event.type === "done") {
        if (reply) reply.text = plain(event.text);
        else say("ai", plain(event.text));
      }
    },
  });

  let stopper = null;
  const stop = () => {
    stopper?.abort();
    if (state.ask) answerAsk?.(state.ask.id, false);
    hand.stop();
  };

  const run = async (request, from = {}) => {
    const text = String(request || "").trim().slice(0, 4000);
    if (!text) return;
    if (state.busy) {
      say("note", "지금 하는 일이 끝나면 다시 부탁해 주세요. 멈추려면 멈추기를 누르세요.");
      return;
    }
    const provider = settings.get("ai") === "claude" ? state.claude : state.chatgpt;
    say("user", text, from.phone ? { phone: true, rid: from.rid } : {});
    if (!provider.connected) {
      say("error", settings.get("ai") === "claude" ? "설정에서 Claude API 키를 먼저 넣어 주세요." : "먼저 ChatGPT에 연결해 주세요.");
      return;
    }
    state.busy = true;
    byPhone = from.phone === true;
    stopper = new AbortController();
    setTrayMenu();
    // 휴대폰에서 부탁한 일도 이 컴퓨터 앞에 있는 사람이 보고 멈출 수 있어야 한다
    if (byPhone) showPanel({ focus: false });
    push();
    log.add({ type: "request", length: text.length, ai: settings.get("ai"), phone: byPhone });
    try {
      const result = await agent.run(text, stopper.signal);
      if (settings.get("speak")) panel?.webContents.send("speak", result.text);
      log.add({ type: "done", steps: result.steps });
    } catch (error) {
      if (stopper.signal.aborted || error.code === "STOPPED") say("note", "멈췄어요.");
      else {
        say("error", error.message, error.manageUrl ? { link: "usage", linkText: "사용량 관리" } : {});
        if (error.code === "SIGNED_OUT") refreshAccounts();
      }
      log.add(stopper.signal.aborted ? { type: "stopped" } : { type: "failed", code: error.code || "ERROR" });
    } finally {
      reply = null;
      stopper = null;
      byPhone = false;
      state.busy = false;
      setTrayMenu();
      setStep("");
      nextFromPhone();
    }
  };

  // ── 휴대폰에서 쓰기 ──
  // 컴퓨터가 꺼져 있는 동안 온 부탁이 여럿일 수 있어 하나씩 차례로 한다
  let fromPhone = [];
  const nextFromPhone = () => {
    if (state.busy || !fromPhone.length) return;
    const { text, rid } = fromPhone.shift();
    void run(text, { phone: true, rid });
  };
  const newChat = () => {
    if (state.busy) return;
    agent.newConversation();
    state.messages = [];
    push();
  };
  let locked = false;
  phone = createPhone({
    ...net.phoneRelay({ packaged: app.isPackaged, local: process.env.MALLO_RELAY }),
    hostName: os.hostname(),
    load: () => secrets.get("phone"),
    save: (value) => secrets.set("phone", value),
    view: () => {
      const claudeChosen = settings.get("ai") === "claude";
      return {
        messages: state.messages,
        step: state.step,
        busy: state.busy,
        ask: state.ask,
        waiting: fromPhone.map(({ rid, text }) => ({ rid, text })),
        locked,
        ai: (claudeChosen ? state.claude : state.chatgpt).connected ? (claudeChosen ? "Claude" : "ChatGPT") : "",
      };
    },
    act: {
      run: (item) => {
        fromPhone.push(item);
        nextFromPhone();
        push();
      },
      late: ({ text, rid }) => {
        say("user", text, { phone: true, rid });
        say("note", "너무 늦게 도착한 부탁이라 하지 않았어요. 필요하면 다시 부탁해 주세요.");
      },
      tell: (text, role) => say(role, text),
      answer: (id, allowed) => answerAsk?.(id, allowed),
      stop: () => {
        fromPhone = [];
        stop();
        push();
      },
      fresh: newChat,
    },
    hear: (pcm, signal) => stt.transcribe(pcm, { signal }),
    warm: () => stt.warm(),
    onChange: () => {
      if (phone) state.phone = phone.state;
      push();
    },
    log: log.add,
  });
  state.phone = phone.state;
  // 켜 둔 동안에는 전원에 꽂힌 컴퓨터가 저절로 잠들지 않게 한다 (화면은 꺼진다)
  let blocker = null;
  const applyAwake = () => {
    const want = settings.get("phone") && settings.get("phoneAwake") && !powerMonitor.onBatteryPower;
    if (want && blocker === null) blocker = powerSaveBlocker.start("prevent-app-suspension");
    if (!want && blocker !== null) {
      powerSaveBlocker.stop(blocker);
      blocker = null;
    }
  };
  for (const name of ["on-ac", "on-battery"]) powerMonitor.on(name, applyAwake);
  powerMonitor.on("resume", () => phone.again());
  powerMonitor.on("lock-screen", () => { locked = true; push(); });
  powerMonitor.on("unlock-screen", () => { locked = false; push(); });

  // ── AI 앱 연결 (Claude Desktop·Claude Code) ──
  const guest = { desk: null, last: 0, blockedUntil: 0 };
  const bridge = startBridge({
    userDataDir: USER_DATA,
    version: app.getVersion(),
    onError: (error) => log.add({ type: "bridge-error", message: error.message }),
    handlers: {
      ping: async () => ({ version: app.getVersion() }),
      tool: async ({ tool, args }) => {
        if (state.busy) return { text: "weniv mallo가 다른 부탁을 하고 있어요. 끝난 뒤 다시 하세요.", error: true };
        if (Date.now() < guest.blockedUntil) return { text: "사용자가 멈췄어요. 더 하지 말고, 멈췄다고 말한 뒤 끝내세요.", error: true };
        state.busy = true;
        stopper = new AbortController();
        setTrayMenu();
        push();
        try {
          guest.desk ||= newDesk();
          // 한동안 쉬었으면 새 부탁으로 본다
          if (Date.now() - guest.last > 10 * 60_000) guest.desk.reset();
          if (Date.now() - guest.last > 60_000) guest.desk.begin(stopper.signal);
          else guest.desk.resume(stopper.signal);
          return await guest.desk.call(tool, args);
        } catch (error) {
          if (error.code !== "STOPPED") throw error;
          guest.blockedUntil = Date.now() + 60_000;
          return { text: "사용자가 멈췄어요. 더 하지 말고, 멈췄다고 말한 뒤 끝내세요.", error: true };
        } finally {
          guest.last = Date.now();
          stopper = null;
          state.busy = false;
          setTrayMenu();
          setStep("");
          nextFromPhone();
        }
      },
    },
  });

  // ── 창 ──
  const place = () => {
    const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const height = Math.min(PANEL.height, workArea.height - PANEL.margin * 2);
    panel.setBounds({ width: PANEL.width, height, x: workArea.x + workArea.width - PANEL.width - PANEL.margin, y: workArea.y + workArea.height - height - PANEL.margin });
  };
  const showPanel = ({ focus = true } = {}) => {
    if (!panel || panel.isDestroyed()) return;
    if (!panel.isVisible()) place();
    if (focus) {
      panel.show();
      panel.focus();
    } else panel.showInactive();
    panel.setAlwaysOnTop(true, "floating");
  };
  const createPanel = () => {
    panel = new BrowserWindow({
      ...PANEL,
      show: false,
      frame: false,
      resizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: false,
      alwaysOnTop: true,
      title: "weniv mallo",
      icon: path.join(ROOT, "desktop/build/icon.png"),
      backgroundColor: "#ffffff",
      webPreferences: { preload: path.join(__dirname, "../preload.js"), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false, webviewTag: false, backgroundThrottling: false },
    });
    panel.setMenu(null);
    panel.loadFile(path.join(ROOT, "desktop/renderer/index.html"));
    panel.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    panel.webContents.on("will-navigate", (event) => event.preventDefault());
    panel.webContents.on("did-finish-load", push);
    panel.on("close", (event) => {
      if (quitting) return;
      event.preventDefault();
      panel.hide();
    });
  };

  // 화면(렌더러)은 앱 안의 파일만 읽는다. 인터넷으로 나가는 요청은 모두 막는다
  session.defaultSession.webRequest.onBeforeRequest((details, done) => done({ cancel: !/^(file|devtools|blob|data):/.test(details.url) }));
  session.defaultSession.setPermissionRequestHandler((contents, permission, done, details) => done(contents === panel?.webContents && permission === "media" && !(details.mediaTypes || []).includes("video")));
  session.defaultSession.setPermissionCheckHandler((contents, permission) => permission === "media");

  // ── 듣기 ──
  const listen = () => {
    if (state.busy || state.hearing) return;
    state.sttReady = stt.ready();
    if (!state.sttReady) {
      say("error", "음성 인식 파일이 없어요. weniv mallo를 다시 설치해 주세요. 글로 부탁하는 것은 지금도 돼요.");
      showPanel();
      return;
    }
    showPanel({ focus: false });
    panel.webContents.send(state.listening ? "listen-stop" : "listen-start", settings.get("microphone"));
  };
  const onHotkey = () => {
    if (state.busy) stop();
    else listen();
  };
  const applyHotkey = () => {
    globalShortcut.unregisterAll();
    try {
      state.hotkeyOk = globalShortcut.register(settings.get("hotkey"), onHotkey);
    } catch {
      state.hotkeyOk = false;
    }
  };

  const setTrayMenu = () => {
    tray?.setContextMenu(
      Menu.buildFromTemplate([
        { label: "열기", click: () => showPanel() },
        { label: state.listening ? "그만 듣기" : "말하기", enabled: !state.busy, click: listen },
        { label: "멈추기", enabled: state.busy, click: stop },
        { type: "separator" },
        { label: "끝내기", click: () => app.quit() },
      ]),
    );
  };

  // ── 화면이 부탁하는 것 ──
  const guarded = (handler) => async (event, ...args) => {
    if (event.sender !== panel?.webContents) throw new Error("허락하지 않은 화면이에요.");
    return handler(...args);
  };
  const on = (channel, handler) => ipcMain.handle(channel, guarded(handler));

  on("ready", () => state);
  on("run", (text) => void run(text));
  on("stop", stop);
  on("answer", (id, allowed) => answerAsk?.(id, allowed === true));
  on("hide", () => panel.hide());
  on("quit", () => app.quit());
  on("copy", (text) => clipboard.writeText(String(text)));
  on("open-link", (name) => Object.hasOwn(LINKS, name) && shell.openExternal(LINKS[name]));
  on("new-chat", newChat);
  on("phone", async (what, value) => {
    if (what === "turn") {
      settings.set({ phone: value === true });
      state.settings = settings.all();
      applyAwake();
      await phone.turn(value === true);
    } else if (what === "pair") await phone.startPair();
    else if (what === "accept") await phone.acceptPair(value);
    else if (what === "cancel") await phone.cancelPair();
    else if (what === "remove") await phone.remove(String(value));
    else if (what === "copy" && phone.state.pair?.link) clipboard.writeText(phone.state.pair.link);
  });
  on("listen", listen);
  on("listening", (value, problem) => {
    state.listening = value === true;
    dropLive();
    if (state.listening) stt.warm();
    if (problem) say("error", problem);
    setTrayMenu();
    push();
  });
  // 말하는 동안 지금까지의 소리를 글로 바꿔 보여 준다
  let live = [];
  const dropLive = (keep) => {
    for (const job of live) if (job !== keep) job.abort.abort();
    live = [];
  };
  on("voice-live", (pcm) => {
    if (!state.listening) return "";
    const abort = new AbortController();
    const job = { abort, samples: pcm.byteLength / 2, text: stt.transcribe(Buffer.from(pcm), { signal: abort.signal }).catch(() => "") };
    live = [job];
    return job.text;
  });
  on("voice", async (pcm, lastLoud) => {
    // 말이 끝난 자리까지 이미 바꾸고 있으면 그것을 그대로 쓴다 (다시 하지 않아 빠르다)
    const ready = live.find((job) => Number.isInteger(lastLoud) && job.samples >= lastLoud + 4000);
    dropLive(ready);
    state.listening = false;
    state.hearing = true;
    setStep("말을 글로 바꾸고 있어요");
    let text = "";
    try {
      text = (await ready?.text) || (await stt.transcribe(Buffer.from(pcm)));
    } catch (error) {
      say("error", error.message);
      log.add({ type: "stt-error", message: error.message });
    }
    state.hearing = false;
    setTrayMenu();
    setStep("");
    if (text) await run(text);
    else if (!state.messages.length || state.messages[state.messages.length - 1].role !== "error") say("note", "말소리를 알아듣지 못했어요. 다시 말해 주세요.");
  });

  on("settings", (changes) => {
    const before = settings.all();
    settings.set(changes || {});
    if (before.hotkey !== settings.get("hotkey")) applyHotkey();
    // AI나 모델을 바꾸면 이어 온 대화는 새 AI가 읽을 수 없다
    if (["ai", "chatgptModel", "claudeModel"].some((key) => before[key] !== settings.get(key))) agent.newConversation();
    if (before.phoneAwake !== settings.get("phoneAwake")) applyAwake();
    state.settings = settings.all();
    push();
  });
  on("auto-start", (value) => {
    app.setLoginItemSettings({ openAtLogin: value === true, args: ["--hidden"] });
    state.autoStart = app.getLoginItemSettings({ args: ["--hidden"] }).openAtLogin;
    push();
  });

  on("chatgpt-connect", async () => {
    state.chatgpt.signing = true;
    state.chatgpt.error = "";
    push();
    try {
      const { planEnabled } = await chatgptAuth.signIn();
      settings.set({ ai: "chatgpt" });
      if (!planEnabled) state.chatgpt.error = "로그인했지만 ChatGPT 요금제 사용을 허용하지 않아 쓸 수 없어요. 다시 연결하며 허용해 주세요.";
      else if (!settings.get("welcomed")) {
        settings.set({ welcomed: true });
        state.welcome = true;
      }
      state.settings = settings.all();
      refreshAccounts();
      await loadModels();
    } catch (error) {
      if (error.code !== "CANCELED") state.chatgpt.error = error.message;
    } finally {
      state.chatgpt.signing = false;
      showPanel();
      push();
    }
  });
  on("chatgpt-cancel", () => chatgptAuth.cancel());
  on("chatgpt-disconnect", async () => {
    const { revoked } = await chatgptAuth.signOut();
    agent.newConversation();
    state.chatgpt.models = [];
    state.chatgpt.error = revoked ? "" : "이 컴퓨터에서는 지웠지만 ChatGPT에는 알리지 못했어요. ChatGPT 설정의 보안에서 weniv mallo 연결을 끊어 주세요.";
    refreshAccounts();
    push();
  });
  on("welcome-done", () => {
    state.welcome = false;
    push();
  });

  on("claude-key", async (key) => {
    const value = String(key || "").trim();
    const before = secrets.get("claudeKey");
    state.claude.error = "";
    if (!value) {
      secrets.set("claudeKey", null);
      if (settings.get("ai") === "claude") settings.set({ ai: "chatgpt" });
    } else {
      secrets.set("claudeKey", value);
      try {
        await claude.check();
        settings.set({ ai: "claude" });
      } catch (error) {
        secrets.set("claudeKey", before);
        state.claude.error = error.message;
      }
    }
    agent.newConversation();
    state.settings = settings.all();
    refreshAccounts();
    push();
  });
  on("login-add", (item) => {
    state.loginError = logins.add(item || {}) || "";
    state.logins = logins.list();
    push();
    return !state.loginError;
  });
  on("login-remove", (site) => {
    logins.remove(String(site));
    state.logins = logins.list();
    state.loginError = "";
    push();
  });
  on("claude-app", async (which, connect) => {
    state.apps.message = "";
    try {
      if (which === "desktop") {
        if (connect) claudeDesktop.connectServer(connectionEntry());
        else claudeDesktop.uninstallServer();
        state.apps.message = connect ? "연결했어요. Claude Desktop을 완전히 끝냈다가 다시 켜 주세요." : "연결을 뺐어요.";
      } else {
        if (connect) await claudeCode.connect(connectionEntry());
        else await claudeCode.disconnect();
        state.apps.message = connect ? "연결했어요. 새로 여는 Claude Code부터 쓸 수 있어요." : "연결을 뺐어요.";
      }
    } catch (error) {
      state.apps.message = error.message;
    }
    refreshApps();
    push();
  });
  on("family-install", async (name) => {
    if (state.busy || !family.list().some((item) => item.name === name)) return;
    state.busy = true;
    stopper = new AbortController();
    state.familyStep = `${name} 설치를 시작해요`;
    push();
    const timer = setInterval(() => {
      state.familyStep = state.step;
      push();
    }, 300);
    try {
      await family.install(name, stopper.signal);
      state.familyStep = `${name} 앱을 설치했어요.`;
    } catch (error) {
      state.familyStep = error.code === "STOPPED" || stopper.signal.aborted ? "멈췄어요." : error.message;
    } finally {
      clearInterval(timer);
      stopper = null;
      state.busy = false;
      refreshApps();
      setStep("");
    }
  });
  on("refresh-apps", () => {
    refreshApps();
    push();
  });

  on("traffic", () => net.history.slice(-60));
  on("open-logs", () => {
    fs.mkdirSync(log.folder, { recursive: true });
    shell.openPath(log.folder);
  });
  on("clear-logs", () => log.clear());
  on("open-hints", () => {
    const folder = path.join(USER_DATA, "hints");
    fs.mkdirSync(folder, { recursive: true });
    shell.openPath(folder);
  });

  // ── 켜기·끄기 ──
  app.on("second-instance", (event, argv) => {
    if (!argv.includes("--hidden")) showPanel();
  });
  app.on("before-quit", () => {
    quitting = true;
  });
  app.on("will-quit", () => {
    globalShortcut.unregisterAll();
    bridge.stop();
    phone.close();
    family.close();
    hand.stop();
    stt.close();
    // 남은 소리 파일이 없게 한다
    fs.rmSync(path.join(USER_DATA, "voice"), { recursive: true, force: true });
  });
  app.on("window-all-closed", () => {});

  fs.rmSync(path.join(USER_DATA, "voice"), { recursive: true, force: true });
  app.setAppUserModelId("kr.weniv.mallo");
  Menu.setApplicationMenu(null);
  state.autoStart = app.getLoginItemSettings({ args: ["--hidden"] }).openAtLogin;
  refreshAccounts();
  refreshApps();
  applyHotkey();
  createPanel();
  tray = new Tray(nativeImage.createFromPath(path.join(ROOT, "desktop/build/icon.png")).resize({ width: 16, height: 16 }));
  tray.setToolTip("weniv mallo");
  tray.on("click", () => showPanel());
  setTrayMenu();
  if (!process.argv.includes("--hidden")) panel.once("ready-to-show", () => showPanel());
  hand.start().catch((error) => say("error", error.message));
  loadModels();
  if (settings.get("phone")) {
    void phone.turn(true);
    applyAwake();
  }
  setTimeout(() => stt.prime(path.join(USER_DATA, "ear-ready.txt"), state.version), 4000);
}
