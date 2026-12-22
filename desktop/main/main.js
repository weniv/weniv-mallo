// weniv mallo: 말로 부탁하면 사용자의 AI가 생각하고, 이 컴퓨터의 손(마우스·키보드)이 움직인다.
//
//   말 → 귀(stt, 이 컴퓨터) → AI(사용자의 ChatGPT·Claude) → 안전 검사(safety) → 손(native/hand) → 화면 다시 읽기
//
// 밖으로 보내는 곳은 사용자가 고른 AI뿐이고(net.js), 설정·열쇠·기록은 이 컴퓨터에만 둔다(store.js).
// 휴대폰에서 쓰기를 켰을 때만 내 휴대폰과 주고받는 잠긴 봉투가 중계 서버를 지나간다(phone.js). 서버는 열지 못한다.
const crypto = require("node:crypto");
const os = require("node:os");
const { execFile } = require("node:child_process");
const path = require("node:path");
const fs = require("node:fs");
const { app, BrowserWindow, ClipboardItem, Menu, Tray, clipboard, dialog, globalShortcut, ipcMain, nativeImage, powerMonitor, powerSaveBlocker, safeStorage, screen, session, shell } = require("electron");

// 시험할 때 실제 설정을 건드리지 않게 다른 폴더를 쓴다
if (process.env.MALLO_USER_DATA) app.setPath("userData", process.env.MALLO_USER_DATA);
// 화면을 그리는 Chromium이 스스로 하는 통신도 끈다
for (const name of ["disable-background-networking", "disable-component-update", "disable-domain-reliability", "no-pings"]) app.commandLine.appendSwitch(name);
app.commandLine.appendSwitch("disable-features", "OptimizationHints,MediaRouter,DnsOverHttps,AutofillServerCommunication,CertificateTransparencyComponentUpdater");

const { createAgent, wishOf } = require("./agent");
const { createApps } = require("./apps");
const { writeAtomic } = require("./atomic");
const { installCrashGuard } = require("./crash");
const { addMessage } = require("./messages");
const { wordAsk } = require("./asks");
const { createGate } = require("./approval");
const { createEars } = require("./ears");
const { isOrderedDelete } = require("./orders");
const { withoutOffer, isUnfinished, PUSH, MAX_PUSH } = require("./ending");
const { quickOf, isDone } = require("./quick");
const { startBridge } = require("./bridge");
const { createChatGPT, USAGE_URL } = require("./ai/chatgpt");
const { keepClipboard } = require("./clipboard");
const { createChatGPTAuth } = require("./ai/chatgptAuth");
const { createClaude, MODELS: CLAUDE_MODELS } = require("./ai/claude");
const { createClaudeCodeAgent, MODELS: CLAUDE_CODE_MODELS } = require("./ai/claudeCodeAgent");
const { createCodex } = require("./ai/codex");
const { AIError } = require("./ai/chatgpt");
const { createLocal } = require("./ai/local");
const { createClaudeConfig, serverEntry } = require("./claudeConfig");
const claudeCode = require("./claudeCode");
const { waitingStep } = require("./ai/steps");
const { createCursors } = require("./cursors");
const { layout, PAD, PILL } = require("./spot");
const { createDesk } = require("./desk");
const { createIdle } = require("./idle");
const { createHand } = require("./hand");
const { loadHints } = require("./hints");
const { createLogins } = require("./logins");
const { createHistory, createWiki, tidyWiki, chooseJobs, TIDY_EVERY } = require("./memory");
const { createTextConversations } = require("./ai/textTools");
const { createDocReader } = require("./docs/index");
const { judgeFolder, realOf } = require("./folders");
const { buildWorkWiki } = require("./workwiki");
const { buildGraph } = require("./wiki-graph");
const net = require("./net");
const { createPhone } = require("./phone");
const { createSkills, skillIndex, skillFor } = require("./skills");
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
  codex: "https://developers.openai.com/codex/cli",
  ollama: "https://ollama.com/download",
  lmstudio: "https://lmstudio.ai/download",
};
const HOTKEYS = ["Control+Alt+H", "Control+Alt+Space", "Control+Shift+Space", "F9"];
const ASK_TIMEOUT = 3 * 60_000;
const ASK_TIMEOUT_PHONE = 10 * 60_000;
// 위젯 창은 투명하고 늘 같은 너비다. 보이는 것은 알약(또는 동그라미)과 펴는 시트뿐이다. pad는 그림자 자리, pill은 알약 높이
const WIDGET = { width: 480, height: 680, pad: PAD, pill: PILL };
/** 설정의 창 크기. 화면이 낮으면 높이는 화면에 맞춰 줄인다 */
const SIZES = { small: { width: 420, height: 560 }, medium: { width: 480, height: 680 }, large: { width: 600, height: 860 } };
/** '크게 보기'를 켠 동안의 크기. 고른 창 크기는 그대로 두고, 끄면 돌아간다 */
const READING = { width: 720, height: 860 };

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

if (!app.requestSingleInstanceLock()) app.quit();
else app.whenReady().then(start);

