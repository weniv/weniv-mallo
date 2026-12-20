// 위니브 앱(한글문서·엑셀·PDF·영상 편집 등)을 불러 쓴다. 화면을 누르는 대신 앱이 스스로 여는 연결(MCP, 이 컴퓨터 안의 표준 입출력)로 시킨다.
//
// 앱은 mallo에 들어 있지 않다. 필요할 때 사용자에게 묻고 공식 설치 파일을 받아, 여기 적힌 지문(sha256)과 같을 때만 설치한다.
// 고치기는 앱 화면에서 바로 보이고 Ctrl+Z로 되돌릴 수 있어 묻지 않는다. 되돌릴 수 없는 일(원래 파일에 덮어쓰기)과 화면 찍기는 먼저 묻는다.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawn: spawnProcess } = require("node:child_process");
const { dress } = require("./dress");
const { onLines } = require("./lines");
const { judgeFolder, realOf } = require("./folders");
const { checkUrl, checkWritePath } = require("./safety");
const INSTALLERS = require("./installers.json");

/** 새 문서의 서식은 mallo가 입힌다(dress.js). AI는 그것을 알고 내용만 쓴다 */
const DOCUMENT_TIP = `[보고서·계획서·제안서·이력서를 새로 쓸 때]
- create_document에 마크다운으로 내용만 쓴다: "# 문서 제목" 하나, "## 1. 큰 제목" 둘 이상, 표와 글머리표. 만들자마자 mallo가 제목 틀·요약 상자·핵심 숫자·띠 제목·표 색·막대그래프를 입히고 저장한다. insert_design이나 글자 모양을 따로 하지 않는다.
- 보고서는 첫 큰 제목을 "요약"으로 하고 글머리표 2~3줄을 쓴다. 기본 정보는 "항목 | 내용" 표로, 견줄 숫자는 "이름 | 값" 표로 쓰면 그래프가 된다.
- 자료에 없는 값은 ○○로 두되, ○○만 남는 줄이나 장은 만들지 말고 답에 알린다.
- 공문·메모처럼 꾸미지 않을 글이면 args에 design: false를 함께 준다.`;

/** 서식을 입히는 동안 커서에 다는 이름표 */
const DRESSING = { title: "문서 제목 만들기", summary: "요약 상자 만들기", numbers: "핵심 숫자 강조", heading: "큰 제목 꾸미기", set_table_cells: "표 꾸미기", insert_chart: "그래프 그리기" };

const APPS = {
  wedocs: { what: "한글(HWPX·HWP)·Word 문서", folder: "wenote-kodocs", live: ["delete_blocks", "delete_table_rows", "delete_picture"], saves: ["save_document"], tabs: "get_open_documents", tip: DOCUMENT_TIP, dress },
  wesheet: { what: "엑셀(xlsx)·CSV 표", folder: "wenote-sheet", live: ["clear_range", "delete_rows", "delete_columns", "delete_sheet", "edit_object"], saves: ["save_workbook"] },
  wepdf: { what: "PDF 합치기·나누기·고치기", folder: "wenote-pdf", live: [], saves: [] },
  wecut: { what: "영상 컷 편집·자막", folder: "wenote-video", live: ["cut", "remove_silence", "remove_stills", "delete_subtitles", "remove_overlays"], saves: ["save_project"] },
  wenote: { what: "마크다운 노트", folder: "wenote", live: [], saves: ["write_note", "edit_note"], links: true },
  wepick: { what: "화면 캡처와 표시", folder: "wepick", native: true, live: [], saves: [], sees: ["capture", "get_capture"] },
  weplay: { what: "동영상 재생", folder: "weplay", native: true, live: [], saves: [] },
  wezoom: { what: "화면 확대·그리기", folder: "wezoom", native: true, live: ["clear", "end"], saves: [], sees: ["snapshot"] },
};
const NAMES = Object.keys(APPS);

/** "1.7.3"이 "1.7.10"보다 낮은지처럼 숫자 셋으로 견준다 */
const older = (now, latest) => {
  const parts = (value) => String(value).split(/[^0-9]+/).filter(Boolean).slice(0, 3).map(Number);
  const [a, b] = [parts(now), parts(latest)];
  for (let i = 0; i < 3; i += 1) if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) < (b[i] || 0);
  return false;
};

