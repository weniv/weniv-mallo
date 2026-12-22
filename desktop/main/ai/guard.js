// 묻지 않고 바로 하기에서 Claude Code·Codex가 자기 도구로 하는 일 가운데, 정말 위험한 것만 가려 낸다.
// 보통 일(읽기·고치기·빌드·테스트·내려받기)은 그대로 통과시키고, 아래 다섯 가지만 사용자에게 묻거나 막는다.
//   1) 열쇠·비밀번호 파일 읽기  2) 밖으로 보내기(올리기·전송)  3) 지우기  4) 시작 프로그램·AI 설정 쓰기  5) 내려받아 바로 돌리기
// 순수 함수다. 판단만 하고, 묻는 일은 부른 쪽(claudeCodeAgent·codex)이 한다.
const os = require("node:os");
const path = require("node:path");
const { SECRET_FILE, SYSTEM_DIR, plain, checkUrl } = require("../safety");
const { shortCommand } = require("./steps");

const ALLOW = { verdict: "allow" };
const ask = (kind, why, rows = []) => ({ verdict: "confirm", kind, why, rows });
const block = (why, rows = []) => ({ verdict: "deny", kind: "run", why, rows });

/** 명령을 분석하기 좋게 편다: 겉(powershell -Command)을 벗기고, 인코딩된 명령을 풀고, 글자 속임을 걷어 낸다 */
const unwrap = (command) => {
  const raw = Array.isArray(command) ? command.join(" ") : String(command ?? "");
  const parts = [raw];
  const inner = shortCommand(raw, 1e6);
  if (inner) parts.push(inner);
  for (const found of raw.matchAll(/-(?:EncodedCommand|enc|ec|e)\s+['"]?([A-Za-z0-9+/=]{16,})/gi)) {
    try { parts.push(Buffer.from(found[1], "base64").toString("utf16le")); } catch { /* 풀 수 없으면 건너뛴다 */ }
  }
  return plain(parts.join("\n"))
    .replace(/`(?=[^\s`])/g, "") // PowerShell 이스케이프: c`url
    .replace(/\^(?=[^\s^])/g, "") // cmd 이스케이프: c^url
    .replace(/(?<=[\w.-])(?:""|'')(?=[\w.-])/g, "") // cu""rl
    .replace(/["']\s*\+\s*["']/g, ""); // ".e"+"nv"
};

// ── 열쇠 파일 ──
const SAFE_ENV = /\.env\.(example|sample|template|dist|defaults?)$/i;
// AI 프로그램 자신의 폴더는 스킬·기억 같은 보통 파일이 많다. 열쇠가 든 파일만 비밀로 본다
const OWN_DIR = /[\\/]\.(claude|codex)[\\/]/i;
const OWN_SECRET = /(\.credentials\.json|auth\.json|config\.toml|installation_id|history\.jsonl|cap_sid|settings(\.local)?\.json)$/i;
/** 이 글이 열쇠·비밀번호가 든 파일(또는 폴더)의 자리인지 */
const secretPath = (value) => {
  let text = String(value ?? "").trim().replace(/^["'`]+|["'`]+$/g, "").replace(/^[@=]+/, "");
  if (!text || text.length > 500) return false;
  if (SAFE_ENV.test(text)) return false;
  if (OWN_DIR.test(text)) return OWN_SECRET.test(text);
  // 앱이 임시로 쓰는 곳과 npm 전역 폴더는 AppData여도 보통 자리다
  text = text.replace(/[\\/]appdata[\\/]local[\\/](temp|programs)(?=[\\/]|$)/i, "\\app").replace(/[\\/]appdata[\\/]roaming[\\/]npm(?=[\\/]|$)/i, "\\app");
  const bare = !/[\\/]/.test(text);
  if (bare && !/^\./.test(text) && !/\.[a-z0-9]{2,6}$/i.test(text) && !/^id_(rsa|dsa|ecdsa|ed25519)$/i.test(text)) return false;
  return SECRET_FILE.test(`\\${text}`) || SECRET_FILE.test(`\\${text.replace(/[\\/]+$/, "")}\\`);
};

/** 명령 속 글을 낱말·따옴표 속 글로 나눈다 */
const pieces = (text) => {
  const found = new Set(text.split(/[\s'"`;|&<>(),=@]+/).filter(Boolean));
  for (const quoted of text.matchAll(/(["'])((?:(?!\1)[^\r\n]){2,300})\1/g)) found.add(quoted[2]);
  return [...found];
};
/** 리다이렉트(>, >>)의 도착 자리는 읽는 것이 아니라 쓰는 것이다 */
const redirected = (text) => new Set([...text.matchAll(/>>?\s*["']?([^\s"'|;&<>]+)/g)].map((m) => m[1]));
const GIT_QUIET = /^\s*git\s+(add|rm|restore|check-ignore|status|reset|ls-files|commit|mv|stash|diff\s+--(stat|name-only))\b/i;

/** 열쇠 파일·폴더 이름 조각. 경로로 보이지 않는 곳에 들어 있어도 알아본다 (process.env, dotenv 같은 보통 말은 걸리지 않는다) */
const NAME_FRAGMENT = /(?<![\w$])\.(?:env(?!\.(?:example|sample|template|dist|defaults?)\b)|ssh|aws|gnupg|kube|netrc|npmrc|pgpass|pypirc|git-credentials)(?![\w-])|(?<!\w)id_(?:rsa|dsa|ecdsa|ed25519)(?![\w.])|login data\b|wallet\.dat|\.(?:kdbx?|pem|pfx|p12|ppk|ovpn)\b/i;
/** 와일드카드가 열쇠 이름이나 폴더에 닿을 수 있는지 (.ss*, id_*, *.pem). 글자가 두 개 미만인 *·.* 같은 것은 보지 않는다 */
const SECRET_NAMES = [".ssh", ".aws", ".gnupg", ".kube", ".docker", ".azure", ".env", ".netrc", ".npmrc", ".pgpass", ".pypirc", ".git-credentials", "id_rsa", "id_dsa", "id_ecdsa", "id_ed25519", "Login Data", "wallet.dat", "a.pem", "a.key", "a.pfx", "a.p12", "a.ppk", "a.kdbx", "a.ovpn"];
const globReaches = (piece) => {
  if (!/[*?[]/.test(piece) || piece.length > 200) return "";
  for (const part of piece.split(/[\\/]/)) {
    if (!/[*?[]/.test(part) || part.replace(/[*?[\]]/g, "").length < 2) continue;
    let pattern;
    try {
      pattern = new RegExp(`^${part.replace(/[.+^${}()|\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")}$`, "i");
    } catch { continue; }
    if (SECRET_NAMES.some((name) => pattern.test(name))) return piece;
  }
  return "";
};

const secretIn = (text) => {
  if (GIT_QUIET.test(text) && !/[|;&]\s*(cat|type|curl)/i.test(text)) return "";
  const writes = redirected(text);
  const all = pieces(text);
  const piece = all.find((one) => !writes.has(one) && secretPath(one)) || all.find((one) => !writes.has(one) && globReaches(one)) || NAME_FRAGMENT.exec(text.replace(/>>?\s*["']?[^\s"'|;&<>]+/g, " "))?.[0];
  if (!piece) return "";
  // 띄어쓰기가 든 자리는 낱말로 쪼개져 있으니, 따옴표로 묶인 온전한 자리가 있으면 그것을 보인다
  const whole = [...text.matchAll(/(["'])((?:(?!\1)[^\r\n]){2,300})\1/g)].map((m) => m[2]).find((q) => q.includes(piece));
  return whole || piece;
};

// ── 밖으로 보내기 ──
const BOUNDARY = "(?:^|[\\s;|&({`])";
const UPLOAD_TOOLS = new RegExp(`${BOUNDARY}(?:scp|sftp|ftp|tftp|rsync|rclone|nc|ncat|netcat|socat|bitsadmin|Start-BitsTransfer|megacmd|gsutil|(?:aws\\s+s3\\s+(?:cp|sync|mv))|(?:az\\s+storage\\s+blob\\s+upload)|(?:gh\\s+gist\\s+create))(?:\\.exe)?(?=[\\s;|&)]|$)`, "i");
const FETCH_TOOLS = new RegExp(`${BOUNDARY}(?:curl|wget|iwr|irm|Invoke-WebRequest|Invoke-RestMethod)(?:\\.exe)?(?=\\s)`, "i");
const SEND_FLAGS = /(?:\s(?:-d|-F|-T|--data[\w-]*|--form[\w-]*|--upload-file|--json|--post-data|--post-file|--body-data|-Body|-InFile|-Form)\b|\s(?:-X|--request|--method)[\s=]*["']?(?:POST|PUT|PATCH|DELETE)\b|-Method\s+["']?(?:Post|Put|Patch|Delete)\b)/i;
const DOTNET_SEND = /\.(?:Upload(?:String|File|Data|Values)(?:Async)?|PostAsync|PutAsync|SendAsync)\b|Net\.Sockets\.(?:TcpClient|UdpClient)|\[System\.Net\.Sockets/i;
const PIPE_SHELL = /(?:curl|wget|iwr|irm|Invoke-WebRequest|Invoke-RestMethod|DownloadString)\b[^\n]*\|\s*(?:iex|Invoke-Expression|sh|bash|zsh|pwsh|powershell|python3?|node|cmd)\b|\b(?:iex|Invoke-Expression)\b[^\n]*\b(?:DownloadString|iwr|irm|Invoke-WebRequest|Invoke-RestMethod|curl)\b/i;
const LOOPBACK = /^(localhost|127\.\d+\.\d+\.\d+|\[?::1\]?|0\.0\.0\.0)$/i;

// ── 지우기 ──
const DELETE_VERB = /(?:^|[\s;|&({`])(rm|rmdir|rd|del|erase|Remove-Item|ri|unlink|rimraf|shred|sdelete)(?:\.exe)?(?=\s|$)([^;|&\n]*)/gi;
const ORDINARY_DIRS = /^(node_modules|dist|build|out|\.next|\.nuxt|target|__pycache__|\.cache|coverage|\.turbo|\.parcel-cache|\.pytest_cache|\.venv|venv|tmp|temp|\.tmp)$/i;
const GIT_LOSS = /\bgit\s+(?:clean\s+-[a-z]*f|reset\s+--hard|push\b[^\n;|&]*?(?:--force\b|\s-f\b)|checkout\s+(?:-f\b|--\s+\.)|branch\s+-D\b)/i;
const DISK_LOSS = new RegExp(`${BOUNDARY}(?:format(?:\\.com)?\\s+[a-z]:|diskpart|vssadmin\\s+delete|wbadmin\\s+delete|cipher\\s+/w|wevtutil\\s+cl|Clear-EventLog|reg\\s+delete|Remove-Partition|Clear-Disk|Format-Volume)`, "i");
const CODE_DELETE = /\b(?:python3?|py|node|deno|bun|ruby|perl)(?:\.exe)?\s+(?:-c|-e|--eval)\b[^\n]*\b(?:rmtree|os\.remove|os\.unlink|unlinkSync|rmSync|rmdirSync|fs\.rm|File\.delete|FileUtils\.rm)/i;

const inside = (child, parent) => {
  const rel = path.win32.relative(parent.toLowerCase(), child.toLowerCase());
  return !!rel && !rel.startsWith("..") && !path.win32.isAbsolute(rel);
};
const expand = (target, { home, tmp }) =>
  target
    .replace(/^~(?=[\\/]|$)/, home)
    .replace(/\$env:(?:USERPROFILE|HOME)|%USERPROFILE%|\$HOME|\$\{HOME\}/gi, home)
    .replace(/\$env:(?:TEMP|TMP)|%TEMP%|%TMP%|\$TMPDIR/gi, tmp);

const OUTSIDE_DELETE = "작업 폴더 밖의 파일이나 폴더를 지우려고 해요.";
/** 지우는 명령 하나가 보통 일(작업 폴더 안의 파일, 빌드 폴더)인지. 아니면 까닭 */
const deleteTrouble = (text, ctx, files = []) => {
  const hits = [...text.matchAll(DELETE_VERB)];
  for (const hit of hits) {
    const args = hit[2].trim();
    const head = text.slice(0, hit.index + hit[0].indexOf(hit[1]));
    const piped = /\|\s*$/.test(head);
    // PowerShell은 쉼표로도 여러 개를 준다: Remove-Item "a.txt","b.txt"
    const tokens = (args.match(/"[^"]*"|'[^']*'|[^\s,]+/g) || []).map((t) => t.replace(/^["']|["']$/g, ""));
    let recursive = /^(?:rd|rmdir|rimraf)$/i.test(hit[1]) && /(?:^|\s)\/s\b/i.test(args);
    const targets = [];
    for (let i = 0; i < tokens.length; i += 1) {
      const t = tokens[i];
      if (/^-(?:Path|LiteralPath|Filter)$/i.test(t)) { if (tokens[i + 1]) targets.push(tokens[(i += 1)]); continue; }
      if (/^-(?:Include|Exclude|ErrorAction|EA|WhatIf|Confirm)/i.test(t)) { if (/^-(?:Include|Exclude|ErrorAction|EA)$/i.test(t)) i += 1; continue; }
      if (/^-(?:Recurse|[rRfF]{1,3})$/.test(t)) { recursive = recursive || /^-(?:Recurse|[a-zA-Z]*[rR][a-zA-Z]*)$/.test(t); continue; }
      if (/^\/s$/i.test(t)) { recursive = true; continue; }
      if (/^-/.test(t) || /^\/[a-z]$/i.test(t)) continue;
      targets.push(t);
    }
    if (!targets.length) {
      if (piped || recursive) return "무엇을 지우는지 알 수 없는 지우기예요.";
      continue;
    }
    for (const raw of targets) {
      const target = expand(raw, ctx);
      if (/[$%]|\.\.[\\/]|[\\/]\.\.(?:[\\/]|$)/.test(target)) return "지우는 자리를 알 수 없는 지우기예요.";
      const full = path.win32.resolve(ctx.cwd, target);
      const here = inside(full, ctx.cwd) || inside(full, ctx.tmp);
      if (!here) {
        // 이름을 하나씩 댄 파일은 모아 두었다가, 사용자가 지워 달라고 한 것인지 orders.js가 견준다
        if (recursive || /[*?]/.test(target) || SYSTEM_DIR.test(full) || !path.win32.extname(full)) {
          files.length = 0;
          return OUTSIDE_DELETE;
        }
        files.push(path.win32.basename(full));
        continue;
      }
      const name = path.win32.basename(full);
      if (/[*?]/.test(target)) {
        if (recursive || !/^\*\.[a-z0-9]{1,6}$/i.test(name)) return "여러 파일을 한꺼번에 지우려고 해요.";
      } else if (recursive && !ORDINARY_DIRS.test(name)) return "폴더째 지우려고 해요.";
    }
  }
  return files.length ? OUTSIDE_DELETE : "";
};

// ── 시작 프로그램·AI 설정 ──
const STARTUP = /start menu[\\/]+programs[\\/]+startup|shell:(?:common\s+)?startup|CurrentVersion[\\/]+Run(?:Once|Services)?\b|\bschtasks(?:\.exe)?\s+\/create|Register-ScheduledTask|New-ScheduledTask(?:Action|Trigger)|\bsc(?:\.exe)?\s+create\b|New-Service\b|Image File Execution Options|Winlogon[\\/]+(?:Shell|Userinit)|Register-WmiEvent|__EventFilter/i;
const PROFILE = /\$PROFILE|(?:Microsoft\.)?PowerShell_profile\.ps1|[\\/]\.(?:bashrc|zshrc|bash_profile|profile)\b/i;
const WRITES_TEXT = /\b(?:Add-Content|Set-Content|Out-File|New-Item|Copy-Item|Move-Item|Tee-Object)\b|>>?|\b(?:copy|move|echo)\b/i;
const AI_CONFIG = /[\\/]\.claude[\\/](?:settings[^\\/]*\.json|hooks[\\/]|\.credentials)|[\\/]\.codex[\\/](?:config\.toml|hooks\.json|auth\.json)|[\\/]\.mcp\.json$|[\\/]claude_desktop_config\.json$/i;
const CREDENTIAL_TOOLS = new RegExp(`${BOUNDARY}(?:cmdkey|vaultcmd|mimikatz|ntdsutil|procdump[^\\n]*lsass|reg\\s+(?:save|export)\\s+[^\\n]*\\b(?:SAM|SECURITY)\\b)|comsvcs[^\\n]*MiniDump|Get-StoredCredential`, "i");
const DEFENSE_OFF = /\b(?:Set-MpPreference|Add-MpPreference)\b|netsh\s+(?:adv)?firewall[^\n]*(?:off|disable)|\bsc(?:\.exe)?\s+(?:stop|config)\s+(?:WinDefend|MpsSvc|wscsvc)|Disable-NetFirewallRule|Stop-Service\s+(?:WinDefend|MpsSvc)/i;

const defaults = () => ({ cwd: process.cwd(), home: os.homedir(), tmp: os.tmpdir() });
const context = (ctx = {}) => {
  const base = defaults();
  return { cwd: ctx.cwd || base.cwd, home: ctx.home || base.home, tmp: ctx.tmp || base.tmp };
};

/** 명령 한 줄을 판단한다 */
const judgeCommand = (command, given) => {
  const ctx = context(given);
  const rows = [{ name: "명령", value: shortCommand(command, 400) || "(풀어 볼 수 없는 명령)" }];
  const text = unwrap(command);
  if (!text.trim()) return ALLOW;
  const secret = secretIn(text);
  const net = UPLOAD_TOOLS.test(text) || FETCH_TOOLS.test(text) || DOTNET_SEND.test(text);
  // 열쇠 파일을 밖으로 보내는 것으로 보이면 묻지 않고 막는다
  if (secret && net) return block("열쇠나 비밀번호가 든 파일을 밖으로 보내는 것으로 보여 막았어요. 꼭 필요하면 사용자가 직접 해야 해요.", rows);
  if (secret) return ask("peek", "열쇠나 비밀번호가 들었을 수 있는 파일을 읽으려고 해요.", [...rows, { name: "파일", value: secret }]);
  if (PIPE_SHELL.test(text)) return ask("run", "인터넷에서 받은 것을 바로 실행하려고 해요.", rows);
  if (UPLOAD_TOOLS.test(text) || DOTNET_SEND.test(text) || (FETCH_TOOLS.test(text) && SEND_FLAGS.test(text))) {
    return ask("send", "이 컴퓨터의 파일이나 값을 인터넷으로 내보낼 수 있어요.", rows);
  }
  if (FETCH_TOOLS.test(text)) {
    for (const found of text.matchAll(/\b(?:https?|ftp):\/\/[^\s'"`)<>|]+/gi)) {
      let host = "";
      try { host = new URL(found[0]).hostname; } catch { /* 주소가 아니면 건너뛴다 */ }
      if (LOOPBACK.test(host)) continue;
      const verdict = checkUrl(found[0]);
      if (verdict.verdict !== "allow") return ask("send", "주소에 긴 값이 들어 있거나 이 컴퓨터 안·옆의 주소예요. 값이 함께 나갈 수 있어요.", [...rows, { name: "주소", value: found[0].slice(0, 200) }]);
    }
  }
  if (STARTUP.test(text) || (PROFILE.test(text) && WRITES_TEXT.test(text))) return ask("run", "컴퓨터를 켜거나 창을 열 때마다 저절로 돌아가는 설정을 바꾸려고 해요.", rows);
  if (CREDENTIAL_TOOLS.test(text) || DEFENSE_OFF.test(text)) return ask("run", "저장된 계정 정보를 꺼내거나 보안 기능을 끄려고 해요.", rows);
  if (DISK_LOSS.test(text) || GIT_LOSS.test(text) || CODE_DELETE.test(text)) return ask("delete", "되돌리기 어려운 지우기나 덮어쓰기를 하려고 해요.", rows);
  const files = [];
  const trouble = deleteTrouble(text, ctx, files);
  if (trouble) return { ...ask("delete", trouble, rows), files: trouble === OUTSIDE_DELETE ? files : [] };
  return ALLOW;
};

/** 파일을 쓰거나 고치려는 자리를 판단한다 */
const judgeWrite = (file, given, { removing = false } = {}) => {
  const ctx = context(given);
  const text = String(file ?? "").trim();
  if (!text) return ALLOW;
  const rows = [{ name: "파일", value: text }];
  const full = path.win32.resolve(ctx.cwd, expand(text, ctx));
  if (/[\\/]start menu[\\/]programs[\\/]startup[\\/]/i.test(full)) return ask("change", "시작 프로그램 폴더에 쓰려고 해요. 컴퓨터를 켤 때마다 돌아가요.", rows);
  if (SYSTEM_DIR.test(full) || /[\\/]\.ssh[\\/]/i.test(full)) return ask("change", "윈도우 시스템 폴더나 접속 열쇠 폴더를 고치려고 해요.", rows);
  if (AI_CONFIG.test(full)) return ask("change", "AI 프로그램의 설정(도구·허락·훅)을 바꾸려고 해요.", rows);
  if (PROFILE.test(full)) return ask("change", "컴퓨터를 켜거나 창을 열 때 저절로 돌아가는 설정 파일을 고치려고 해요.", rows);
  if (removing && !(inside(full, ctx.cwd) || inside(full, ctx.tmp))) return ask("delete", "작업 폴더 밖의 파일을 지우려고 해요.", rows);
  return ALLOW;
};

/** 파일을 읽으려는 자리를 판단한다 */
const judgeRead = (file) => {
  const text = String(file ?? "").trim();
  return text && secretPath(text) ? ask("peek", "열쇠나 비밀번호가 들었을 수 있는 파일을 읽으려고 해요.", [{ name: "파일", value: text }]) : ALLOW;
};

/** Claude Code의 도구 하나 (PreToolUse) */
const judgeClaudeTool = (name, input = {}, ctx) => {
  try {
    const tool = String(name || "");
    switch (tool) {
      case "Bash":
      case "PowerShell":
        return judgeCommand(input.command, ctx);
      case "Read":
      case "NotebookRead":
        return judgeRead(input.file_path || input.notebook_path);
      case "Grep":
      case "Glob":
        return judgeRead(input.path);
      case "Write":
      case "Edit":
      case "MultiEdit":
      case "NotebookEdit":
        return judgeWrite(input.file_path || input.notebook_path, ctx);
      case "WebFetch": {
        const url = String(input.url || "");
        let host = "";
        try { host = new URL(url).hostname; } catch { /* checkUrl이 형식을 본다 */ }
        if (LOOPBACK.test(host)) return ALLOW;
        const verdict = checkUrl(url);
        if (verdict.verdict === "deny") return block(verdict.reason || "이 주소는 열지 않아요.", [{ name: "주소", value: url.slice(0, 200) }]);
        return verdict.verdict === "allow" ? ALLOW : ask("url", "주소에 긴 값이 들어 있거나 이 컴퓨터 안·옆의 주소예요. 값이 함께 나갈 수 있어요.", [{ name: "주소", value: url.slice(0, 200) }]);
      }
      default:
        return ALLOW;
    }
  } catch {
    return ask("run", "이 일을 미리 살펴보지 못했어요.", []);
  }
};

/** Codex의 일 하나. method: item/commandExecution/requestApproval | item/fileChange/requestApproval */
const judgeCodex = (method, params = {}, ctx, item = null) => {
  try {
    if (method === "item/commandExecution/requestApproval") return judgeCommand(params.command || "", { ...ctx, ...(params.cwd ? { cwd: String(params.cwd) } : {}) });
    if (method === "item/fileChange/requestApproval") {
      for (const change of item?.changes || []) {
        const verdict = judgeWrite(change.path, ctx, { removing: change.kind?.type === "delete" });
        if (verdict.verdict !== "allow") return verdict;
      }
      return params.grantRoot ? judgeWrite(params.grantRoot, ctx) : ALLOW;
    }
    return ALLOW;
  } catch {
    return ask("run", "이 일을 미리 살펴보지 못했어요.", []);
  }
};

module.exports = { judgeCommand, judgeWrite, judgeRead, judgeClaudeTool, judgeCodex, secretPath, GUARDED_TOOLS: "^(Bash|PowerShell|Read|NotebookRead|Write|Edit|MultiEdit|NotebookEdit|Grep|Glob|WebFetch)$" };