function start() {
  const settings = createSettings(path.join(USER_DATA, "settings.json"));
  const secrets = createSecrets(path.join(USER_DATA, "secrets.bin"), safeStorage);
  const logins = createLogins({ file: path.join(USER_DATA, "logins.bin"), safeStorage });
  const log = createLog(path.join(USER_DATA, "logs"), () => settings.get("keepLogDays"));
  // 기억은 문서 폴더가 아니라 여기에 둔다 (문서 폴더는 OneDrive로 올라가는 컴퓨터가 많다)
  const past = createHistory({ file: path.join(USER_DATA, "history.bin"), safeStorage });
  const wiki = createWiki({ folder: path.join(USER_DATA, "wiki") });
  const skillBox = createSkills({ folder: path.join(USER_DATA, "skills") });
  const skillsOff = () => settings.get("skillsOff").split("\n").filter(Boolean);
  const skills = {
    on: () => skillBox.list().filter(({ name }) => !skillsOff().includes(name)),
    index: () => skillIndex(skills.on(), settings.get("ai") === "local" ? 2000 : 5000),
    /** 로컬 AI에는 부탁에 맞는 스킬의 글을 처음부터 준다 */
    fitting: (request) => {
      const name = skillFor(skills.on(), request);
      return name ? String(skillBox.read(name) || "").slice(0, 4000) : "";
    },
    read: (name, file) => (skillsOff().includes(skillBox.nameOf(name)) ? null : skillBox.read(name, file)),
    save: (item) => {
      const name = skillBox.save(item);
      refreshSkills();
      return name;
    },
  };
  const hints = () => loadHints([path.join(ROOT, "hints"), path.join(USER_DATA, "hints")]);

  // ── 귀·손 ──
  const stt = createStt({ engineDir: path.join(RESOURCES, "engines"), modelDir: path.join(RESOURCES, "models"), workDir: path.join(USER_DATA, "voice"), earFile: path.join(RESOURCES, "hand", "mallo-ear.exe") });
  const hand = createHand({ file: path.join(RESOURCES, "hand", "mallo-hand.exe") });

  // ── AI ──
  const chatgptAuth = createChatGPTAuth({ fetch: net.createFetch("chatgpt"), secrets, openBrowser: (url) => shell.openExternal(url) });
  const chatgpt = createChatGPT({ fetch: net.createFetch("chatgpt"), auth: chatgptAuth });
  const claude = createClaude({ fetch: net.createFetch("claude"), getKey: () => secrets.get("claudeKey") });
  const local = createLocal({ fetch: net.createLocalFetch() });
  // Codex·Claude Code: 사용자가 깔고 로그인해 둔 것을 그대로 켜서 부탁을 넘긴다
  const codex = createCodex({ openBrowser: (url) => shell.openExternal(url), version: app.getVersion(), tempDir: path.join(USER_DATA, "tmp") });
  const claudeCodeAgent = createClaudeCodeAgent({ find: () => claudeCode.findClaude() });
  const ENGINES = { codex, claudeCode: claudeCodeAgent };
  const claudeDesktop = createClaudeConfig({ serverName: "weniv-mallo" });
  const connectionEntry = () =>
    serverEntry({
      execPath: process.execPath,
      serverPath: path.join(__dirname.replace("app.asar", "app.asar.unpacked"), "../mcp/server.js"),
      userDataDir: USER_DATA,
      appDir: app.isPackaged ? undefined : ROOT,
    });

  // ── 위니브 앱 (한글문서·엑셀·PDF·영상 편집) ──
  const places = { 문서: app.getPath("documents"), "바탕 화면": app.getPath("desktop"), 다운로드: app.getPath("downloads"), 동영상: app.getPath("videos") };
  const family = createApps({
    download: net.download,
    programs: path.join(process.env.LOCALAPPDATA || path.join(app.getPath("home"), "AppData/Local"), "Programs"),
    roaming: app.getPath("appData"),
    temp: path.join(USER_DATA, "downloads"),
    places,
    home: path.join(app.getPath("documents"), "weniv mallo"),
    ask: (question) => ask(question),
    known: () => [settings.get("workFolder")],
    free: () => settings.get("agentFree"),
    pressAllow: (name, folder, until) => desk.pressAllow(name, folder, until),
    onStep: (text) => setStep(text),
    onWork: (name, label) => desk.showWork(name, label),
    log: (entry) => log.add(entry),
  });

  // ── 화면에 보이는 것 ──
  const state = {
    version: app.getVersion(),
    messages: [],
    step: "",
    busy: false,
    topic: 0, // 지금 대화의 주제 번호. 0이면 다음 부탁이 새 주제를 연다
    run: null, // 지금 하는 부탁: { topic, text, notes, steps, images, at }. 대화 창이 기록으로 보여 준다
    later: [], // 차례를 기다리는 부탁 (대화 창에서 다른 주제에 적은 것): { key, topic, text, at, images }
    topicsRev: 0, // 주제 목록이 바뀌면 늘린다. 대화 창이 보고 목록을 다시 읽는다
    guest: false, // Claude 앱이 mallo를 쓰는 중 (도구와 도구 사이도 포함)
    listening: false,
    hearing: false,
    ask: null,
    ears: "", // 말로만 쓰기: "asleep"(부르기를 기다림)·"awake"(듣는 중)·"answer"(물음의 대답만 듣는 중)·""(닫힘)
    heard: "", // 알아들었지만 아직 시작하지 않은 말
    earsError: "",
    welcome: false,
    chatgpt: { connected: false, email: "", planEnabled: false, signing: false, models: [], error: "" },
    claude: { connected: false, models: CLAUDE_MODELS, error: "" },
    local: { connected: false, models: [], model: "", looking: false, error: "" },
    codex: { installed: false, connected: false, email: "", models: [], signing: false, error: "" },
    claudeCode: { installed: false, connected: false, models: CLAUDE_CODE_MODELS, signing: false, error: "" },
    guestRun: null, // Claude Desktop이 맡긴 일의 기록 { topic, steps, at }
    talkOpen: false, // 대화 창이 화면에 떠 있는지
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
    memory: { turns: past.count(), pages: wiki.count(), tidying: false, message: "" },
    jobs: [],
    skills: [],
    skillMessage: "",
    side: "up",
    flip: false,
    box: { top: 0, left: 0, right: 0, bottom: 0 },
    autoStart: false,
  };
  let panel = null;
  let tray = null;
  let quitting = false;
  let sending = null;
  let talk = null; // 대화 창
  const push = () => {
    phone?.changed();
    syncEars();
    if (sending) return;
    sending = setTimeout(() => {
      sending = null;
      if (panel && !panel.isDestroyed()) panel.webContents.send("state", state);
      if (talk && !talk.isDestroyed()) talk.webContents.send("state", state);
    }, 30);
  };
  let phone = null;
  // ── 말로만 쓰기 ──
  let ears = null;
  let askAt = 0;
  let earsSent = "";
  /** 화면의 마이크를 열고 닫는다. 잠금 화면에서와, 글로 받아 적는 동안에는 닫는다 */
  const syncEars = () => {
    if (!ears || !panel || panel.isDestroyed()) return;
    const { awake, pending } = ears.status();
    const free = settings.get("handsFree");
    const may = !locked && !state.listening && !state.hearing && state.sttReady && !state.earsError;
    state.ears = !may ? "" : free && provider().connected ? (awake || state.ask ? "awake" : "asleep") : state.ask && state.run?.spoken ? "answer" : "";
    state.heard = pending;
    const want = JSON.stringify([!!state.ears, settings.get("microphone")]);
    if (want === earsSent) return;
    earsSent = want;
    panel.webContents.send("ears", { on: !!state.ears, deviceId: settings.get("microphone") });
  };
  const speakOut = (text) => {
    if (!text || locked || !panel || panel.isDestroyed()) return;
    ears.voicing(true);
    panel.webContents.send("speak", { text, tell: true });
  };
  let locked = false;
  let lastMessage = Date.now();
  const say = (role, text, extra = {}) => {
    addMessage(state.messages, { id: (lastMessage += 1), role, text, ...extra });
    push();
  };
  let stepAt = Date.now(); // 단계 글이 마지막으로 바뀐 때 (오래 안 바뀌면 기다리는 중이라고 알린다)
  const WAITING_STEP = "다음 부탁을 기다려요";
  const setStep = (text) => {
    state.step = text;
    stepAt = Date.now();
    if (state.guest && state.guestRun) state.guestRun.step = text;
    // 한 일은 대화 창의 기록으로 남긴다. 생각하는 중이라는 말은 빼고, 같은 말이 이어지면 한 번만
    const steps = state.run && !state.guest ? state.run.steps : state.guest && state.guestRun ? state.guestRun.steps : null;
    if (steps && text && !/생각하고 있어요|다음 부탁을 기다려요|기다리는 중이에요/.test(text) && steps.at(-1) !== text) {
      steps.push(text);
      if (steps.length > 60) steps.shift();
    }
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
    state.codex.installed = codex.installed();
    state.claudeCode.installed = claudeCodeAgent.installed();
    state.family = family.list();
  };
  // 설치된 위니브 앱의 판은 켤 때 한 번 읽는다 (새 판이면 설정에 업데이트 단추가 보인다)
  setTimeout(() => family.readVersions().then(() => { state.family = family.list(); push(); }), 3000);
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
  /** 지금 고른 AI */
  const provider = () => state[settings.get("ai")] || state.chatgpt;
  const PROVIDER_NAMES = { chatgpt: "ChatGPT", claude: "Claude", local: "내 컴퓨터 AI", codex: "Codex", claudeCode: "Claude Code" };
  /** 부탁을 통째로 넘기는 AI (스스로 일하는 프로그램) */
  const AGENTS = new Set(["codex", "claudeCode"]);
  /** 위키 정리처럼 weniv mallo가 직접 묻는 일에 쓸 AI. Codex·Claude Code를 골랐으면 연결해 둔 다른 AI를 쓴다 */
  const directAi = (ai = settings.get("ai")) => (AGENTS.has(ai) ? ["chatgpt", "claude", "local"].find((name) => state[name].connected) || "" : ai);
  /** Codex·Claude Code의 로그인 상태와 모델 */
  const refreshAgent = async (name) => {
    const engine = ENGINES[name];
    const found = await engine.status();
    Object.assign(state[name], { installed: found.installed, connected: found.connected, email: found.email || "" });
    if (name === "codex" && found.connected && !state.codex.models.length) state.codex.models = await codex.models().catch(() => []);
    push();
    return found;
  };
  /** 이 컴퓨터에 켜져 있는 AI 프로그램을 찾는다. 로컬 AI를 골랐거나 설정에서 볼 때만 찾는다 */
  const findLocal = async () => {
    state.local.looking = true;
    push();
    try {
      const models = await local.listModels(settings.get("localUrl"));
      const usable = models.filter((model) => model.tools);
      // 고른 모델이 없어졌으면 다른 것으로 슬쩍 바꾸지 않고 알린다
      const wanted = settings.get("localModel");
      const chosen = wanted ? usable.find((model) => model.id === wanted) : usable[0];
      Object.assign(state.local, {
        models: models.map(({ id, name, program, tools }) => ({ id, name: `${name} (${program})`, tools })),
        model: chosen?.id || "",
        connected: !!chosen,
        sees: !!chosen?.vision,
        error: !models.length ? "켜져 있는 AI 프로그램을 찾지 못했어요." : usable.length && !chosen ? "골라 둔 모델이 지금은 없어요. 그 프로그램을 켜거나 다른 모델을 골라 주세요." : !chosen ? "받아 둔 모델이 컴퓨터를 다루는 도구를 쓸 수 없어요. 도구(tools)를 쓰는 모델을 받아 주세요." : "",
      });
    } catch (error) {
      Object.assign(state.local, { models: [], model: "", connected: false, error: error.message });
    }
    state.local.looking = false;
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
  let askOnTop = null;
  let byPhone = false; // 지금 하는 일을 휴대폰에서 부탁했다
  const askQueue = []; // 한 번에 하나만 보인다. 나머지는 차례를 기다린다
  const gate = createGate({ shown: () => state.ask });
  /** '이 대화에서는 계속 허락'을 누른 종류. 그 주제에서 앱이 켜져 있는 동안 같은 종류는 다시 묻지 않는다 */
  const granted = new Map(); // 주제 → Set(종류)
  const GRANTABLE = new Set(["run", "peek", "change", "create", "url", "tool"]);
  const ALWAYS_TEXT = "이 대화에서는 계속 허락";
  const showNextAsk = () => {
    if (state.ask || !askQueue.length) return;
    const item = askQueue.shift();
    const ttl = item.byPhone ? ASK_TIMEOUT_PHONE : ASK_TIMEOUT;
    const timer = setTimeout(() => answerAsk?.(state.ask?.id, false, "timeout"), ttl);
    /** source: 대답이 온 길 (approval.js) */
    answerAsk = (id, value, source) => {
      const allowed = gate.take({ id, value, source });
      if (allowed === null) return;
      clearTimeout(timer);
      answerAsk = null;
      state.ask = null;
      stepAt = Date.now();
      if (allowed === "always" && item.always && !item.runs && item.topic && GRANTABLE.has(item.kind)) {
        if (!granted.has(item.topic)) granted.set(item.topic, new Set());
        granted.get(item.topic).add(item.kind);
      }
      if (talk && !talk.isDestroyed()) talk.flashFrame(false);
      push();
      item.resolve(allowed);
      showNextAsk();
    };
    const topic = item.topic;
    askAt = Date.now();
    const worded = wordAsk({ id: "", kind: item.kind, reason: item.reason, rows: item.rows, runs: item.runs });
    state.ask = { ...gate.open(worded, ttl), always: item.always && !item.runs ? ALWAYS_TEXT : "", topic: topic || 0, topicTitle: topic ? past.titleOf(topic) || titleFrom(state.run?.text) : "" };
    cursors.finish(); // 묻는 글을 커서가 가리지 않게 들어가 있는다
    if (!state.talkOpen) showPanel({ focus: false });
    // 대화 창이 열려 있어도 다른 창에 가려졌으면 앞에 보이게 한다 (포커스는 뺏지 않는다)
    else if (talk && !talk.isDestroyed() && !talk.isFocused()) {
      talk.showInactive();
      talk.moveTop();
      talk.flashFrame(true);
    }
    // 늦게 뜬 다른 창이 물음을 덮지 않게 한다
    clearInterval(askOnTop);
    askOnTop = setInterval(() => {
      if (!state.ask) clearInterval(askOnTop);
      else if (!state.talkOpen && panel && !panel.isDestroyed() && panel.isVisible()) panel.moveTop();
    }, 1500);
    push();
    if (!item.byPhone && state.ears) ears.asked(state.ask);
  };
  /** always: '계속 허락' 단추도 보인다. 그것을 누르면 "always"로 답한다 */
  const ask = ({ kind, reason, rows, always = false, runs = false }) =>
    new Promise((resolve) => {
      const topic = state.run?.topic || 0;
      // 이 주제에서 계속 허락하기로 한 종류는 다시 묻지 않는다
      if (always && !runs && topic && granted.get(topic)?.has(kind)) return resolve(true);
      const job = state.run;
      askQueue.push({ kind, reason, rows, always, runs, topic, byPhone, resolve: (value) => {
        if (!value && job) job.refused = true; // 거절한 일은 이어서 하라고 시키지 않는다
        resolve(value);
      } });
      showNextAsk();
    });
  /** 멈출 때: 보이는 물음과 기다리는 물음을 모두 '안 하기'로 닫는다 */
  const dropAsks = () => {
    // 기다리는 물음을 먼저 닫아야 보이는 물음을 닫을 때 다음 물음이 새로 뜨지 않는다
    while (askQueue.length) askQueue.shift().resolve(false);
    if (state.ask) answerAsk?.(state.ask.id, false, "stop");
  };

  // ── 행동 ──
  /** 기본 브라우저의 실행 파일. 모르면 null (보통 방법으로 연다) */
  const browserFile = async () => (await app.getApplicationInfoForProtocol("https://").catch(() => null))?.path || null;
  const hands = createIdle({ systemIdle: () => powerMonitor.getSystemIdleTime() });
  /** 자리를 비운 것으로 볼 만큼 손을 뗐는지 */
  const isAway = () => hands.idle() > 60_000;
  /** 사용자가 마우스나 키보드를 쓰는 동안에는 앞으로 나서는 일을 미룬다. 치던 글이 다른 창에 들어가면 안 된다 */
  const waitUntilFree = async (signal) => {
    const limit = Date.now() + 20_000;
    while (Date.now() < limit && !signal?.aborted) {
      const before = screen.getCursorScreenPoint();
      await sleep(350);
      const after = screen.getCursorScreenPoint();
      if (before.x === after.x && before.y === after.y && hands.idle() > 3000) return true;
    }
    return false;
  };
  /** 앞으로 나서는 동안 이 창이 다른 창의 단추를 가리지 않게 마우스를 통과시킨다 */
  let fronting = false;
  let hot = false;
  let cooling = null;
  let dragTimer = null;
  const applyMouse = () => {
    if (!panel || panel.isDestroyed()) return;
    // forward: 지나가는 움직임은 알려 준다 (알약 위로 오면 다시 잡기 위해)
    // 끌어 옮기는 동안에는 통과시키지 않는다. 통과시키면 단추를 뗐다는 신호가 뒤의 창으로 가서 끌기가 끝나지 않는다
    if (!dragTimer && (fronting || !hot)) panel.setIgnoreMouseEvents(true, { forward: true });
    else panel.setIgnoreMouseEvents(false);
  };
  const onFront = (active) => {
    fronting = active;
    hands.own();
    applyMouse();
  };
  const cursors = createCursors({ BrowserWindow, screen, enabled: () => settings.get("cursors") && !locked });
  const ownPids = () => [process.pid, hand.pid(), ...app.getAppMetrics().map((item) => item.pid)].filter(Boolean);
  /** 켜져 있는 프로그램이면 사용자가 두 번 누른 것처럼 연다. 꺼져 있으면 null (손이 뒤에서 연다) */
  const reopen = async (file) => {
    const list = await new Promise((done) => execFile(path.join(process.env.SystemRoot || "C:/Windows", "System32/tasklist.exe"), ["/FI", `IMAGENAME eq ${path.basename(file)}`, "/FO", "CSV", "/NH"], { windowsHide: true }, (error, text) => done(error ? "" : text)));
    return list.toLowerCase().includes(`"${path.basename(file).toLowerCase()}"`) ? { problem: await shell.openPath(file) } : null;
  };

  let used = []; // 지금 부탁에서 AI가 읽은 위키 쪽 (답 아래에 보여 준다)
  const newDesk = () => createDesk({ hand, readClipboard: () => clipboard.readText(), keepClipboard: () => keepClipboard(clipboard, ClipboardItem), reopen, openFolder: (folder) => shell.openPath(folder), free: () => settings.get("agentFree"), hints: hints(), logins, places, apps: family, skills, past: { search: (options) => past.search({ ...options, sessionOnly: !settings.get("remember") }) }, wiki: { on: () => settings.get("remember"), index: wiki.index, read: (title) => {
    const text = wiki.read(title);
    if (text !== null && !used.includes(title)) used.push(title);
    return text;
  } }, ask, ownPids, waitUntilFree, isAway, browserFile, onFront, onStep: setStep, onAct: (act) => {
    if (state.guest && act.label) setStep(act.label);
    return cursors.act(act);
  }, log: log.add, limit: () => (!state.guest && settings.get("ai") === "local" ? 8000 : 14000), sees: () => state.guest || settings.get("ai") !== "local" || state.local.sees !== false });

  let runAi = ""; // 일하는 동안에는 설정에서 AI를 바꿔도 시작한 AI로 끝낸다
  const createConversation = (options) => {
    const ai = directAi(runAi || settings.get("ai"));
    if (!ai) throw new AIError("이 일은 ChatGPT·Claude API 키·내 컴퓨터 AI 중 하나를 연결해야 할 수 있어요.", "SIGNED_OUT");
    if (ai === "claude") return claude.createConversation({ ...options, model: () => settings.get("claudeModel") });
    if (ai === "local") return local.createConversation({ ...options, model: () => state.local.model });
    return chatgpt.createConversation({ ...options, model: chatgptModel });
  };
  // 답은 꾸밈 없는 글로 보여 준다: 링크는 이름만, 별표는 뺀다
  const plain = (text) => text.replace(/!?\[([^\]]+)\]\([^)\s]*\)?/g, "$1").replace(/\*\*/g, "");
  const THINKING = "생각하고 있어요";
  let warming = null;
  let reply = null;
  let raw = "";
  const desk = newDesk();
  const agent = createAgent({
    desk,
    createConversation,
    // 로컬 AI는 한 번에 읽는 길이가 짧아 함께 주는 글을 줄인다
    recall: (request) => {
      const small = settings.get("ai") === "local";
      return { history: past.recent({ sessionOnly: !settings.get("remember"), topic: state.topic, ...(small ? { budget: 6000 } : {}) }), index: settings.get("remember") ? wiki.index(small ? 1500 : undefined) : "", pages: settings.get("remember") ? wiki.matching(request) : "", skills: skills.index(), skill: small ? skills.fitting(request) : "" };
    },
    onEvent: (event) => {
      if (event.type === "heard") {
        // 일하는 동안 더 한 말을 AI가 읽었다
        state.run?.steps.push("더 적으신 말을 읽고 이어서 해요");
        push();
      } else if (event.type === "thinking") {
        reply = null;
        setStep(THINKING);
        clearTimeout(warming);
        // 로컬 AI는 처음 켤 때나 다른 모델이 메모리를 쥐고 있을 때 오래 걸린다. 멈춘 것이 아니라고 알린다
        if (settings.get("ai") === "local") warming = setTimeout(() => state.busy && !reply && state.step === THINKING && setStep("아직 생각하고 있어요. 이 컴퓨터의 AI는 처음에 몇 분 걸릴 수 있어요"), 12_000);
      } else if (event.type === "delta") {
        if (!reply) {
          reply = { id: (lastMessage += 1), role: "ai", text: "" };
          raw = "";
          addMessage(state.messages, reply); // 스트리밍 답도 줄 수 제한을 지킨다 (안 그러면 한 주제를 이어 갈수록 화면이 끝없이 커진다)
        }
        raw += event.text;
        reply.text = plain(raw);
        reply.md = raw;
        push();
      } else if (event.type === "redo") {
        // 해 보지도 않고 못 한다고 한 답은 지우고 다시 시킨다
        state.messages = state.messages.filter((message) => message !== reply);
        reply = null;
        push();
      } else if (event.type === "done") {
        if (reply) Object.assign(reply, { text: plain(event.text), md: event.text });
        else say("ai", plain(event.text), { md: event.text });
      }
    },
  });

  // ── 기억 ──
  const refreshSkills = (message = "") => {
    state.skills = skillBox.list().map(({ name, description }) => ({ name, description, on: !skillsOff().includes(name) }));
    state.skillMessage = message;
    push();
  };
  const refreshJobs = () => {
    state.settings = settings.all();
    const { jobsMine, jobsPicked, jobsAuto, remember: on } = state.settings;
    state.jobs = chooseJobs({ mine: jobsMine, picked: on ? jobsPicked : "", auto: jobsAuto });
  };
  refreshJobs();
  refreshSkills();
  const refreshMemory = (message) => {
    Object.assign(state.memory, { turns: past.count(), pages: wiki.count() }, message === undefined ? {} : { message });
    push();
  };
  const remember = (user, ai, extra = {}) => {
    try {
      past.add({ user, ai, files: family.takeFresh(), ...extra }, { save: settings.get("remember") });
      state.topicsRev += 1;
      if (settings.get("remember") && !settings.get("told")) {
        settings.set({ told: true });
        say("note", "부탁과 답은 이 컴퓨터에 기억해 두고 다음 부탁 때 참고해요. 위의 시계 단추에서 보고 지울 수 있고, 설정에서 끌 수 있어요.", { onPhone: "부탁과 답은 컴퓨터에 기억해 두고 다음 부탁 때 참고해요. 컴퓨터의 weniv mallo에서 보고 지우거나 끌 수 있어요. 이 휴대폰에는 남지 않아요." });
      }
      refreshMemory();
      planTidy(/기억해|기억 해|잊지 마/.test(user));
    } catch (error) {
      log.add({ type: "memory-error", message: error.code || "ERROR" });
    }
  };
  let tidying = null;
  let tidyTimer = null;
  /** 위키는 지금 고른 AI가 쓴다. Codex·Claude Code에는 도구를 주지 않고 글로만 묻는다 (다른 AI로 몰래 보내지 않는다) */
  const wikiConversation = () => {
    const ai = settings.get("ai");
    if (!AGENTS.has(ai)) return createConversation;
    return createTextConversations({
      run: ({ text, instructions, signal }) => {
        const cwd = path.join(USER_DATA, "wiki-desk"); // 빈 폴더에서 켜서 사용자의 파일이 딸려 가지 않게 한다
        fs.mkdirSync(cwd, { recursive: true });
        return ENGINES[ai].run({ text, instructions, signal, cwd, bare: true, model: settings.get(ai === "codex" ? "codexModel" : "claudeCodeModel") || (ai === "claudeCode" ? "sonnet" : ""), ask: async () => false });
      },
    });
  };

  // ── 업무 폴더로 위키 만들기 ──
  const workFile = path.join(USER_DATA, "work-wiki.json");
  /** 전에 읽은 문서. 폴더를 바꾸면 새로 시작한다 */
  const workSeen = () => {
    try {
      const saved = JSON.parse(fs.readFileSync(workFile, "utf8"));
      return saved.folder === settings.get("workFolder") && saved.files && typeof saved.files === "object" ? saved : { files: {} };
    } catch {
      return { files: {} };
    }
  };
  /** 그래프에 점으로 그릴 문서의 자리 (옛 판에서 만든 것은 읽은 문서만 안다) */
  const workDocs = () => {
    const { docs, files } = workSeen();
    return (Array.isArray(docs) ? docs : Object.keys(files)).filter((rel) => typeof rel === "string");
  };
  const drawWork = (changes = {}) => {
    const { left = 0, at = 0, files } = workSeen();
    state.work = { running: false, step: "", done: 0, total: 0, message: "", ...state.work, folder: settings.get("workFolder"), left, at, read: Object.keys(files).length, ...changes };
    push();
  };
  drawWork();
  const chooseWorkFolder = async (from) => {
    const { filePaths, canceled } = await dialog.showOpenDialog(from && !from.isDestroyed() ? from : panel, { title: "평소 일하는 폴더 고르기", buttonLabel: "이 폴더로 하기", defaultPath: settings.get("workFolder") || app.getPath("documents"), properties: ["openDirectory"] });
    if (canceled || !filePaths[0]) return false;
    const verdict = judgeFolder(realOf(filePaths[0]), { userHome: app.getPath("home"), free: true });
    if (verdict.verdict !== "allow") {
      drawWork({ message: verdict.verdict === "deny" ? "이 컴퓨터에서 드라이브 글자(C:, D: 등)로 열리는 폴더를 골라 주세요." : verdict.reason });
      return false;
    }
    settings.set({ workFolder: filePaths[0] });
    state.settings = settings.all();
    drawWork({ message: "" });
    return true;
  };
  const makeWorkWiki = async (from) => {
    if (tidying) return;
    if (!settings.get("remember")) return drawWork({ message: "설정에서 '지난 대화를 기억하기'를 켜면 만들 수 있어요." });
    if (!state[settings.get("ai")].connected) return drawWork({ message: "먼저 AI를 연결해 주세요." });
    if (!settings.get("workFolder") && !(await chooseWorkFolder(from))) return;
    if (tidying) return; // 폴더를 고르는 사이에 다른 정리가 시작됐다
    const root = settings.get("workFolder");
    if (!fs.existsSync(root)) return drawWork({ message: "그 폴더가 없어요. 폴더를 다시 골라 주세요." });
    const stopWork = new AbortController();
    tidying = stopWork;
    const docs = createDocReader();
    const started = Date.now();
    drawWork({ running: true, message: "", step: "폴더를 훑어보고 있어요", done: 0, total: 0 });
    try {
      const result = await buildWorkWiki({
        root, wiki, read: docs.read, seen: workSeen().files, small: settings.get("ai") === "local", signal: stopWork.signal,
        createConversation: wikiConversation(),
        onStep: ({ text, done = 0, total = 0 }) => drawWork({ step: text, done, total }),
      });
      writeAtomic(workFile, JSON.stringify({ folder: root, at: Date.now(), left: result.left, files: result.seen, docs: result.docs }));
      log.add({ type: "work-wiki", read: result.read, pages: result.pages.length, total: result.total, seconds: Math.round((Date.now() - started) / 1000) });
      drawWork({ message: result.read ? `문서 ${result.read}개를 읽고 위키 ${result.pages.length}쪽을 적었어요.` : "새로 생겼거나 바뀐 문서가 없어요." });
    } catch (error) {
      log.add({ type: "work-wiki-failed", code: error.code || "ERROR" });
      drawWork({ message: stopWork.signal.aborted ? "멈췄어요. 다시 누르면 처음부터 해요." : `위키를 만들지 못했어요: ${error.message}` });
    } finally {
      docs.close();
      tidying = null;
      drawWork({ running: false, step: "", done: 0, total: 0 });
      refreshMemory();
    }
  };
  const tidy = async ({ force = false } = {}) => {
    const small = settings.get("ai") === "local"; // 로컬 AI는 한 번에 읽는 길이가 짧다
    const turns = past.after(settings.get("tidied")).slice(0, small ? 12 : 60);
    if (tidying || !settings.get("remember")) return;
    if (!turns.length) {
      if (force) refreshMemory("새로 정리할 대화가 없어요.");
      return;
    }
    if (!state[settings.get("ai")].connected) {
      if (force) refreshMemory("먼저 AI를 연결해 주세요.");
      return;
    }
    const stopTidy = new AbortController();
    tidying = stopTidy;
    state.memory.tidying = true;
    refreshMemory("");
    try {
      const pages = await tidyWiki({ wiki, turns, requests: past.requests().slice(small ? -50 : 0), onJobs: (jobsPicked) => settings.set({ jobsPicked }), createConversation: wikiConversation(), signal: stopTidy.signal });
      settings.set({ tidied: turns[turns.length - 1].id });
      refreshJobs();
      state.memory.message = pages.length ? `정리했어요: ${pages.join(", ")}` : "새로 적을 것이 없었어요.";
      log.add({ type: "tidy", turns: turns.length, pages: pages.length });
    } catch (error) {
      state.memory.message = stopTidy.signal.aborted ? "" : `정리하지 못했어요: ${error.message}`;
      log.add({ type: "tidy-failed", code: error.code || "ERROR" });
    } finally {
      tidying = null;
      state.memory.tidying = false;
      refreshMemory();
    }
  };
  /** 부탁이 쌓이면 쉬는 동안 정리한다. 기억해 달라고 했으면 곧 한다 */
  const planTidy = (soon) => {
    clearTimeout(tidyTimer);
    if (!settings.get("remember") || (!soon && past.after(settings.get("tidied")).length < TIDY_EVERY)) return;
    tidyTimer = setTimeout(() => (state.busy || state.guest ? planTidy(soon) : void tidy()), soon ? 20_000 : 120_000);
  };

  let stopper = null;
  // 받는 곳이 없는 오류는 오류 창 대신 한 일 기록에 남기고, 일하던 중이면 그 일을 멈춰 쉬운 말로 알린다. 앱은 계속 켜 둔다
  let faulted = false;
  installCrashGuard({
    log,
    onFault: () => {
      if (!state.busy || !stopper || stopper.signal.aborted) return;
      faulted = true;
      stopper.abort();
    },
  });
  const stop = () => {
    stopper?.abort();
    // 도구와 도구 사이에 멈추면 다음 도구부터 거절한다
    if (state.guest && !stopper) {
      guest.blockedUntil = Date.now() + 60_000;
      guestDone("stopped");
    }
    dropAsks();
    hand.stop();
  };

  let lastTopic = 0;
  const newTopic = () => (lastTopic = Math.max(Date.now(), lastTopic + 1));
  /** 한 주제의 지난 대화를 위젯의 말풍선으로 */
  const messagesOf = (topic) =>
    past.topic(topic).slice(-20).flatMap((turn) => [
      { id: (lastMessage += 1), role: "user", text: turn.user },
      { id: (lastMessage += 1), role: "ai", text: plain(turn.ai), md: turn.ai },
    ]);
  /** 다른 주제로 옮긴다. 위젯도 그 주제의 대화를 보여 준다 */
  const enter = (topic) => {
    if (topic === state.topic) return;
    state.topic = topic;
    state.messages = messagesOf(topic);
  };
  const laterImages = new Map(); // 차례를 기다리는 부탁의 그림 (화면에 보내는 state에는 넣지 않는다)

  /** "유튜브 열어 줘"처럼 뜻이 하나뿐인 부탁은 AI를 거치지 않고 바로 한다. 안 되면 null을 돌려 AI에게 맡긴다 */
  const quickRun = async (text, images) => {
    const quick = images.length ? null : quickOf(text);
    if (!quick) return null;
    const hands = newDesk();
    hands.begin(stopper.signal, text);
    const result = await hands.call(quick.tool, quick.args);
    if (!isDone(result)) return null;
    log.add({ type: "quick", tool: quick.tool });
    say("ai", quick.say, { md: quick.say });
    return { text: quick.say, steps: 1 };
  };

  const run = async (request, from = {}) => {
    const text = String(request || "").trim().slice(0, 4000);
    if (!text) return;
    if (state.busy) {
      say("note", "지금 하는 일이 끝나면 다시 부탁해 주세요. 멈추려면 멈추기를 누르세요.");
      return;
    }
    const topic = Number(from.topic) || state.topic || newTopic();
    enter(topic);
    const images = Array.isArray(from.images) ? from.images.slice(0, 6) : [];
    // 기억하기를 켰으면 그림도 대화와 함께 잠가 둔다
    const imageNames = settings.get("remember") ? images.map((image) => { try { return past.saveImage(image); } catch { return null; } }).filter(Boolean) : []; // 디스크가 가득 차 그림을 못 잠가도 부탁은 한다
    state.run = { topic, text, spoken: from.spoken === true, notes: [], pending: [], steps: [], images: imageNames, count: images.length, at: Date.now() };
    // 어디서 시킨 부탁인지. 대화 창에서 시킨 것은 위젯을 펴거나 접지 않는다
    state.via = from.via || (from.phone ? "phone" : "widget");
    state.topicsRev += 1;
    say("user", text, { ...(from.phone ? { phone: true, rid: from.rid } : {}), ...(images.length ? { images: images.length } : {}) });
    // 로컬 AI 프로그램은 부탁하는 사이에 켜지거나 꺼질 수 있다
    if (settings.get("ai") === "local") {
      state.busy = true; // 찾는 사이에 다른 부탁이 들어오지 않게
      stopper = new AbortController();
      const { signal } = stopper;
      await findLocal();
      state.busy = false;
      stopper = null;
      if (signal.aborted) {
        say("note", "멈췄어요.");
        state.run = null;
        state.topicsRev += 1;
        nextFromPhone();
        return;
      }
    }
    if (!provider().connected) {
      say("error", { claude: state.apps.desktop || state.apps.code ? "Claude 앱(Desktop·Code)에서 부탁해 주세요. 이 창에서 바로 쓰려면 Claude Code로 연결하거나 Claude API 키를 넣어 주세요." : "Claude Code로 연결하거나 Claude API 키를 넣어 주세요.", local: "이 컴퓨터의 AI 프로그램(Ollama·LM Studio)을 먼저 켜 주세요.", codex: "Codex에 먼저 로그인해 주세요.", claudeCode: "Claude Code에 먼저 로그인해 주세요." }[settings.get("ai")] || "먼저 ChatGPT에 연결해 주세요.");
      state.run = null;
      state.topicsRev += 1;
      push();
      nextFromPhone();
      return;
    }
    state.busy = true;
    // Claude 앱이 하던 일은 여기서 마무리한다 (나중에 뒷정리가 이 부탁의 표시를 지우지 않게)
    if (state.guestRun || state.guest) guestDone();
    runAi = settings.get("ai");
    byPhone = from.phone === true;
    stopper = new AbortController();
    setTrayMenu();
    // 휴대폰에서 부탁한 일도 이 컴퓨터 앞에 있는 사람이 보고 멈출 수 있어야 한다
    if (byPhone) showPanel({ focus: false });
    push();
    family.takeFresh();
    used = [];
    log.add({ type: "request", length: text.length, ai: settings.get("ai"), phone: byPhone });
    try {
      const result = await quickRun(text, images) || (AGENTS.has(runAi) ? await agentRun(text, { images, topic }) : await agent.run(text, stopper.signal, { images, inbox: () => state.run.pending.splice(0) }));
      const answer = state.messages.findLast((message) => message.role === "ai");
      if (answer && used.length) answer.wiki = [...used];
      if (settings.get("handsFree") && !byPhone) ears.finished(result.text);
      else if (settings.get("speak")) panel?.webContents.send("speak", result.text);
      remember(said(text), result.text, turnOf("done"));
      log.add({ type: "done", steps: result.steps });
    } catch (error) {
      if (faulted) say("error", "문제가 생겨 멈췄어요. 다시 한 번 부탁해 주세요.");
      else if (stopper.signal.aborted || error.code === "STOPPED") say("note", "멈췄어요.");
      else {
        if (settings.get("handsFree") && !byPhone) ears.finished(error.message);
        say("error", error.message, error.manageUrl ? { link: "usage", linkText: "사용량 관리" } : {});
        if (error.code === "SIGNED_OUT") {
          refreshAccounts();
          if (AGENTS.has(runAi)) void refreshAgent(runAi);
        }
      }
      const stopped = stopper.signal.aborted || error.code === "STOPPED";
      remember(said(text), stopped ? "(사용자가 중간에 멈췄다)" : `(문제가 생겨 끝내지 못했다: ${String(error.message || "").replace(/^(?:Claude Code|Codex)가 끝내지 못했어요\.\s*/, "").slice(0, 160)})`, turnOf(stopped ? "stopped" : "failed"));
      log.add(stopper.signal.aborted ? { type: "stopped" } : { type: "failed", code: error.code || "ERROR" });
    } finally {
      faulted = false;
      reply = null;
      stopper = null;
      state.run = null;
      dropAsks(); // Codex·Claude Code가 먼저 끝났는데 묻던 것이 남아 다음 부탁의 물음을 막지 않게
      state.topicsRev += 1;
      runAi = "";
      byPhone = false;
      state.busy = false;
      cursors.finish();
      setTrayMenu();
      setStep("");
      nextFromPhone();
    }
  };

  // ── Codex·Claude Code에 부탁을 넘기기 ──
  /** 부탁마다 새로 만드는 표시. 그 부탁으로 켠 weniv mallo 도구 연결만 이 부탁의 손을 쓴다 */
  let external = null; // { token, desk, begun, request }
  const workFolder = () => {
    const folder = path.join(app.getPath("documents"), "weniv mallo");
    fs.mkdirSync(folder, { recursive: true });
    return folder;
  };
  const AGENT_HINT = (index, skillList) => `너는 weniv mallo 창에서 사용자의 부탁을 받는다. 사용자는 개발자가 아닐 수 있다.
- 파일·폴더를 만들고 읽고 지우고 옮기는 일은 먼저 명령이나 파일 도구로 한다. 폴더 이름이 '문서'여도 파일 탐색기 화면을 누르지 않는다. 화면을 보고 누르는 weniv-mallo 도구는 사용자가 화면의 프로그램(카카오톡, 브라우저, 메일, 메모장 등)을 쓰라고 했거나 다른 길이 없을 때만 쓴다.
- 파일이나 폴더를 열어 보여 달라고 하면 weniv-mallo의 open_file로 기본 프로그램에서 연다. 열거나 보기만 하는 일에 앱을 설치하지 않는다.
- 그런 화면 일은 weniv-mallo 도구로 한다. 먼저 look으로 화면을 읽는다.
- 한글 문서(hwpx)·엑셀·PDF는 weniv-mallo의 app_tools로 쓰는 법을 읽고 use_app으로 만든다.
- 새로 만드는 파일은 따로 말이 없으면 이 폴더(문서\\weniv mallo)에 둔다.
- 보내기·지우기·결제처럼 되돌리기 어려운 일은 weniv-mallo가 사용자에게 묻는다. 거절하면 다른 방법을 찾지 말고 멈춘다.
- 파일을 지우거나 이 폴더 밖의 파일을 고치는 일은 사용자가 그렇게 부탁했을 때만 한다.
- 허락을 구하려고 멈추지 않는다. "진행할까요?"라고 묻지 말고 시킨 일을 끝까지 한다. 고를 것이 있으면 가장 알맞은 쪽으로 정해서 하고, 무엇으로 정했는지 답에 적는다. 잘못하면 되돌리기 어렵고 찾아봐도 정할 수 없을 때만 묻는다.
- 일을 마치면 한 일과 결과만 말하고 끝낸다. "더 도와드릴까요?"처럼 되묻는 말을 붙이지 않는다.
- 답은 사용자의 말과 같은 언어로, 짧고 쉬운 말로 한다. 코드와 명령은 꼭 필요할 때만 보인다.${index ? `\n[위키 목차. 사용자에 대해 적어 둔 메모다. 필요하면 weniv-mallo의 read_wiki로 읽는다]\n${index}` : ""}${skillList ? `\n[스킬 목록. 부탁이 걸리면 weniv-mallo의 read_skill로 읽고 그대로 따른다]\n${skillList}` : ""}`;
  const agentRun = async (request, { images = [], topic }) => {
    const ai = runAi;
    const engine = ENGINES[ai];
    const before = past.topic(topic);
    const session = [...before].reverse().find((turn) => turn.via === ai && turn.thread)?.thread || "";
    // 이어 갈 대화가 없으면(다른 AI로 하던 주제거나, 이어 가던 대화가 사라졌으면) 앞 대화를 짧게 붙여 새로 시작한다
    const clipText = (value, size) => String(value || "").replace(/\s+/g, " ").slice(0, size);
    const withPast = before.length ? `[이 주제의 앞 대화]\n${before.slice(-4).map((turn) => `사용자: ${clipText(turn.user, 400)}\nAI: ${clipText(turn.ai, 600)}`).join("\n")}\n\n[이번 부탁]\n${request}` : request;
    const token = crypto.randomBytes(12).toString("hex");
    const wish = wishOf(request, before.at(-1)); // '응'만 답했으면 앞의 부탁과 이어서 본다
    external = { token, desk: newDesk(), begun: false, request: wish, joined: wish !== request, line: Promise.resolve() };
    const entry = connectionEntry();
    // 일이 오래 걸려도 새 단계 글이 없으면 멈춘 것처럼 보이지 않게 기다리는 중이라고 알린다
    const ticker = setInterval(() => {
      const seconds = Math.round((Date.now() - stepAt) / 1000);
      if (state.busy && !state.ask && seconds >= 15) {
        state.step = waitingStep(seconds);
        push();
      }
    }, 5000);
    const attempt = (given, more = "") =>
      engine.run({
        text: more || (given ? request : withPast),
        images: more ? [] : images,
        session: given,
        model: settings.get(ai === "codex" ? "codexModel" : "claudeCodeModel"),
        cwd: workFolder(),
        mcp: { ...entry, args: [...entry.args, "--run", token] },
        instructions: AGENT_HINT(settings.get("remember") ? wiki.index(3000) : "", skills.index()),
        free: settings.get("agentFree"),
        signal: stopper.signal,
        onStep: setStep,
        // 사용자가 이름을 대고 지워 달라고 한 파일이면 다시 묻지 않는다
        ask: ({ files, ...question }) => (settings.get("agentFree") && wish === request && isOrderedDelete({ kind: question.kind, files }, wish) ? Promise.resolve(true) : ask(question)),
      });
    try {
      let result;
      try {
        result = await attempt(session);
      } catch (error) {
        // 저장해 둔 대화가 사라졌다 (Claude Code는 오래된 대화를 지운다). 옛 번호는 버리고 앞 대화를 붙여 새로 시작한다
        if (error.code !== "NO_SESSION" || !session) throw error;
        result = await attempt("");
      }
      // 하다 말고 "진행할까요?"로 끝냈으면 같은 대화에서 이어서 하게 한다
      for (let i = 0; i < MAX_PUSH && result.session && !result.lost && !state.run?.refused && !stopper.signal.aborted && isUnfinished(result.text, wish); i += 1) {
        log.add({ type: "push" });
        setStep("남은 일을 이어서 하고 있어요");
        try {
          result = await attempt(result.session, PUSH);
        } catch (error) {
          if (stopper.signal.aborted || error.code === "STOPPED") throw error;
          break; // 이어서 하지 못했으면 앞의 답을 그대로 보인다
        }
      }
      result = { ...result, text: withoutOffer(result.text) };
      if (state.run) state.run.thread = result.session;
      say("ai", plain(result.text), { md: result.text });
      // 일하는 중 더 적은 말을 Claude Code가 읽지 못한 채 끝났으면 다음 부탁으로 넘긴다
      if (result.lost > 0 && state.run) for (const words of state.run.notes.slice(-result.lost)) deferNote(words, state.run);
      return { text: result.text, steps: state.run?.steps.length || 0 };
    } catch (error) {
      // 멈추거나 실패해도 이어 갈 대화 번호는 남긴다 (다음 부탁이 하던 일을 기억하게)
      if (error.session && error.code !== "NO_SESSION" && state.run) state.run.thread = error.session;
      throw error;
    } finally {
      clearInterval(ticker);
      external = null;
    }
  };

  /** 기억할 부탁: 일하는 동안 더 한 말도 붙인다 */
  const said = (text) => (state.run?.notes.length ? `${text}\n(일하는 동안 더 한 말) ${state.run.notes.join(" / ")}` : text);
  const turnOf = (end) => ({ topic: state.run?.topic, steps: state.run?.steps || [], images: state.run?.images || [], end, via: runAi, thread: state.run?.thread || "" });

  // ── 대화 창에서 적은 말 ──
  /** 일하는 중 더 적은 말이 하던 일에 들어가지 못했다: 같은 주제의 다음 부탁으로 넘긴다 */
  const deferNote = (words, from) => {
    if (!from || !words) return;
    from.notes = from.notes.filter((note) => note !== words); // 새 부탁으로 하니 이번 기록에는 적지 않는다
    const key = newTopic();
    state.later.push({ key, topic: from.topic, text: words, at: Date.now(), count: 0 });
    say("note", "하던 일에 넣지 못해서, 이 일이 끝나면 이어서 할게요.");
    state.topicsRev += 1;
    push();
    nextFromPhone();
  };
  /** 같은 주제를 하는 중이면 하던 일에 넣고, 아니면 차례를 기다린다 */
  const talkSend = ({ text, topic, images } = {}) => {
    const words = String(text || "").trim().slice(0, 4000);
    const pictures = (Array.isArray(images) ? images : []).filter((image) => image && /^image\/(png|jpeg|webp|gif)$/.test(image.mime) && typeof image.data === "string" && image.data.length < 8_000_000).slice(0, 6);
    if (!words) return { how: "empty" };
    const id = Number(topic) || newTopic();
    if (state.run && !state.guest && id === state.run.topic && !pictures.length) {
      say("user", words, { note: true });
      state.run.notes.push(words);
      // Codex·Claude Code에는 바로 넣는다. weniv mallo가 직접 묻는 AI는 다음 단계 전에 읽는다
      if (AGENTS.has(runAi)) {
        // 넣지 못하면(일이 막 끝났거나 거절) 다음 부탁으로 넘겨 말이 사라지지 않게 한다
        const current = state.run;
        Promise.resolve(ENGINES[runAi].note(words)).then((ok) => ok || deferNote(words, current), () => deferNote(words, current));
      } else state.run.pending.push(words);
      state.run.steps.push(`› ${words.replace(/\s+/g, " ").slice(0, 150)}`); // 기록에서 한 일 사이에 보인다
      push();
      return { topic: id, how: "note" };
    }
    if (state.busy || state.guest) {
      const key = newTopic();
      state.later.push({ key, topic: id, text: words, at: Date.now(), count: pictures.length });
      if (pictures.length) laterImages.set(key, pictures);
      state.topicsRev += 1;
      push();
      return { topic: id, how: "later" };
    }
    void run(words, { topic: id, images: pictures, via: "talk" });
    return { topic: id, how: "run" };
  };

  const GUEST_TITLE = "Claude 앱에서 맡긴 일";
  const titleFrom = (text) => String(text || "").replace(/\s+/g, " ").trim().slice(0, 40);
  /** 대화 창의 주제 목록: 저장한 주제에 지금 하는 일과 차례를 기다리는 일의 상태를 붙인다 */
  const topicList = (query, count = 150) => {
    const { topics, more } = past.topics({ query, count: Math.min(5000, Math.max(150, Math.floor(Number(count)) || 150)) });
    const live = (id) => (state.run?.topic === id ? (state.ask ? "asking" : "running") : state.guestRun?.topic === id ? "running" : state.later.some((item) => item.topic === id) ? "queued" : "");
    const viaOf = (id, saved) => (state.run?.topic === id ? runAi || settings.get("ai") : saved || "");
    const list = topics.map((topic) => ({ ...topic, state: live(topic.id) || topic.end, via: viaOf(topic.id, topic.via) }));
    const known = new Set(list.map((topic) => topic.id));
    const fresh = [];
    // 아직 저장한 대화가 없는 주제 (처음 부탁을 하고 있거나 차례를 기다린다)
    if (!query) {
      for (const item of [...(state.run ? [state.run] : []), ...(state.guestRun ? [{ ...state.guestRun, text: GUEST_TITLE }] : []), ...state.later]) {
        if (known.has(item.topic)) continue;
        known.add(item.topic);
        const via = item === state.run ? runAi || settings.get("ai") : item.topic === state.guestRun?.topic ? "desktop" : settings.get("ai");
        fresh.push({ id: item.topic, title: past.titleOf(item.topic) || titleFrom(item.text), at: item.at, count: 0, last: titleFrom(item.text), files: [], state: live(item.topic), via });
      }
    }
    return { topics: [...fresh, ...list], more, current: state.topic };
  };

  // ── 휴대폰에서 쓰기 ──
  // 컴퓨터가 꺼져 있는 동안 온 부탁이 여럿일 수 있어 하나씩 차례로 한다
  let fromPhone = [];
  const nextFromPhone = () => {
    if (state.busy || state.guest) return;
    if (fromPhone.length) {
      const { text, rid } = fromPhone.shift();
      void run(text, { phone: true, rid });
      return;
    }
    // 대화 창에서 차례를 기다리던 부탁
    const next = state.later.shift();
    if (!next) return;
    const images = laterImages.get(next.key) || [];
    laterImages.delete(next.key);
    void run(next.text, { topic: next.topic, images, via: "talk" });
  };
  const newChat = () => {
    if (state.busy) return;
    past.begin();
    state.topic = 0;
    state.messages = [];
    push();
  };
  phone = createPhone({
    ...net.phoneRelay({ packaged: app.isPackaged, local: process.env.MALLO_RELAY }),
    hostName: os.hostname(),
    load: () => secrets.get("phone"),
    save: (value) => secrets.set("phone", value),
    view: () => {
      return {
        messages: state.messages.map((message) => (message.onPhone ? { ...message, text: message.onPhone } : message)),
        step: state.step,
        busy: state.busy,
        ask: state.ask,
        waiting: fromPhone.map(({ rid, text }) => ({ rid, text })),
        locked,
        jobs: state.jobs.filter(Boolean),
        ai: provider().connected ? PROVIDER_NAMES[settings.get("ai")] : "",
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
      answer: (id, allowed) => answerAsk?.(id, allowed, "phone"),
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
  const guest = { desk: null, last: 0, blockedUntil: 0, timer: null, used: new Set(), topic: 0, endedAt: 0 };
  /** 보기만 하는 도구. 이것만 쓴 일은 기록을 남기지 않는다 */
  const LOOK_ONLY = new Set(["list_windows", "look", "read_wiki", "read_skill", "find_past", "app_tools", "wait"]);
  /** 한 일 줄('메모장 창을 읽고 있어요' 등)에서 프로그램·창 이름만 뽑는다 */
  const guestLabels = (steps) => {
    const names = [];
    for (const step of steps) {
      const name = /^(.+?) 창을 읽고 있어요$/.exec(step)?.[1] || /^(.+?) 여는 중이에요$/.exec(step)?.[1] || /^(.+?)에 (?:글을 넣고|로그인하고|파일을 붙이고) 있어요$/.exec(step)?.[1];
      if (name && !names.includes(name)) names.push(name);
    }
    return names.slice(0, 2).join("·");
  };
  const clock = (at) => `${String(new Date(at).getHours()).padStart(2, "0")}:${String(new Date(at).getMinutes()).padStart(2, "0")}`;
  /** Claude 앱은 끝났다고 알려 주지 않는다. 한동안 다음 도구가 없으면 끝난 것으로 본다. end: "done" | "stopped" */
  const guestDone = (end = "done") => {
    clearTimeout(guest.timer);
    state.guest = false;
    setStep("");
    cursors.finish();
    // 대화 창에 'Claude 앱에서 맡긴 일'로 남긴다. 부탁과 답은 Claude 앱 안에만 있어 mallo가 한 일만 적는다
    const done = state.guestRun;
    state.guestRun = null;
    guest.endedAt = Date.now();
    const lookedOnly = [...guest.used].every((tool) => LOOK_ONLY.has(tool));
    // 보기만 한 일은 기록하지 않는다 (멈춘 일은 남긴다)
    if (done?.steps.length && (end === "stopped" || !lookedOnly)) {
      const labels = guestLabels(done.steps);
      const title = `Claude 앱 · ${labels || "화면 살펴보기"} ${clock(done.at)}`.slice(0, 60);
      remember(title, end === "stopped" ? "Claude 앱이 맡긴 일을 사용자가 멈췄어요." : "Claude 앱이 맡긴 일을 했어요. 부탁과 Claude의 답은 Claude 앱에서 볼 수 있어요.", { topic: done.topic, steps: done.steps, end, via: "desktop" });
    }
    guest.used = new Set();
    state.topicsRev += 1;
    push();
  };
  const bridge = startBridge({
    userDataDir: USER_DATA,
    version: app.getVersion(),
    onError: (error) => log.add({ type: "bridge-error", message: error.message }),
    handlers: {
      ping: async () => ({ version: app.getVersion() }),
      tool: async ({ tool, args, run: tag }) => {
        // Codex·Claude Code에 넘긴 부탁이 부른 것: 그 부탁의 손으로 하고 기록에 남긴다
        if (tag) {
          if (!external || tag !== external.token) return { text: "이 부탁은 이미 끝났어요. 더 하지 마세요.", error: true };
          if (stopper?.signal.aborted) return { text: "사용자가 멈췄어요. 더 하지 말고 끝내세요.", error: true };
          if (!external.begun) {
            external.begun = true;
            external.desk.begin(stopper?.signal, external.request, { joined: external.joined });
          } else external.desk.resume(stopper?.signal);
          // Codex·Claude Code는 도구를 한꺼번에 여러 개 부르기도 한다. 손은 하나라 차례로 한다
          const job = external;
          const turn = job.line.then(async () => {
            if (external !== job) return { text: "이 부탁은 이미 끝났어요. 더 하지 마세요.", error: true };
            if (stopper?.signal.aborted) return { text: "사용자가 멈췄어요. 더 하지 말고 끝내세요.", error: true };
            try {
              return await job.desk.call(tool, args);
            } catch (error) {
              if (error.code === "STOPPED") return { text: "사용자가 멈췄어요. 더 하지 말고 끝내세요.", error: true };
              throw error;
            }
          });
          job.line = turn.catch(() => {});
          return turn;
        }
        // 다른 부탁을 하는 중이면 차례를 잠깐 기다린다 (Claude가 바로 다시 해 보게 하지 않는다)
        for (let waited = 0; state.busy && waited < 30_000; waited += 300) await sleep(300);
        if (state.busy) return { text: "weniv mallo가 다른 부탁을 하고 있어요. 30초쯤 뒤에 다시 하세요.", error: true };
        if (Date.now() < guest.blockedUntil) return { text: "사용자가 멈췄어요. 더 하지 말고, 멈췄다고 말한 뒤 끝내세요.", error: true };
        state.busy = true;
        state.guest = true;
        if (!state.guestRun) {
          // 같은 Claude 대화의 이어진 일은 한 주제로 묶는다 (한 분 안에 다시 오면 같은 주제)
          const same = guest.topic && Date.now() - guest.endedAt < 60_000;
          guest.topic = same ? guest.topic : newTopic();
          state.guestRun = { topic: guest.topic, steps: [], at: Date.now(), step: "", canStop: true };
          state.topicsRev += 1;
        }
        guest.used.add(tool);
        clearTimeout(guest.timer);
        stopper = new AbortController();
        setTrayMenu();
        push();
        try {
          guest.desk ||= newDesk();
          // 한동안 쉬었으면 새 부탁으로 본다
          if (Date.now() - guest.last > 10 * 60_000) guest.desk.reset();
          if (Date.now() - guest.last > 60_000) {
            guest.desk.begin(stopper.signal);
            // 무엇을 하는지 보고 멈출 수 있게 위젯을 꺼낸다. 일하는 동안 숨기면 그 부탁이 끝날 때까지 다시 꺼내지 않는다
            showPanel({ focus: false });
          } else guest.desk.resume(stopper.signal);
          return await guest.desk.call(tool, args);
        } catch (error) {
          if (error.code !== "STOPPED") throw error;
          guest.blockedUntil = Date.now() + 60_000;
          guestDone("stopped");
          return { text: "사용자가 멈췄어요. 더 하지 말고, 멈췄다고 말한 뒤 끝내세요.", error: true };
        } finally {
          guest.last = Date.now();
          stopper = null;
          state.busy = false;
          setTrayMenu();
          if (state.guest) {
            setStep(WAITING_STEP);
            guest.timer = setTimeout(() => guestDone(), 20_000);
          }
          nextFromPhone();
        }
      },
    },
  });

  // ── 창 ──
  /** 동그라미의 가운데 (화면 좌표). 펴고 접어도 동그라미는 이 자리에 있다. 끌어서 옮긴 자리를 기억한다 */
  let spot = { x: 0, y: 0 };
  const place = () => {
    const size = settings.get("reading") ? READING : SIZES[settings.get("size")] || SIZES.medium;
    const [x, y] = settings.get("spot").split(",").map(Number);
    const saved = Number.isFinite(x) && Number.isFinite(y);
    const { workArea: area, bounds } = saved ? screen.getDisplayNearestPoint({ x, y }) : screen.getPrimaryDisplay();
    const gap = WIDGET.pill / 2 + 12;
    // 작업 표시줄이 저절로 숨는 컴퓨터에서는 그것이 나올 자리를 비운다
    const bar = area.y + area.height === bounds.y + bounds.height ? 48 : 0;
    spot = saved
      ? { x: Math.min(Math.max(x, area.x + gap), area.x + area.width - gap), y: Math.min(Math.max(y, area.y + gap), area.y + area.height - gap) }
      : { x: Math.round(area.x + (area.width - size.width) / 2 + WIDGET.pad + WIDGET.pill / 2), y: area.y + area.height - gap - 12 - bar };
    const { scaleFactor: scale } = screen.getDisplayNearestPoint({ x: Math.round(spot.x), y: Math.round(spot.y) });
    const want = { spot, size, area, scale, displays: screen.getAllDisplays() };
    let next = layout(want);
    panel.setBounds(next.window);
    const got = panel.getBounds();
    // 화면보다 큰 창을 만들지 못하는 컴퓨터에서는 보이는 칸만큼만 잡는다
    if (Math.abs(got.width - next.window.width) > 2 || Math.abs(got.height - next.window.height) > 2) {
      next = layout({ ...want, tight: true });
      panel.setBounds(next.window);
    }
    Object.assign(state, { side: next.side, flip: next.flip, box: next.box });
    push();
  };
  const stopDrag = () => {
    clearInterval(dragTimer);
    dragTimer = null;
  };
  const drag = (active) => {
    const was = !!dragTimer;
    stopDrag();
    if (!panel || panel.isDestroyed()) return;
    if (active) {
      const start = screen.getCursorScreenPoint();
      const from = { ...spot };
      const box = panel.getBounds();
      dragTimer = setInterval(() => {
        if (!panel || panel.isDestroyed()) return stopDrag();
        const at = screen.getCursorScreenPoint();
        spot = { x: from.x + at.x - start.x, y: from.y + at.y - start.y };
        // 크기를 함께 적지 않으면 배율이 다른 모니터로 옮길 때 창이 조금씩 커진다
        panel.setBounds({ ...box, x: box.x + at.x - start.x, y: box.y + at.y - start.y });
      }, 16);
    } else if (was) {
      settings.set({ spot: `${Math.round(spot.x)},${Math.round(spot.y)}` });
      state.settings = settings.all();
      place();
    }
    applyMouse();
  };
  const showPanel = ({ focus = true, open = true } = {}) => {
    if (!panel || panel.isDestroyed()) return;
    if (!panel.isVisible()) place();
    if (focus) {
      panel.show();
      panel.focus();
      if (open) panel.webContents.send("shown");
    } else panel.showInactive();
    // "floating"은 작업 표시줄 바로 뒤에 둔다. 전체 화면 프로그램이 떠 있으면 작업 표시줄이 맨 위에서 내려와 있어서 위젯까지 함께 내려간다
    panel.setAlwaysOnTop(true, "pop-up-menu");
  };
  const createPanel = () => {
    panel = new BrowserWindow({
      width: WIDGET.width,
      height: WIDGET.height,
      show: false,
      frame: false,
      transparent: true,
      hasShadow: false,
      resizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      title: "weniv mallo",
      icon: path.join(ROOT, "desktop/build/icon.png"),
      webPreferences: { preload: path.join(__dirname, "../preload.js"), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false, webviewTag: false, backgroundThrottling: false },
    });
    panel.setMenu(null);
    applyMouse();
    panel.loadFile(path.join(ROOT, "desktop/renderer/index.html"));
    panel.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    panel.webContents.on("will-navigate", (event) => event.preventDefault());
    panel.webContents.on("did-finish-load", push);
    panel.on("hide", () => drag(false));
    panel.on("closed", stopDrag);
    panel.on("close", (event) => {
      if (quitting) return;
      event.preventDefault();
      panel.hide();
    });
  };
  /** 대화 창: 왼쪽에 주제, 오른쪽에 기록. 위젯과 같은 앱 본체를 쓴다 */
  /** 대화 창 글자 크기. step이 0이면 처음대로. 고른 크기는 기억한다 */
  const zoomTalk = (step) => {
    const next = step === 0 ? 0 : Math.max(-3, Math.min(5, settings.get("talkZoom") + step));
    settings.set({ talkZoom: next });
    if (talk && !talk.isDestroyed()) talk.webContents.setZoomLevel(next);
  };
  const openTalk = (options = {}) => {
    if (talk && !talk.isDestroyed()) {
      if (talk.isMinimized()) talk.restore();
      talk.show();
      talk.focus();
      if (options.wiki) talk.webContents.send("go", { wiki: options.wiki });
      return;
    }
    const area = screen.getPrimaryDisplay().workArea;
    talk = new BrowserWindow({
      width: Math.min(1040, area.width - 40),
      height: Math.min(680, area.height - 40),
      minWidth: 820,
      minHeight: 460,
      show: false,
      title: "weniv mallo 대화",
      backgroundColor: "#15171d",
      icon: path.join(ROOT, "desktop/build/icon.png"),
      webPreferences: { preload: path.join(__dirname, "../preload.js"), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false, webviewTag: false },
    });
    talk.setMenu(null);
    talk.loadFile(path.join(ROOT, "desktop/renderer/talk.html"), options.wiki ? { hash: "wiki" } : {});
    talk.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    talk.webContents.on("will-navigate", (event) => event.preventDefault());
    // 글자 크기: Ctrl + + 크게, Ctrl + - 작게, Ctrl + 0 처음대로. 고른 크기는 기억한다
    talk.webContents.on("zoom-changed", (event, direction) => zoomTalk(direction === "in" ? 0.5 : -0.5));
    talk.webContents.on("did-finish-load", () => {
      talk.webContents.setZoomLevel(settings.get("talkZoom"));
      push();
      if (options.wiki) talk.webContents.send("go", { wiki: options.wiki });
    });
    talk.once("ready-to-show", () => {
      talk.show();
      seen();
    });
    // 대화 창이 떠 있으면 묻는 것과 답은 대화 창에서 보이니 위젯을 펴지 않는다
    function seen() {
      const open = !!talk && !talk.isDestroyed() && talk.isVisible() && !talk.isMinimized();
      if (state.talkOpen !== open) {
        state.talkOpen = open;
        push();
      }
    }
    for (const name of ["show", "hide", "minimize", "restore", "focus"]) talk.on(name, seen);
    talk.on("focus", () => talk?.flashFrame(false));
    talk.on("closed", () => {
      talk = null;
      seen();
    });
  };
  for (const name of ["display-added", "display-removed", "display-metrics-changed"]) screen.on(name, () => panel?.isVisible() && place());

  // 화면(렌더러)은 앱 안의 파일만 읽는다. 인터넷으로 나가는 요청은 모두 막는다
  session.defaultSession.webRequest.onBeforeRequest((details, done) => done({ cancel: !/^(file|devtools|blob|data):/.test(details.url) }));
  session.defaultSession.setPermissionRequestHandler((contents, permission, done, details) => done(contents === panel?.webContents && permission === "media" && !(details.mediaTypes || []).includes("video")));
  session.defaultSession.setPermissionCheckHandler((contents, permission) => permission === "media");

  // ── 듣기 ──
  let voiceTo = ""; // "talk"이면 알아들은 글을 대화 창의 입력 칸에 넣는다
  ears = createEars({
    context: () => ({ on: settings.get("handsFree"), busy: state.busy || state.guest, guest: state.guest, ask: state.ask, askAt, work: { step: state.step, at: state.run?.at || 0 } }),
    run: (text) => void run(text, { spoken: true, via: "widget" }),
    note: (text) => (state.run ? talkSend({ text, topic: state.run.topic }) : null),
    stop: () => stop(),
    answer: (id, value) => {
      log.add({ type: "voice-answer", answer: value === false ? "거절" : "허용" });
      answerAsk?.(id, value, "voice");
    },
    speak: speakOut,
    view: (want) => {
      if (want === "bigger" || want === "smaller") {
        settings.set({ reading: want === "bigger" });
        place();
        push();
      }
      // 크게 보여 달라는 말은 읽겠다는 말이라 대화도 편다
      if (want !== "smaller") {
        showPanel({ focus: false });
        panel.webContents.send("view", want === "fold" ? "fold" : "unfold");
      }
    },
    renew: (ask) => {
      const fresh = gate.renew(ask);
      if (!fresh) return null;
      state.ask = fresh;
      askAt = Date.now();
      push();
      return fresh;
    },
    changed: () => {
      if (ears.status().awake && !panel?.isVisible()) showPanel({ focus: false });
      push();
    },
  });
  const listen = () => {
    // 말하는 중에 누르면 그만 읽고 바로 듣는다
    if (settings.get("handsFree") && state.ears && ears.status().voicing) return panel.webContents.send("hush");
    // 말로만 쓰기를 켜 두었으면 받아 적지 않고 바로 듣는다
    if (settings.get("handsFree") && state.ears && !state.hearing) {
      showPanel({ focus: false });
      ears.toggle();
      return;
    }
    if (state.busy || state.hearing) return;
    if (!state.listening) voiceTo = "";
    state.sttReady = stt.ready();
    if (!state.sttReady) {
      say("error", "음성 인식 파일이 없어요. weniv mallo를 다시 설치해 주세요. 글로 부탁하는 것은 지금도 돼요.");
      showPanel();
      return;
    }
    // 다 말하고 누르는 Enter가 다른 창이 아니라 여기로 와야 한다
    showPanel({ open: false });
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
        { label: "대화 창", click: () => openTalk() },
        { label: state.listening ? "그만 듣기" : "말하기", enabled: !state.busy, click: listen },
        { label: "멈추기", enabled: state.busy, click: stop },
        { type: "separator" },
        { label: "끝내기", click: () => app.quit() },
      ]),
    );
  };

  // ── 화면이 부탁하는 것 ──
  const guarded = (handler) => async (event, ...args) => {
    if (event.sender !== panel?.webContents && event.sender !== talk?.webContents) throw new Error("허락하지 않은 화면이에요.");
    return handler(...args);
  };
  const on = (channel, handler) => ipcMain.handle(channel, guarded(handler));

  on("ready", () => state);
  // 막 다른 부탁(휴대폰)이 시작됐으면 거짓을 돌려줘 적은 글을 화면이 되돌려 놓는다
  on("run", (text, spoken) => {
    // 일하는 중에 적은 말은 대화 창과 같이 이 주제에 바로 넣는다
    if (state.busy && state.run && !state.guest) {
      talkSend({ text, topic: state.run.topic });
      return true;
    }
    const free = !state.busy;
    void run(text, { spoken: spoken === true });
    return free;
  });
  on("stop", stop);
  on("answer", (id, allowed) => answerAsk?.(id, allowed === "always" ? "always" : allowed === true, "screen"));
  on("hide", () => panel.hide());
  on("hot", (value) => {
    hot = value === true;
    applyMouse();
    clearInterval(cooling);
    // 마우스가 순간 이동하면(다른 프로그램이 옮기면) 벗어났다는 알림이 오지 않는다. 잡고 있는 동안만 자리를 확인한다
    if (hot) cooling = setInterval(() => {
      if (!panel || panel.isDestroyed()) return clearInterval(cooling);
      if (dragTimer) return;
      const { x, y } = screen.getCursorScreenPoint();
      const { x: left, y: top, width, height } = panel.getBounds();
      const { box } = state;
      if (panel.isVisible() && x >= left + box.left && x < left + width - box.right && y >= top + box.top && y < top + height - box.bottom) return;
      clearInterval(cooling);
      hot = false;
      applyMouse();
      panel.webContents.send("cool");
    }, 400);
  });
  on("drag", (active) => drag(active === true));
  on("reset-spot", () => {
    settings.set({ spot: "" });
    state.settings = settings.all();
    place();
  });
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
  // 대화 창의 말로 하기: 위젯의 마이크로 듣고, 알아들은 글은 대화 창의 입력 칸에 넣는다
  on("talk-listen", () => {
    if (state.listening) {
      panel.webContents.send("listen-stop");
      return;
    }
    if (state.hearing) return;
    state.sttReady = stt.ready();
    if (!state.sttReady) return say("error", "음성 인식 파일이 없어요. weniv mallo를 다시 설치해 주세요. 글로 부탁하는 것은 지금도 돼요.");
    voiceTo = "talk";
    showPanel({ focus: false });
    panel.webContents.send("listen-start", settings.get("microphone"));
  });
  // 대화 창 접기: 창을 숨기고 위젯 막대로 돌아간다
  // 대화 창의 답 속 주소를 눌렀을 때. 웹 주소만 브라우저로 연다
  on("open-url", (url) => {
    try {
      const target = new URL(String(url));
      if (target.protocol === "https:" || target.protocol === "http:") shell.openExternal(target.href);
    } catch {}
  });
  on("talk-zoom", (step) => zoomTalk([0.5, -0.5, 0].includes(step) ? step : 0));
  on("talk-fold", () => {
    talk?.hide();
    showPanel();
  });
  on("listening", (value, problem) => {
    state.listening = value === true;
    dropLive();
    if (state.listening) stt.warm();
    if (problem) say("error", problem);
    setTrayMenu();
    push();
  });
  // 말로만 쓰기: 화면이 말 한 토막의 소리를 보내면 글로 바꿔 뜻을 정한다
  on("ears-talking", (active) => {
    ears.talking(active === true);
    if (active && state.ears) stt.warm();
  });
  let earLine = Promise.resolve(); // 말한 차례대로 듣는다
  on("ears-heard", (pcm, began) => {
    earLine = earLine.then(async () => {
      if (!state.ears || !(pcm?.byteLength > 0)) return ears.heard("", 0);
      let text = "";
      try {
        text = await stt.transcribe(Buffer.from(pcm));
      } catch (error) {
        log.add({ type: "stt-error", message: error.message });
      }
      if (state.ears) ears.heard(text, Number(began) || 0);
    });
    return earLine;
  });
  on("ears-failed", (problem) => {
    state.earsError = String(problem || "");
    if (problem) say("error", problem);
  });
  on("spoke", () => ears.voicing(false));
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
  /** 말을 글로 바꿔 돌려준다. 일은 시작하지 않는다 (사용자가 글을 보고 Enter를 눌러야 시작한다) */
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
    if (!text && (!state.messages.length || state.messages[state.messages.length - 1].role !== "error")) say("note", "말소리를 알아듣지 못했어요. 다시 말해 주세요.");
    if (voiceTo === "talk") {
      voiceTo = "";
      if (talk && !talk.isDestroyed()) {
        talk.webContents.send("heard", text);
        return null; // 위젯 입력 칸에는 넣지 않는다
      }
    }
    return text;
  });

  on("settings", (changes) => {
    const before = settings.all();
    settings.set(changes || {});
    if (before.handsFree !== settings.get("handsFree")) {
      state.earsError = "";
      if (settings.get("handsFree")) ears.wake();
      else ears.sleep();
    }
    if (before.microphone !== settings.get("microphone")) state.earsError = "";
    if (before.hotkey !== settings.get("hotkey")) applyHotkey();
    if (before.remember && !settings.get("remember")) {
      tidying?.abort();
      clearTimeout(tidyTimer);
      past.begin();
    }
    if (settings.get("ai") === "local" && ["ai", "localModel", "localUrl"].some((key) => before[key] !== settings.get(key))) void findLocal();
    if (AGENTS.has(settings.get("ai")) && before.ai !== settings.get("ai")) void refreshAgent(settings.get("ai"));
    if (before.phoneAwake !== settings.get("phoneAwake")) applyAwake();
    if (["size", "reading"].some((key) => before[key] !== settings.get(key)) && panel && !panel.isDestroyed()) place();
    refreshJobs();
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
  // Codex·Claude Code: 로그인돼 있으면 바로 고르고, 아니면 그 프로그램의 로그인을 띄운다
  const agentLogins = new Map();
  on("agent-use", async (name) => {
    if (!AGENTS.has(name) || state[name].signing) return;
    const target = state[name];
    target.error = "";
    target.signing = true;
    push();
    try {
      let found = await refreshAgent(name);
      if (!found.installed) {
        target.error = name === "codex" ? "Codex가 이 컴퓨터에 없어요. 먼저 설치해 주세요." : "Claude Code가 이 컴퓨터에 없어요. 먼저 설치해 주세요.";
        return;
      }
      if (!found.connected) {
        const stopLogin = new AbortController();
        agentLogins.set(name, stopLogin);
        const ok = await ENGINES[name].login({ signal: stopLogin.signal });
        found = await refreshAgent(name);
        if (!ok || !found.connected) {
          if (!stopLogin.signal.aborted) target.error = "로그인을 마치지 못했어요. 다시 해 주세요.";
          return;
        }
      }
      settings.set({ ai: name });
      state.settings = settings.all();
    } catch (error) {
      target.error = error.message;
    } finally {
      agentLogins.delete(name);
      target.signing = false;
      showPanel({ focus: false });
      push();
    }
  });
  on("agent-cancel", (name) => agentLogins.get(name)?.abort());
  on("agent-refresh", (name) => (AGENTS.has(name) ? refreshAgent(name) : null));
  on("chatgpt-disconnect", async () => {
    const { revoked } = await chatgptAuth.signOut();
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
        // 이미 Codex·Claude Code로 쓰고 있으면 몰래 키(쓴 만큼 청구)로 바꾸지 않는다
        if (!(AGENTS.has(settings.get("ai")) && state[settings.get("ai")].connected)) settings.set({ ai: "claude" });
      } catch (error) {
        secrets.set("claudeKey", before);
        state.claude.error = error.message;
      }
    }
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
      nextFromPhone();
    }
  });
  on("find-local", findLocal);
  // Claude Desktop은 claude:// 주소를 맡고 있어서 이 주소로 열면 앞으로 나온다
  on("open-claude", () => claudeDesktop.isClaudeInstalled() && shell.openExternal("claude://"));
  on("refresh-apps", () => {
    refreshSkills();
    refreshApps();
    if (state.claudeCode.installed) void refreshAgent("claudeCode");
    // Codex도 설정을 열 때 새로 읽는다 (안 읽으면 로그인돼 있어도 '로그인이 필요해요'로 보인다)
    if (state.codex.installed) void refreshAgent("codex");
    push();
  });

  on("traffic", () => net.history.slice(-60));
  on("open-logs", () => {
    fs.mkdirSync(log.folder, { recursive: true });
    shell.openPath(log.folder);
  });
  on("clear-logs", () => log.clear());
  // 지난 대화와 위키
  on("past", (options = {}) => past.list({ query: String(options.query || "").slice(0, 100), before: Number(options.before) || Infinity }));
  on("past-remove", (id) => {
    tidying?.abort(); // 읽고 있던 대화를 지웠을 수 있다
    past.remove(Number(id));
    refreshMemory();
  });
  on("past-clear", () => {
    tidying?.abort();
    past.clear();
    settings.set({ jobsPicked: "" });
    if (!state.busy) {
      state.topic = 0;
      state.messages = [];
    }
    state.topicsRev += 1;
    refreshJobs();
    refreshMemory();
  });
  // 대화 창: 주제 목록과 한 주제의 기록
  on("open-talk", (options = {}) => openTalk(options));
  on("talk-send", (item) => talkSend(item || {}));
  on("topics", (options = {}) => topicList(String(options.query || "").slice(0, 100), options.count));
  on("topic", (id) => ({ id: Number(id), title: past.titleOf(Number(id)), turns: past.topic(Number(id)) }));
  on("topic-rename", (id, title) => {
    past.rename(Number(id), String(title || ""));
    state.topicsRev += 1;
    push();
  });
  on("topic-remove", (id) => {
    const topic = Number(id);
    if (state.run?.topic === topic) return false; // 하고 있는 주제는 멈춘 뒤에 지운다
    tidying?.abort();
    past.removeTopic(topic);
    state.later = state.later.filter((item) => item.topic !== topic);
    if (state.topic === topic && !state.busy) {
      state.topic = 0;
      state.messages = [];
    }
    state.topicsRev += 1;
    refreshMemory();
    return true;
  });
  on("later-remove", (key) => {
    state.later = state.later.filter((item) => item.key !== Number(key));
    laterImages.delete(Number(key));
    state.topicsRev += 1;
    push();
  });
  /** 위젯도 이 주제를 이어 가게 한다 */
  on("topic-enter", (id) => {
    if (state.busy) return false;
    if (Number(id)) enter(Number(id));
    else newChat();
    push();
    return true;
  });
  on("image", (name) => {
    const image = past.readImage(String(name));
    return image ? `data:${image.mime};base64,${image.data}` : "";
  });
  on("wiki", () => wiki.list());
  on("wiki-graph", () => buildGraph({ topics: past.sources(), pages: wiki.list(), docs: workDocs() }));
  // 그래프에 그린 문서만 연다 (화면이 보낸 자리를 그대로 믿지 않는다)
  on("work-open", (rel) => {
    if (!workDocs().includes(rel)) return;
    const root = settings.get("workFolder");
    const file = path.join(root, rel);
    if (path.relative(root, file).startsWith("..") || !fs.existsSync(file)) return drawWork({ message: "그 문서가 없어요. 옮겼거나 이름을 바꿨을 수 있어요." });
    shell.openPath(file);
  });
  on("wiki-open", (title) => shell.openPath(title ? wiki.fileOf(String(title)) : (fs.mkdirSync(wiki.folder, { recursive: true }), wiki.folder)));
  // 사용자가 직접 고쳤을 수 있는 글이라 휴지통으로 보낸다
  on("wiki-remove", async (title) => {
    tidying?.abort();
    try {
      await shell.trashItem(wiki.fileOf(String(title)));
      wiki.forget(String(title));
      refreshMemory("");
    } catch {
      refreshMemory("지우지 못했어요. 위키 폴더에서 직접 지워 주세요.");
    }
  });
  on("wiki-clear", async () => {
    tidying?.abort();
    if (fs.existsSync(wiki.folder)) await shell.trashItem(wiki.folder).catch((error) => refreshMemory(`지우지 못했어요: ${error.message}`));
    fs.rmSync(workFile, { force: true }); // 위키가 없으니 업무 폴더도 처음부터 다시 읽는다
    drawWork({ message: "" });
    refreshMemory();
  });
  // 스킬
  on("skill-add", async () => {
    const { filePaths, canceled } = await dialog.showOpenDialog(panel, { title: "스킬 넣기", buttonLabel: "넣기", properties: ["openFile", "multiSelections"], filters: [{ name: "스킬 (SKILL.md, .skill, .zip)", extensions: ["md", "skill", "zip"] }] });
    if (canceled) return;
    const added = [];
    const problems = [];
    for (const file of filePaths) {
      try {
        const result = skillBox.add(file);
        added.push(...result.added);
        problems.push(...result.problems);
      } catch (error) {
        problems.push(error.message);
      }
    }
    refreshSkills([added.length ? `넣었어요: ${added.join(", ")}.` : "", ...problems].filter(Boolean).join(" "));
  });
  on("skill-turn", (name, value) => {
    const off = skillsOff().filter((item) => item !== name);
    if (value !== true) off.push(String(name));
    settings.set({ skillsOff: off.join("\n") });
    state.settings = settings.all();
    refreshSkills();
  });
  on("skill-open", (name) => shell.openPath(name ? path.join(skillBox.homeOf(String(name)), "SKILL.md") : (fs.mkdirSync(skillBox.folder, { recursive: true }), skillBox.folder)));
  on("skill-remove", async (name) => {
    let problem = "";
    if (skillBox.list().some((item) => item.name === name)) await shell.trashItem(skillBox.homeOf(name)).catch(() => { problem = "지우지 못했어요. 폴더 열기를 눌러 직접 지워 주세요."; });
    // 같은 이름으로 다시 넣으면 켜진 채로 시작한다
    if (!problem && skillsOff().includes(name)) {
      settings.set({ skillsOff: skillsOff().filter((item) => item !== name).join("\n") });
      state.settings = settings.all();
    }
    refreshSkills(problem);
  });
  on("wiki-tidy", () => tidy({ force: true }));
  on("work-folder", () => chooseWorkFolder(BrowserWindow.getFocusedWindow()));
  on("work-wiki", () => makeWorkWiki(BrowserWindow.getFocusedWindow()));
  on("work-stop", () => state.work?.running && tidying?.abort());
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
    stopDrag();
  });
  app.on("will-quit", () => {
    // 하나가 실패(디스크 가득 등)해도 나머지는 꼭 끝낸다. 안 그러면 손·귀·Claude Code·Codex가 앱을 끈 뒤에도 남는다
    const each = (job) => { try { job(); } catch { /* 끄는 중이라 알릴 곳이 없다 */ } };
    each(() => globalShortcut.unregisterAll());
    each(() => bridge.stop());
    each(() => phone.close());
    each(() => family.close());
    each(() => codex.close());
    each(() => claudeCodeAgent.close()); // 일하던 Claude Code가 앱을 끈 뒤에도 남아 일하지 않게
    each(() => cursors.close());
    each(() => hand.stop());
    each(() => stt.close());
    // 남은 소리 파일이 없게 한다
    each(() => fs.rmSync(path.join(USER_DATA, "voice"), { recursive: true, force: true }));
  });
  app.on("window-all-closed", () => {});

  fs.rmSync(path.join(USER_DATA, "voice"), { recursive: true, force: true });
  // 앱이 갑자기 꺼져 Codex에 넘기던 그림 파일(잠그지 않은 사본)이 남았을 수 있다
  fs.rmSync(path.join(USER_DATA, "tmp"), { recursive: true, force: true });
  app.setAppUserModelId("kr.weniv.mallo");
  Menu.setApplicationMenu(null);
  state.autoStart = app.getLoginItemSettings({ args: ["--hidden"] }).openAtLogin;
  refreshAccounts();
  refreshApps();
  applyHotkey();
  createPanel();
  tray = new Tray(nativeImage.createFromPath(path.join(ROOT, "desktop/build/icon.png")).resize({ width: 16, height: 16, quality: "best" }));
  tray.setToolTip("weniv mallo");
  tray.on("click", () => showPanel());
  setTrayMenu();
  place();
  if (!process.argv.includes("--hidden")) panel.once("ready-to-show", () => showPanel());
  hand.start().catch((error) => say("error", error.message));
  loadModels();
  if (settings.get("ai") === "local") void findLocal();
  if (AGENTS.has(settings.get("ai"))) void refreshAgent(settings.get("ai"));
  if (settings.get("phone")) {
    void phone.turn(true);
    applyAwake();
  }
  setTimeout(() => stt.prime(path.join(USER_DATA, "ear-ready.txt"), state.version), 4000);
}