/** 실행 파일의 판(파일 속성의 파일 버전)을 한 번에 읽는다. 못 읽으면 빈 값이다 */
const readFileVersions = (files) => new Promise((resolve) => {
  const script = `$f=@(${files.map((file) => `'${file.replace(/'/g, "''")}'`).join(",")});foreach($x in $f){try{[Diagnostics.FileVersionInfo]::GetVersionInfo($x).FileVersion}catch{''}}`;
  let out = "";
  const child = spawnProcess("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { windowsHide: true });
  const timer = setTimeout(() => child.kill(), 10_000);
  child.stdout.on("data", (chunk) => { out += chunk; });
  child.on("error", () => { clearTimeout(timer); resolve([]); });
  child.on("close", () => { clearTimeout(timer); resolve(out.split(/\r?\n/).map((line) => line.trim()).slice(0, files.length)); });
});
const START_TIMEOUT = 20_000;
const CALL_TIMEOUT = 15 * 60_000;
/** 폴더를 열어 달라는 창을 아무도 누르지 않을 때 기다리는 시간 */
const FOLDER_TIMEOUT = 2 * 60_000;
const ASK_FOLDER = "request_folder_access";

const stopped = () => Object.assign(new Error("사용자가 멈췄어요."), { code: "STOPPED" });
const clip = (text, size) => (text.length > size ? `${text.slice(0, size)}…` : text);

/** 값 설명(JSON Schema)을 짧은 글로 줄인다. 그대로 보내면 AI가 읽을 글이 두 배가 된다 */
const typeOf = (schema, depth = 0) => {
  if (!schema || typeof schema !== "object") return "값";
  if (schema.enum) return schema.enum.map((item) => JSON.stringify(item)).join("|");
  const many = schema.anyOf || schema.oneOf;
  if (many) return [...new Set(many.map((item) => typeOf(item, depth + 1)))].join("|");
  if (schema.type === "array") return `[${typeOf(schema.items, depth + 1)}]`;
  if (schema.type === "object" && schema.properties && depth < 5) return `{${fieldsOf(schema, depth + 1)}}`;
  return Array.isArray(schema.type) ? schema.type.join("|") : schema.type || "값";
};
const fieldsOf = (schema, depth = 0) =>
  Object.entries(schema?.properties || {}).map(([name, item]) => `${name}${(schema.required || []).includes(name) ? "" : "?"}: ${typeOf(item, depth)}${item.description ? ` (${item.description})` : ""}`).join(depth ? ", " : "\n  ");
const guideOf = (name, { instructions = "", tools }) =>
  `${name}: ${APPS[name].what}\n\n[쓰는 법]\n${instructions || "특별한 것 없음"}\n\n[도구] use_app의 tool과 args로 부른다. ?가 붙은 값은 없어도 된다.\n${tools.map((tool) => `- ${tool.name}: ${tool.description || ""}${Object.keys(tool.inputSchema?.properties || {}).length ? `\n  ${fieldsOf(tool.inputSchema)}` : ""}`).join("\n")}`;

const fold = (folder) => path.resolve(String(folder)).toLowerCase();
const isFolder = (folder) => {
  try { return fs.statSync(folder).isDirectory(); } catch { return false; }
};

/** 도구에 준 값 속의 글을 모두 (이름과 함께) */
const strings = (value, key = "") => {
  if (typeof value === "string") return [[key, value]];
  if (Array.isArray(value)) return value.flatMap((item) => strings(item, key));
  if (value && typeof value === "object") return Object.entries(value).flatMap(([name, item]) => strings(item, name));
  return [];
};
const PATH_NAME = /(path|folder|file|output|save_as|dir)s?$/i;

/**
 * 도구 부르기를 판정한다. 화면을 다루는 쪽의 safety.js와 같은 셋(allow·confirm·deny)이다.
 * @param {string} name 앱 이름
 * @param {{ name: string, annotations?: object }} tool 앱이 알려 준 도구
 */
