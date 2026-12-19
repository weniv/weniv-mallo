// Codex·Claude Code가 한 일을 대화 창의 기록 한 줄로 바꾼다. 어느 AI로 연결해도 같은 말로 보이게 한다.
// weniv mallo 자신의 도구(weniv-mallo)는 손이 직접 한 줄을 남기므로 여기서는 빼고 null을 돌려준다.
const fs = require("node:fs");
const SELF = "weniv-mallo";

const clip = (text, size = 90) => {
  const flat = String(text ?? "").replace(/\s+/g, " ").trim();
  return flat.length > size ? `${flat.slice(0, size - 1)}…` : flat;
};
/** claude_ai_Gmail → Gmail 처럼 이름 앞의 군더더기를 뗀다 */
const niceName = (name) => String(name || "").replace(/^claude[_-]ai[_-]/i, "").replace(/[_-]+/g, " ").trim() || "도구";
const baseName = (file) => String(file || "").split(/[\\/]/).filter(Boolean).pop() || "";
const host = (url) => {
  try {
    return new URL(String(url)).hostname;
  } catch {
    return clip(url, 60);
  }
};

/** 따옴표 하나를 걷어 낸다. 'a'' b' 처럼 겹친 작은따옴표는 하나로 */
const unquote = (value) => {
  const text = String(value || "").trim();
  if (text.length >= 2 && text.startsWith("'") && text.endsWith("'")) return text.slice(1, -1).replace(/''/g, "'");
  if (text.length >= 2 && text.startsWith('"') && text.endsWith('"')) return text.slice(1, -1).replace(/\\"/g, '"');
  return text;
};

/**
 * 셸 낱말 하나를 푼다: '…'는 그대로, "…"는 \" \\ \$ \` 만 풀고, 따옴표 밖 글은 그대로 이어 붙인다.
 * Codex가 작은따옴표가 든 명령을 '앞부분'"'따옴표 든 뒷부분"처럼 이어 붙여 보낼 때 쓴다. 끝까지 풀리지 않으면 null
 */
const decodeWord = (text) => {
  let out = "";
  for (let i = 0; i < text.length; ) {
    const char = text[i];
    if (char === "'") {
      const end = text.indexOf("'", i + 1);
      if (end < 0) return null;
      out += text.slice(i + 1, end);
      i = end + 1;
    } else if (char === '"') {
      i += 1;
      for (;;) {
        if (i >= text.length) return null;
        if (text[i] === '"') break;
        if (text[i] === "\\" && '"\\$`'.includes(text[i + 1] || "x")) i += 1;
        out += text[i];
        i += 1;
      }
      i += 1;
    } else {
      out += char;
      i += 1;
    }
  }
  return out;
};
/** 따옴표를 푼다. 처음과 끝이 같은 따옴표면 하나로 감싼 것이고, 아니면 이어 붙인 셸 낱말일 수 있다 */
const unwrapQuotes = (value) => {
  const text = String(value || "").trim();
  const first = text[0];
  if ((first === "'" || first === '"') && text.at(-1) !== first) {
    const word = decodeWord(text);
    if (word !== null) return { text: word, decoded: true };
  }
  return { text: unquote(text), decoded: false };
};

/** PowerShell(powershell·pwsh)로 감싼 명령은 안쪽만 보인다. 경로·옵션(-NoProfile 등)·따옴표는 걷어 낸다 */
const innerCommand = (text) => {
  const shell = /^\s*(?:"[^"]*(?:powershell|pwsh)(?:\.exe)?"|\S*(?:powershell|pwsh)(?:\.exe)?)\s+([\s\S]*)$/i.exec(text);
  if (shell) {
    let rest = shell[1];
    // -NoProfile -NonInteractive -ExecutionPolicy Bypass 같은 옵션을 건너뛴다
    for (;;) {
      const option = /^-(?:NoProfile|NoLogo|NonInteractive|NoExit|Sta|Mta)\b\s*/i.exec(rest) || /^-(?:ExecutionPolicy|EP|WindowStyle|InputFormat|OutputFormat|Version)\s+\S+\s*/i.exec(rest);
      if (!option) break;
      rest = rest.slice(option[0].length);
    }
    const command = /^-(?:Command|c)\s+([\s\S]*)$/i.exec(rest);
    if (command) return unwrapQuotes(command[1]);
    if (/^-(?:EncodedCommand|e|ec)\b/i.test(rest)) return { text: "", decoded: false };
    return unwrapQuotes(rest);
  }
  return { text: /^(?:cmd(?:\.exe)?\s+\/[cC]\s+)([\s\S]*)$/.exec(text)?.[1] || "", decoded: false };
};

/** 명령 한 줄을 읽을 수 있게. 풀지 못하면 빈 글(호출한 쪽이 '명령 실행'만 보인다) */
const shortCommand = (command, size = 90) => {
  const text = Array.isArray(command) ? command.join(" ") : String(command || "");
  const { text: inner, decoded } = innerCommand(text);
  // 풀었는데 비었으면(-EncodedCommand) 원문은 보이지 않는다
  if (!inner && /(?:powershell|pwsh)(?:\.exe)?"?\s/i.test(text)) return "";
  // 셸 낱말로 이미 푼 글은 그대로, 아니면 겉에 남은 \" \\ 이스케이프를 푼다
  return clip(decoded ? inner : (inner || text).replace(/\\"/g, '"').replace(/\\\\/g, "\\"), size);
};

/** 자주 쓰는 PowerShell 명령은 하는 일로 말한다 */
const SHELL_WORDS = [
  [/^(?:Set-Content|Add-Content|Out-File|New-Item)\b/i, "파일 만들기"],
  [/^(?:Get-Content|type|cat)\b/i, "파일 읽기"],
  [/^(?:Get-ChildItem|dir|ls)\b/i, "폴더 보기"],
  [/^(?:Select-String|rg|findstr)\b/i, "글 찾기"],
  [/^(?:Remove-Item|del|rm)\b/i, "지우기"],
  [/^(?:Copy-Item|Move-Item|copy|move)\b/i, "파일 옮기기"],
];
/** 앞에서 변수에 담는 줄($d = ...)은 건너뛰고 첫 명령을 본다 */
const firstWords = (short) => {
  const parts = short.split(/;\s*|\r?\n/).map((part) => part.trim()).filter(Boolean);
  return parts.find((part) => !/^\$\w+\s*=(?!=)/.test(part) && !/^\$ErrorActionPreference/i.test(part)) || parts[0] || short;
};
const commandStep = (command) => {
  const short = shortCommand(command, 400);
  if (!short) return "명령 실행";
  const first = firstWords(short);
  const found = SHELL_WORDS.find(([pattern]) => pattern.test(first));
  if (!found) return `명령 실행 · ${clip(short, 60)}`;
  // 파이프(|) 뒤는 거르는 말이라 대상이 아니다
  const head = first.split("|")[0];
  const target = /(?:-(?:LiteralPath|Path|FilePath)\s+)?['"]([^'"]+)['"]/.exec(head)?.[1] || /\s([^\s|;-][^\s|;]*)/.exec(head)?.[1] || "";
  return target ? `${found[1]} · ${baseName(target) || target}` : found[1];
};

/** 읽기만 하는 명령인가: 파일·폴더를 보고 글을 찾기만 한다 */
const READ_ONLY = /^(?:Get-ChildItem|Get-Content|Get-Item|Get-ItemProperty|Test-Path|Select-String|Resolve-Path|dir|ls|type|cat|findstr|rg)\b/i;
const WRITES = /[>;&`{]|\[[\w.]+\]::|\$\(|\b(?:Remove|Set|New|Move|Copy|Rename|Out|Add|Clear|Invoke|Start|Stop|Write|Expand|Compress)-|\b(?:iex|del|rm|rmdir|erase|move|copy|ren)\b/i;
/** 파이프 뒤에 와도 파일을 쓰지 않는, 걸러서 보여 주기만 하는 명령 (tee·sc·ni·mv 같은 별칭은 파일을 쓰므로 여기 없다) */
const FILTERS = /^(?:Select-String|Select-Object|Where-Object|Sort-Object|Measure-Object|Group-Object|Format-List|Format-Table|Format-Wide|Get-Unique|ConvertTo-Json|select|sort|measure|where|group|ft|fl|fw|sls|findstr|rg|head|tail|more|uniq)\b/i;
const readOnlyCommand = (command) => {
  const short = shortCommand(command, 400);
  if (!short || !READ_ONLY.test(short) || WRITES.test(short)) return false;
  return short.split("|").slice(1).every((stage) => FILTERS.test(stage.trim()));
};

/** 명령을 허락받을 때 보일 줄과 종류. 읽기만 하는 일은 가볍게, 원문은 맨 아래에 작게 */
const commandAsk = (command, description = "") => {
  const original = shortCommand(command, 400) || "(풀어 볼 수 없는 명령)";
  const what = clip(description, 200) || commandStep(command);
  if (readOnlyCommand(command)) return { kind: "peek", rows: [{ name: "하려는 일", value: what }, { name: "명령", value: original }] };
  return { kind: "run", rows: [{ name: "명령", value: original }, ...(description ? [{ name: "하려는 일", value: what }] : [])] };
};

/** Claude Code의 도구 하나 */
const claudeStep = (name, input = {}) => {
  const tool = String(name || "");
  if (tool.startsWith(`mcp__${SELF}__`)) return null;
  if (tool.startsWith("mcp__")) {
    const [, server] = tool.split("__");
    return `다른 도구 쓰기 · ${niceName(server)}`;
  }
  const file = baseName(input.file_path || input.notebook_path || input.path);
  switch (tool) {
    case "Bash":
    case "PowerShell":
      return input.description ? `명령 실행 · ${clip(input.description)}` : commandStep(input.command);
    case "Read":
      return file ? `파일 읽기 · ${file}` : "파일 읽기";
    case "Write":
      return file ? `파일 만들기 · ${file}` : "파일 만들기";
    case "Edit":
    case "MultiEdit":
    case "NotebookEdit":
      return file ? `파일 고치기 · ${file}` : "파일 고치기";
    case "Glob":
      return `파일 찾기 · ${clip(input.pattern, 60)}`;
    case "Grep":
      return `글 찾기 · ${clip(input.pattern, 60)}`;
    case "WebSearch":
      return `웹 검색 · ${clip(input.query, 60)}`;
    case "WebFetch":
      return `웹 페이지 읽기 · ${host(input.url)}`;
    case "Task":
    case "Agent":
      return `도우미에게 맡기기 · ${clip(input.description, 60)}`;
    case "Skill":
      return `스킬 쓰기 · ${clip(input.skill || input.name || input.command, 60)}`;
    case "TodoWrite":
    case "TaskCreate":
    case "TaskUpdate":
    case "TaskList":
    case "ToolSearch":
    case "ExitPlanMode":
      return null;
    case "AskUserQuestion":
    case "EnterPlanMode":
    case "BashOutput":
    case "KillShell":
      return null;
    default:
      return "다른 도구 쓰기";
  }
};

const ACTION = {
  read: (action) => `파일 읽기 · ${baseName(action.path) || action.name}`,
  listFiles: (action) => `폴더 보기 · ${baseName(action.path) || "."}`,
  search: (action) => `글 찾기 · ${clip(action.query || action.command, 60)}`,
};

/** Codex의 일 하나 (item/started) */
const codexStep = (item = {}) => {
  switch (item.type) {
    case "commandExecution": {
      const first = (item.commandActions || [])[0];
      return first && ACTION[first.type] ? ACTION[first.type](first) : commandStep(item.command);
    }
    case "fileChange":
      return `파일 고치기 · ${clip((item.changes || []).map((change) => baseName(change.path)).join(", "), 80)}`;
    case "mcpToolCall":
      return item.server === SELF ? null : `다른 도구 쓰기 · ${niceName(item.server)}`;
    case "dynamicToolCall":
      return item.tool ? "다른 도구 쓰기" : null;
    case "webSearch":
      return item.query ? `웹 검색 · ${clip(item.query, 60)}` : "웹 검색";
    case "imageView":
      return `그림 보기 · ${baseName(item.path)}`;
    case "imageGeneration":
      return "그림 만들기";
    case "collabAgentToolCall":
    case "subAgentActivity":
      return "도우미에게 맡기기";
    default:
      return null;
  }
};

/** 허락을 물을 때 보일 줄 */
const claudeAskRows = (name, input = {}) => {
  const tool = String(name || "");
  if (tool === "Bash" || tool === "PowerShell") {
    const { kind, rows } = commandAsk(input.command, input.description);
    return { kind, reason: kind === "peek" ? "파일이나 폴더를 살펴보려고 해요." : "이 컴퓨터에서 명령을 돌리려고 해요.", rows };
  }
  if (["Write", "Edit", "MultiEdit", "NotebookEdit"].includes(tool)) {
    const file = String(input.file_path || input.notebook_path || "");
    // 없는 파일을 새로 만드는 것은 '만들기'로 구분한다
    const fresh = tool === "Write" && file && !fs.existsSync(file);
    return { kind: fresh ? "create" : "change", reason: tool === "Write" ? (fresh ? "새 파일을 만들려고 해요." : "파일을 덮어쓰려고 해요.") : "파일을 고치려고 해요.", rows: [{ name: "파일", value: file }] };
  }
  if (tool === "WebFetch") return { kind: "url", reason: "이 웹 페이지를 읽으려고 해요.", rows: [{ name: "주소", value: String(input.url || "") }] };
  // 그 밖의 도구: 이름만 쉬운 말로 보이고, 원문(JSON)은 보이지 않는다
  const [, server, ...rest] = tool.startsWith("mcp__") ? tool.split("__") : ["", "", tool];
  const label = tool.startsWith("mcp__") ? `${niceName(server)} · ${rest.join(" ").replace(/_/g, " ")}` : "";
  return { kind: "tool", reason: label ? `${niceName(server)}의 도구를 쓰려고 해요.` : "다른 도구를 쓰려고 해요.", rows: [{ name: "도구", value: label || "(이름을 알 수 없는 도구)" }] };
};

/** 오래 기다릴 때 보일 말 (초) */
const waitingStep = (seconds) => (seconds >= 60 ? `아직 일하고 있어요. ${Math.floor(seconds / 60)}분 넘게 기다리는 중이에요` : `아직 일하고 있어요. ${seconds}초째 기다리는 중이에요`);

/** Codex·Claude Code가 영어로 알려 준 까닭을 쉬운 한국어 한 줄로 */
const WHYS = [
  [/no conversation found|session.*not found|thread.*not found/i, "이어 가던 대화를 찾지 못했어요. 새 대화로 다시 해 볼게요"],
  [/unknown option|unrecognized (?:option|argument|subcommand)|unexpected argument|invalid option|no such option/i, "이 프로그램이 오래된 판이라 weniv mallo가 시키는 일을 알아듣지 못해요. 새 판으로 바꿔 주세요"],
  [/context.*(?:length|window)|(?:prompt|conversation|input|message|request|context) is too long/i, "대화가 너무 길어졌어요. 새 대화로 다시 부탁해 주세요"],
  [/rate.?limit|usage.?limit|quota|too many requests|\b429\b|limit reached|exceeded/i, "사용 한도에 닿았어요. 잠시 뒤나 한도가 풀린 뒤에 다시 부탁해 주세요"],
  [/overloaded|\b529\b|\b50[0234]\b|temporarily unavailable|server ?error|bad gateway|service unavailable/i, "AI 쪽이 지금 바빠요. 잠시 뒤 다시 부탁해 주세요"],
  [/issue with the selected model|model.*(?:not (?:found|available|exist|supported)|unavailable)|unknown model|invalid model|model_?not_?found/i, "고른 모델을 쓸 수 없어요. 설정에서 모델을 '알아서'로 바꿔 보세요"],
  [/network|ENOTFOUND|ECONN|ETIMEDOUT|EAI_AGAIN|fetch failed|socket|offline|timed? ?out|connection ?(?:failed|refused|reset)|failed to connect|error sending request|stream disconnected|discovery failed/i, "인터넷에 닿지 못했어요. 연결을 확인하고 다시 부탁해 주세요"],
  [/credit|billing|payment|balance/i, "사용 요금이나 결제 문제로 막혔어요. 계정을 확인해 주세요"],
];
/** 로그인이 풀린 것으로 보이는 말 (일 내용이 아니라 프로그램이 한 말에만 쓴다) */
const SIGNED_OUT = /please run \/login|\/login\b|not logged in|log ?in again|sign ?in again|not signed in|invalid api key|oauth token|token (?:has )?(?:expired|been revoked)|authentication[_ ](?:error|failed)|unauthorized|\b401\b|refresh token/i;
const reasonOf = (raw, fallback = "이유를 알려 주지 않았어요. 잠시 뒤 다시 부탁해 주세요") => {
  const text = String(raw || "");
  const found = WHYS.find(([pattern]) => pattern.test(text));
  if (found) return found[1];
  // 이미 한국어로 온 말은 그대로
  if (/[가-힣]/.test(text)) return clip(text, 120);
  return fallback;
};

/** 서버가 영어로 돌려준 까닭(상태 번호와 함께)을 쉬운 한국어 한 줄로. 모르면 상태 번호로 짐작한다 */
const plainWhy = (detail, status = 0) => {
  const found = WHYS.find(([pattern]) => pattern.test(String(detail || "")));
  if (found) return found[1].replace("설정에서 모델을 '알아서'로 바꿔 보세요", "설정에서 다른 모델을 골라 주세요");
  if (status === 404) return "고른 모델을 쓸 수 없어요. 설정에서 다른 모델을 골라 주세요";
  if (status >= 500) return "AI 쪽이 지금 바빠요. 잠시 뒤 다시 부탁해 주세요";
  if (/[가-힣]/.test(String(detail || ""))) return clip(detail, 120);
  return "잠시 뒤 다시 부탁해 주세요. 계속되면 설정에서 다른 모델을 골라 보세요";
};

module.exports = { plainWhy, claudeStep, codexStep, claudeAskRows, commandAsk, shortCommand, readOnlyCommand, waitingStep, reasonOf, SIGNED_OUT, clip, SELF };
