// 이 컴퓨터에만 두는 것들: 설정(settings.json), 잠근 열쇠(secrets.bin), 한 일 기록(logs/).
const fs = require("node:fs");
const path = require("node:path");

const { writeAtomic } = require("./atomic");

const writeFile = (file, data) => writeAtomic(file, data);

const DEFAULTS = { ai: "chatgpt", chatgptModel: "", claudeModel: "claude-opus-5-5", codexModel: "", claudeCodeModel: "", agentFree: true, freeTold: false, talkZoom: 0, localModel: "", localUrl: "", skillsOff: "", hotkey: "Control+Alt+H", speak: false, handsFree: false, microphone: "", keepLogDays: 30, welcomed: false, phone: false, phoneAwake: true, clear: 15, size: "medium", reading: false, cursors: true, spot: "", remember: true, workFolder: "", told: false, tidied: 0, jobsAuto: true, jobsMine: "", jobsPicked: "" };

/** 정해진 말만 받는 설정. 손으로 고쳤거나 다른 판이 적은 값은 기본값으로 둔다 */
const ONE_OF = { ai: ["chatgpt", "claude", "local", "codex", "claudeCode"], size: ["small", "medium", "large"] };
const fits = (key, value) => typeof value === typeof DEFAULTS[key] && (!ONE_OF[key] || ONE_OF[key].includes(value));

const createSettings = (file) => {
  let values = { ...DEFAULTS };
  try {
    const saved = JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); // 메모장·PowerShell이 붙이는 BOM
    for (const key of Object.keys(DEFAULTS)) if (fits(key, saved[key])) values[key] = saved[key];
  } catch {
    // 처음이거나 깨졌으면 기본값으로 시작한다
  }
  return {
    all: () => ({ ...values }),
    get: (key) => values[key],
    set(changes) {
      const next = { ...values };
      for (const [key, value] of Object.entries(changes)) if (Object.hasOwn(DEFAULTS, key) && fits(key, value)) next[key] = value;
      values = next;
      writeFile(file, JSON.stringify(values, null, 2));
    },
  };
};

/** 열쇠 보관함. safeStorage(Windows DPAPI: 이 Windows 계정으로만 열린다)로 잠근다. 잠글 수 없으면 파일에 쓰지 않고 켜 둔 동안만 쓴다 */
const createSecrets = (file, safeStorage) => {
  const canLock = () => safeStorage.isEncryptionAvailable();
  let values = {};
  let unread = false; // 파일은 있는데 읽지 못했다 (일시적으로 잠겼거나 깨졌다)
  const load = () => {
    if (!canLock() || !fs.existsSync(file)) return;
    try {
      values = JSON.parse(safeStorage.decryptString(fs.readFileSync(file)));
      unread = false;
    } catch {
      unread = true;
    }
  };
  load();
  // 읽지 못한 파일을 그냥 덮어쓰면 ChatGPT·Claude 열쇠가 모두 사라진다. 덮어쓰기 전에 한 벌을 남겨 둔다
  let kept = false;
  const keepBad = () => {
    if (kept) return;
    try {
      const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
      fs.copyFileSync(file, `${file}.bad-${stamp}`);
      kept = true;
    } catch {
      // 복사도 못 하면 덮어쓰지 않는다
    }
  };
  return {
    get: (key) => values[key] ?? null,
    set(key, value) {
      if (unread) load(); // 일시적인 실패였으면 이번에 읽힌다 (다른 열쇠를 지우지 않는다)
      if (value === null || value === undefined) delete values[key];
      else values[key] = value;
      if (!canLock()) return;
      if (unread) {
        keepBad();
        if (!kept) return; // 남겨 두지 못했으면 켜 둔 동안만 쓴다
      }
      writeFile(file, safeStorage.encryptString(JSON.stringify(values)));
      unread = false;
    },
  };
};

/** 한 일 기록. 넣은 글의 내용은 적지 않고 길이만 적는다 */
const createLog = (folder, keepDays = () => 30) => {
  const day = (date = new Date()) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  const clean = () => {
    const limit = day(new Date(Date.now() - keepDays() * 86_400_000));
    try {
      for (const name of fs.readdirSync(folder)) if (/^\d{4}-\d{2}-\d{2}\.jsonl$/.test(name) && name.slice(0, 10) < limit) fs.rmSync(path.join(folder, name), { force: true });
    } catch {
      // 아직 기록이 없다
    }
  };
  clean();
  let cleaned = day(); // 앱을 며칠째 켜 둔 채로 두어도 날이 바뀌면 오래된 기록을 지운다
  return {
    folder,
    add(entry) {
      try {
        if (day() !== cleaned) {
          cleaned = day();
          clean();
        }
        fs.mkdirSync(folder, { recursive: true });
        fs.appendFileSync(path.join(folder, `${day()}.jsonl`), `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`, { mode: 0o600 });
      } catch {
        // 기록을 못 남겨도 일은 계속한다
      }
    },
    clear() {
      fs.rmSync(folder, { recursive: true, force: true });
    },
  };
};

module.exports = { createSettings, createSecrets, createLog, DEFAULTS, ONE_OF };