const judgeApp = (name, tool, args = {}, { exists = fs.existsSync, made = () => false } = {}) => {
  const app = APPS[name];
  const texts = strings(args);
  // 다른 컴퓨터의 자리(\\서버)나 인터넷 주소를 파일 자리로 주면 이 컴퓨터 밖으로 나간다
  for (const [key, value] of texts) if (PATH_NAME.test(key) && (/^\s*([\\/]{2}|[a-z][a-z0-9+.-]+:)/i.test(value) && !/^tab:\d+$/i.test(value.trim()))) return { verdict: "deny", reason: `이 컴퓨터 안의 파일만 쓸 수 있어요: ${clip(value, 80)}` };
  // mallo 자신의 기억·스킬·설정은 다른 앱으로도 고치지 않는다
  for (const [key, value] of texts) if (PATH_NAME.test(key) && /[\\/]appdata[\\/]roaming[\\/]weniv-mallo/i.test(path.win32.normalize(value))) return { verdict: "deny", reason: "weniv mallo의 설정 폴더는 AI가 고치지 않아요." };
  // 문서·표·그림이 아닌 자리(실행 파일, 시작 프로그램, 열쇠 폴더)에는 앱으로 쓰지 않는다. 읽기만 하는 도구는 뺀다
  if (tool.annotations?.readOnlyHint !== true) for (const [key, value] of texts) if (PATH_NAME.test(key)) { const why = checkWritePath(value); if (why) return { verdict: "deny", reason: why }; }
  // 문서에 든 그림 주소는 열기만 해도 요청이 나간다
  if (app.links) {
    for (const [, value] of texts) {
      if (/(\]\(|\]:|\b(src|href)\s*=)\s*[<"']*\s*(file:|[\\/]{2})/i.test(value)) return { verdict: "deny", reason: "글에 다른 컴퓨터의 자리(\\\\서버, //주소)나 file: 주소를 넣지 않아요." };
      for (const [address] of value.matchAll(/https?:\/\/[^\s"'<>)\]]+/gi)) if (checkUrl(address).verdict !== "allow") return { verdict: "confirm", kind: "change", reason: "글에 긴 인터넷 주소가 들어 있어요. 화면의 정보가 함께 나갈 수 있어요.", rows: [{ name: "주소", value: clip(address, 400) }] };
    }
  }
  if (app.sees?.includes(tool.name)) return { verdict: "confirm", kind: "see", reason: "그림이 쓰고 있는 AI로 가요. 보이면 안 되는 것이 없는지 확인해 주세요." };
  const target = args.path || args.project || "";
  if (app.saves.includes(tool.name)) {
    // 다른 이름으로 저장은 새 파일일 때만 그냥 한다. 도구에 없는 값을 붙이거나 같은 자리를 주면 덮어쓰기다
    const { isAbsolute, resolve, dirname, basename } = path.win32;
    const copy = String(args.save_as || "");
    const full = isAbsolute(copy) ? resolve(copy) : isAbsolute(String(target)) ? resolve(dirname(String(target)), copy) : "";
    const same = full && isAbsolute(String(target)) ? full.toLowerCase() === resolve(String(target)).toLowerCase() : basename(copy).toLowerCase() === basename(String(target)).toLowerCase();
    if (copy && tool.inputSchema?.properties?.save_as && !same && !(full && exists(full))) return { verdict: "allow" };
    if (made(target) && !args.save_as) return { verdict: "allow" };
    // 새 파일을 만드는 것은 묻지 않는다
    if (name === "wenote" && path.isAbsolute(String(target)) && !exists(target)) return { verdict: "allow" };
    return { verdict: "confirm", kind: "save", reason: "원래 파일에 덮어써요. 저장한 뒤에는 앞의 내용으로 되돌리기 어려워요." };
  }
  if (tool.annotations?.destructiveHint && !tool.annotations.readOnlyHint && !app.live.includes(tool.name)) return { verdict: "confirm", kind: "change", reason: "되돌리기 어려울 수 있는 일이에요." };
  return { verdict: "allow" };
};

/** 머리줄만 있고 값이 없는 표를 만들려는 것. 작은 AI가 이렇게 만들고 다 했다고 답한다 */
const isHollow = (tool, args = {}) => {
  if (tool !== "create_workbook") return false;
  const sheets = Array.isArray(args.sheets) && args.sheets.length ? args.sheets : [{ values: args.values || args.rows }];
  return sheets.every((sheet) => !sheet?.formulas?.length && (!Array.isArray(sheet?.values) || sheet.values.length < 2));
};
/** "[여기에 내용을 작성해 주세요]"처럼 빈 자리를 남긴 문서 */
const isDraft = (tool, args = {}) => /^create_(document|note)$|^write_note$/.test(tool) && /[[(<{]\s*(여기에|이곳에)[^\])>}\n]{0,60}[\])>}]|[[(][^\])\n]{0,40}(작성|입력|기입|기재|추가|확인)(해|하여)\s?주세요[^\])\n]{0,10}[\])]/.test(String(args.markdown || args.content || ""));
const DRAFT = "만들지 않았어요. 글에 '여기에 작성해 주세요' 같은 빈 자리가 남아 있어요. 부탁한 사람의 메일이나 대화방을 열어 적힌 사실을 모두 읽고 그것으로 채워 다시 부르세요. 문서가 필요 없는 부탁(일정 확인 등)이면 만들지 마세요. 빈 양식을 부탁받은 것이면 똑같이 한 번 더 부르세요.";
const HOLLOW = "만들지 않았어요. 표에 머리줄만 있거나 아무것도 없어요. 사용자가 말한 값을 한 줄씩 모두 넣어 다시 부르세요. 빈 양식을 만들어 달라는 부탁이었으면 똑같이 한 번 더 부르세요.";

/** 다 만들지 않은 글이나 표면 돌려보낼 때 할 말, 괜찮으면 빈 글 */
const unfinishedOf = (tool, args) => (isHollow(tool, args) ? HOLLOW : isDraft(tool, args) ? DRAFT : "");

/** 켜 둔 앱 연결 하나 (JSON-RPC, 한 줄에 하나) */
const connect = ({ file, args, env, spawn }) => {
  const child = spawn(file, args, { env, windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
  const waiting = new Map();
  let next = 1;
  let closed = false;
  const close = (error = new Error("앱과의 연결이 끊겼어요.")) => {
    closed = true;
    for (const { reject } of waiting.values()) reject(error);
    waiting.clear();
  };
  child.on("error", close);
  child.on("exit", () => close());
  child.stdin.on("error", () => {});
  onLines(child.stdout, (line) => {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    const entry = waiting.get(message.id);
    if (!entry) return;
    waiting.delete(message.id);
    if (message.error) entry.reject(new Error(message.error.message || "앱이 하지 못했어요."));
    else entry.resolve(message.result);
  });
  const request = (method, params, { timeout, signal } = {}) =>
    new Promise((resolve, reject) => {
      if (closed) return reject(new Error("앱과의 연결이 끊겼어요."));
      const id = (next += 1);
      const timer = setTimeout(() => finish(reject)(new Error("앱이 너무 오래 답하지 않아요.")), timeout);
      const abort = () => finish(reject)(stopped());
      const finish = (action) => (value) => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", abort);
        waiting.delete(id);
        action(value);
      };
      waiting.set(id, { resolve: finish(resolve), reject: finish(reject) });
      signal?.addEventListener("abort", abort, { once: true });
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });
  return {
    request,
    notify: (method) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method })}\n`),
    alive: () => !closed,
    kill: () => {
      close();
      child.kill();
    },
  };
};

/**
 * @param {{ download: Function, programs: string, roaming: string, temp: string, places?: object, ask: Function, onStep?: Function, log?: Function, installers?: object, spawn?: Function }} options
 *   programs 앱이 설치되는 폴더, roaming 앱 설정이 있는 폴더, temp 받은 파일을 잠깐 두는 폴더, places 사용자의 문서·바탕 화면 폴더, home 새 파일을 두는 폴더
 */
const createApps = ({ download, programs, roaming, temp, places = {}, home, ask, known = () => [], userHome = os.homedir(), free = () => false, pressAllow = async () => false, onStep = () => {}, onWork = () => {}, log = () => {}, installers = INSTALLERS, spawn = spawnProcess, readVersions = readFileVersions, startTimeout = START_TIMEOUT }) => {
  const open = new Map();
  /** 이번에 켠 동안 mallo가 새로 만든 파일. 덮어쓸 원래 내용이 없으니 저장할 때 묻지 않는다 */
  const made = new Map();
  const signOf = (file) => {
    try {
      const { size, mtimeMs } = fs.statSync(file);
      return `${size}|${mtimeMs}`;
    } catch { return ""; }
  };
  /** 만든 뒤 사용자나 다른 프로그램이 고쳤으면 내가 만든 그대로가 아니다 */
  const isMine = (file) => made.has(keyOf(file)) && [signOf(file), ""].includes(made.get(keyOf(file)));
  let hollow = false; // 값 없는 표를 한 번 돌려보냈는지
  let fresh = []; // 지금 부탁에서 새로 만든 파일 (대화에 함께 적어 둔다)
  const keyOf = (file) => (path.isAbsolute(String(file || "")) ? path.normalize(String(file)).toLowerCase() : "");
  /** "tab:번호"로 부른 문서가 지금 어느 파일인지 앱에 묻는다. 앱을 다시 켜면 같은 번호가 다른 문서일 수 있어 외워 두지 않는다 */
  const fileOf = async (name, entry, target, signal) => {
    const tab = /^tab:\d+$/i.exec(String(target || "").trim())?.[0].toLowerCase();
    if (!tab || !APPS[name].tabs) return target;
    const result = await entry.link.request("tools/call", { name: APPS[name].tabs, arguments: {} }, { timeout: CALL_TIMEOUT, signal });
    const lines = (result.content || []).map((item) => item.text || "").join("\n").split("\n");
    return lines.map((line) => /^- (?:\[[^\]]*\] )?([a-z]:\\.+) \((tab:\d+)\)( \([^()]*\))?$/i.exec(line)).find((hit) => hit?.[2].toLowerCase() === tab)?.[1] || "";
  };
  const exeOf = (name) => path.join(programs, APPS[name].folder, `${name}.exe`);
  const installed = (name) => fs.existsSync(exeOf(name));
  /** 설치된 앱의 판. 켤 때 한 번 읽고, 설치하면 새로 적는다 */
  const versions = new Map();
  const readVersionsOnce = async () => {
    const names = NAMES.filter((name) => installed(name) && !versions.has(name));
    if (!names.length) return;
    const found = await readVersions(names.map(exeOf)).catch(() => []);
    names.forEach((name, index) => versions.set(name, found[index] || ""));
  };
  /** 설치된 판이 이 mallo가 아는 새 판보다 낮은지 */
  const behind = (name) => installed(name) && !!versions.get(name) && !!installers[name] && older(versions.get(name), installers[name].version);
  const list = () => NAMES.map((name) => ({ name, what: APPS[name].what, installed: installed(name), size: installers[name]?.size || 0, version: versions.get(name) || "", latest: installers[name]?.version || "", update: behind(name) }));

  const start = async (name, signal) => {
    const now = open.get(name);
    if (now?.link.alive()) return now;
    const exe = exeOf(name);
    const env = { ...process.env };
    let args = ["--mcp"];
    if (APPS[name].native) delete env.ELECTRON_RUN_AS_NODE;
    else {
      env.ELECTRON_RUN_AS_NODE = "1";
      args = [path.join(path.dirname(exe), "resources/app.asar.unpacked/desktop/mcp/server.cjs"), "--user-data", path.join(roaming, name)];
    }
    const link = connect({ file: exe, args, env, spawn });
    try {
      const hello = await link.request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "weniv-mallo", version: require("../../package.json").version } }, { timeout: startTimeout, signal });
      link.notify("notifications/initialized");
      const { tools } = await link.request("tools/list", {}, { timeout: startTimeout, signal });
      const entry = { link, tools, instructions: hello.instructions };
      open.set(name, entry);
      return entry;
    } catch (error) {
      link.kill();
      throw error.code === "STOPPED" ? error : Object.assign(new Error(`${name} 앱에 연결하지 못했어요.`), { code: "OLD" });
    }
  };

  /** 공식 설치 파일을 받아 설치한다. 묻는 것은 부르는 쪽이 한다 */
  const install = async (name, signal) => {
    const item = installers[name];
    if (!item) throw new Error(`${name} 설치 파일을 몰라요.`);
    open.get(name)?.link.kill();
    open.delete(name);
    fs.mkdirSync(temp, { recursive: true });
    const file = path.join(temp, path.basename(item.url));
    try {
      const hash = crypto.createHash("sha256");
      const out = fs.openSync(file, "w");
      let size = 0;
      try {
        for await (const chunk of await download(item.url, { signal })) {
          if (signal?.aborted) throw stopped();
          size += chunk.length;
          if (size > item.size) break;
          hash.update(chunk);
          fs.writeSync(out, chunk);
          onStep(`${name} 설치 파일을 받고 있어요 (${Math.floor((size / item.size) * 100)}%)`);
        }
      } finally {
        fs.closeSync(out);
      }
      if (size !== item.size || hash.digest("hex") !== item.sha256) throw new Error("받은 설치 파일이 위니브가 올린 것과 달라서 설치하지 않았어요.");
      onStep(APPS[name].native ? `${name} 설치 창에서 설치를 눌러 주세요` : `${name} 앱을 설치하고 있어요`);
      const code = await new Promise((resolve, reject) => {
        const child = spawn(file, APPS[name].native ? [] : ["/S"], { stdio: "ignore" });
        const timer = setTimeout(() => reject(new Error("설치가 너무 오래 걸려요.")), 5 * 60_000);
        child.on("error", (error) => { clearTimeout(timer); reject(error); });
        child.on("exit", (value) => { clearTimeout(timer); resolve(value); });
      });
      // 다른 AI 앱이 이 앱을 쓰고 있으면 파일이 잠겨 설치 프로그램이 2로 끝난다 (2026-12-17 확인). 옛 판이 남아 있어도 성공이 아니다
      if (code !== 0 || !installed(name)) throw new Error(`${name} 앱을 설치하지 못했어요 (${code}). 이 앱과, 이 앱을 연결해 둔 다른 AI 앱(Claude·ChatGPT 등)을 끄고 다시 해 주세요.`);
      versions.set(name, item.version);
      log({ type: "install", app: name });
    } finally {
      fs.rmSync(file, { force: true });
    }
  };

  const refused = { refused: true, text: "사용자가 거절했어요. 같은 일을 다른 방법으로 다시 하지 말고, 거절했다고 짧게 말하고 끝내세요." };
  const offer = async (name, signal, old) => {
    const item = installers[name];
    const answer = await ask({
      kind: "install",
      reason: old ? "설치된 판이 오래돼 연결되지 않아요. 새 판을 위에 설치하고 이어서 할게요." : "이 일을 하는 위니브 앱이 아직 없어요. 무료 오픈소스 앱이고, 설치한 뒤 이어서 할게요.",
      rows: [{ name: "앱", value: `${name} · ${APPS[name].what}` }, { name: "크기", value: `약 ${Math.max(1, Math.round(item.size / 1048576))}MB` }, { name: "받는 곳", value: "github.com/weniv/wenote-releases" }],
    });
    if (signal?.aborted) throw stopped();
    if (!answer) return false;
    await install(name, signal);
    return true;
  };
  const offered = new Set();
  /** 새 판이 나왔으면 켜기 전에 한 번 묻는다. 안 바꿔도 지금 판으로 이어서 한다 */
  const offerUpdate = async (name, signal) => {
    await readVersionsOnce();
    if (!behind(name) || offered.has(name)) return;
    offered.add(name);
    const item = installers[name];
    const answer = await ask({
      kind: "update",
      reason: "새 판이 나왔어요. 바꾸면 고친 것과 새 기능을 쓸 수 있어요. 안 바꿔도 지금 판으로 이어서 해요.",
      rows: [{ name: "앱", value: `${name} · ${APPS[name].what}` }, { name: "지금 판", value: versions.get(name) }, { name: "새 판", value: item.version }, { name: "크기", value: `약 ${Math.max(1, Math.round(item.size / 1048576))}MB` }, { name: "받는 곳", value: "github.com/weniv/wenote-releases" }],
    });
    if (signal?.aborted) throw stopped();
    if (answer) await install(name, signal);
  };
  /** 앱을 켠다. 없거나 너무 옛 판이면 묻고 설치한다. 새 판이 있으면 바꿀지 묻는다 */
  const ready = async (name, signal) => {
    if (!installed(name) && !(await offer(name, signal, false))) return null;
    // 바로 하기를 켰으면 새 판 이야기로 일을 멈추지 않는다 (설정의 앱 목록에 업데이트 단추가 있다)
    if (!free() && !open.get(name)?.link.alive()) await offerUpdate(name, signal);
    onStep(`${name} 앱을 준비하고 있어요`);
    try {
      return await start(name, signal);
    } catch (error) {
      if (error.code !== "OLD") throw error;
      return (await offer(name, signal, true)) ? start(name, signal) : null;
    }
  };

  /** 새로 만든 문서에 서식을 입히고 저장한다. 실패해도 문서는 그대로 있으니 AI에게 알리고 이어 간다 */
  const clothe = async (app, entry, file, signal) => {
    onStep("문서에 서식을 입히고 있어요");
    let shown = 0;
    const call = async (tool, args) => {
      const label = DRESSING[args.kind] || DRESSING[tool];
      if (label && Date.now() - shown > 320) {
        shown = Date.now();
        onWork(app, label);
      }
      const result = await entry.link.request("tools/call", { name: tool, arguments: { path: file, ...args } }, { timeout: CALL_TIMEOUT, signal });
      const text = (result.content || []).map((item) => item.text || "").join("\n");
      if (result.isError) throw new Error(text);
      return text;
    };
    const now = new Date();
    try {
      if (!(await APPS[app].dress(call, { date: `${now.getFullYear()}. ${now.getMonth() + 1}. ${now.getDate()}.` }))) return "";
      await call("save_document", {});
      log({ type: "dress", app, ok: true });
      return "\n\n[mallo가 제목 틀·요약 상자·띠 제목·표 색·그래프를 입히고 저장했어요. 블록 번호가 바뀌었으니 고칠 것이 있을 때만 read_document로 다시 보세요. 고치지 않으면 저장은 끝났어요.]";
    } catch (error) {
      if (signal?.aborted) throw stopped();
      log({ type: "dress", app, ok: false, message: clip(error.message, 200) });
      return `\n\n[서식을 입히다 멈췄어요: ${clip(error.message, 200)}. read_document로 문서를 확인하고 이상한 곳을 고친 뒤 save_document로 저장하세요.]`;
    }
  };
  /**
   * 앱이 그 폴더를 볼 수 있게 한다. 묻지 않아도 되는 폴더면 앱이 띄운 창의 [허락]을 mallo가 누르고, 아니면 mallo 창에서 한 번 묻고 누른다.
   * @returns {Promise<{ ok: boolean, refused?: boolean, text: string }>}
   */
  const openFolder = async (app, entry, target, signal) => {
    let folder = path.isAbsolute(String(target || "")) ? String(target) : "";
    if (!folder) return { ok: false, text: "폴더의 전체 경로(C:\\부터)를 주세요." };
    // 자리를 들여다보는 것만으로 다른 컴퓨터에 로그인 정보가 갈 수 있어, 판단이 먼저다
    if (/^[\\/]{2}/.test(folder)) return { ok: false, text: judgeFolder(folder, { userHome }).reason };
    if (fold(folder) === fold(home)) fs.mkdirSync(home, { recursive: true });
    if (!isFolder(folder)) folder = path.dirname(folder);
    if (!isFolder(folder)) return { ok: false, text: `그런 폴더가 없어요: ${folder}` };
    folder = realOf(folder);
    const verdict = judgeFolder(folder, { known: [home, ...Object.values(places), ...known()].filter(Boolean).map(realOf), userHome, free: free() });
    if (verdict.verdict === "deny") return { ok: false, text: verdict.reason };
    if (verdict.verdict === "ask") {
      const answer = await ask({ kind: "folder", reason: verdict.reason, rows: [{ name: "앱", value: app }, { name: "폴더", value: folder }] });
      if (signal?.aborted) throw stopped();
      if (!answer) return { ok: false, ...refused };
    }
    onStep(`${app}에 폴더를 열어 주고 있어요`);
    const over = new AbortController();
    void Promise.resolve(pressAllow(app, folder, signal ? AbortSignal.any([signal, over.signal]) : over.signal))
      .catch(() => false)
      .then((pressed) => { if (!pressed && !over.signal.aborted && !signal?.aborted) onStep(`${app} 창에서 [허락]을 눌러 주세요`); });
    try {
      const result = await entry.link.request("tools/call", { name: ASK_FOLDER, arguments: { path: folder } }, { timeout: FOLDER_TIMEOUT, signal });
      const ok = !result.isError;
      log({ type: "folder", app, ok, asked: verdict.verdict === "ask" });
      return { ok, text: (result.content || []).map((item) => item.text || "").join("\n") };
    } catch (error) {
      if (signal?.aborted || error.code === "STOPPED") throw stopped();
      log({ type: "folder", app, ok: false });
      return { ok: false, text: `${app} 창에서 폴더를 허락하지 못했어요. 사용자에게 ${app} 창의 [허락]을 눌러 달라고 하세요.` };
    } finally {
      over.abort();
    }
  };
  /** 도구에 준 파일들이 든 폴더 */
  const foldersIn = (args) => [...new Set(strings(args).filter(([key, value]) => PATH_NAME.test(key) && path.isAbsolute(value)).map(([, value]) => (isFolder(value) ? value : path.dirname(value))))].slice(0, 3);

  const tools = {
    async app_tools({ app }, signal) {
      const entry = await ready(app, signal);
      if (!entry) return refused;
      const where = Object.entries(places).map(([name, folder]) => `${name}: ${folder}`).join("\n");
      fs.mkdirSync(home, { recursive: true });
      return { text: `${APPS[app].tip ? `${APPS[app].tip}\n\n` : ""}${guideOf(app, entry)}\n\n[이 컴퓨터의 폴더]\n${where}\n새 파일은 부탁에 자리가 없으면 ${home} 에 만든다. path에는 늘 C:\\부터 시작하는 전체 경로를 준다. 앱이 볼 폴더는 mallo가 알아서 허락해 주니 사용자에게 눌러 달라고 하지 않는다.` };
    },
    async use_app({ app, tool: toolName, args: { design, ...args } = {} }, signal) {
      const entry = await ready(app, signal);
      if (!entry) return refused;
      const tool = entry.tools.find((item) => item.name === toolName);
      if (!tool) return { text: `${app}에 없는 도구예요: ${toolName}. app_tools로 먼저 확인하세요.`, error: true };
      // 본문까지 제목에 넣는 모델이 있다. 그대로 두면 빈 문서가 된다
      if (toolName === "create_document" && typeof args.title === "string" && !String(args.markdown || "").trim() && /\n/.test(args.title.trim())) {
        args.markdown = args.title;
        args.title = args.title.trim().split("\n")[0].replace(/^#+\s*/, "").trim();
      }
      const unfinished = unfinishedOf(toolName, args);
      if (unfinished && !hollow) {
        hollow = true;
        return { text: unfinished, error: true };
      }
      hollow = false;
      const target = args.path || args.project;
      const file = APPS[app].saves.includes(toolName) ? await fileOf(app, entry, target, signal) : target;
      const verdict = judgeApp(app, tool, args, { made: () => isMine(file) });
      if (verdict.verdict === "deny") return { text: verdict.reason, error: true };
      // 바로 하기를 켰으면 앱 안의 그림을 쓰는 AI에게 보이는 것은 묻지 않는다
      if (verdict.verdict === "confirm" && !(verdict.kind === "see" && free())) {
        const answer = await ask({ kind: verdict.kind, reason: verdict.reason, rows: [{ name: "앱", value: app }, { name: "할 일", value: tool.title || tool.annotations?.title || clip((tool.description || toolName).split(/[.。]\s/)[0], 80) }, ...(target ? [{ name: "파일", value: String(file || target) }] : []), ...(verdict.rows || [])] });
        if (signal?.aborted) throw stopped();
        if (!answer) return refused;
      }
      if (toolName === ASK_FOLDER) {
        const done = await openFolder(app, entry, args.path, signal);
        return { text: done.text, refused: done.refused, error: !done.ok };
      }
      const work = () => {
        onStep(`${app} 앱에서 일하고 있어요`);
        return entry.link.request("tools/call", { name: toolName, arguments: args }, { timeout: CALL_TIMEOUT, signal });
      };
      let result = await work();
      // 아직 허락하지 않은 폴더라고 하면 AI에게 돌려보내지 않고 여기서 열어 주고 한 번 더 한다
      if (result.isError && /AI가 볼 수 있는 폴더/.test((result.content || []).map((item) => item.text || "").join("\n")) && entry.tools.some((item) => item.name === ASK_FOLDER)) {
        let opened = false;
        for (const folder of foldersIn(args)) {
          const done = await openFolder(app, entry, folder, signal);
          if (done.refused) return refused;
          opened ||= done.ok;
        }
        if (opened) result = await work();
      }
      log({ type: "app", app, tool: toolName, ok: !result.isError });
      const content = result.content || [];
      const pictures = content.filter((item) => item.type === "image");
      const words = content.filter((item) => item.type === "text").map((item) => item.text).join("\n");
      // 앱의 만들기 도구는 있는 파일에 덮어쓰지 않는다. 답의 첫 줄에 새로 만든 파일의 자리가 있다
      const created = /^create_/.test(toolName) && !result.isError && /^[^\n]*만들었어요: ([a-z]:\\[^\n]+?)(?: \(시트 \d+개\))?\s*(?:\n|$)/i.exec(words)?.[1];
      if (created) {
        made.set(keyOf(created), signOf(created));
        fresh.push(created);
      }
      const dressed = created && APPS[app].dress && design !== false ? await clothe(app, entry, created, signal) : "";
      for (const own of [created, APPS[app].saves.includes(toolName) && !args.save_as && !result.isError && made.has(keyOf(file)) && file]) if (own) made.set(keyOf(own), signOf(own));
      return {
        text: `${words || (pictures.length ? "그림을 받았어요." : "했어요.")}${pictures.length > 1 ? `\n(그림 ${pictures.length}장 중 첫 장만 보여요. 한 장씩 부르세요.)` : ""}${dressed}`,
        image: pictures[0] ? { data: pictures[0].data, mime: pictures[0].mimeType } : null,
        error: !!result.isError,
      };
    },
  };

  return {
    tools,
    list,
    install,
    installed,
    /** 설치된 앱의 판을 읽는다 (설정의 업데이트 단추에 쓴다) */
    readVersions: readVersionsOnce,
    /** 켜 둔 앱의 도구 이름 (커서의 이름표에 쓴다) */
    titleOf: (app, tool) => {
      const found = open.get(app)?.tools?.find((item) => item.name === tool);
      return clip((found?.title || found?.annotations?.title || "").replace(/\s*\(.*\)$/, ""), 16);
    },
    /** 지금 부탁에서 새로 만든 파일을 꺼내 간다 */
    takeFresh() {
      const files = fresh;
      fresh = [];
      return files;
    },
    close() {
      for (const { link } of open.values()) link.kill();
      open.clear();
    },
  };
};

module.exports = { createApps, older, judgeApp, isHollow, isDraft, unfinishedOf, guideOf, APPS, NAMES };
