// Codex·Claude Code가 한 일을 대화 창의 기록 한 줄로 바꾼다. 어느 AI로 연결해도 같은 말로 보이게 한다.
// weniv mallo 자신의 도구(weniv-mallo)는 손이 직접 한 줄을 남기므로 여기서는 빼고 null을 돌려준다.
const SELF = "weniv-mallo";

const clip = (text, size = 90) => {
  const flat = String(text ?? "").replace(/\s+/g, " ").trim();
  return flat.length > size ? `${flat.slice(0, size - 1)}…` : flat;
};
const baseName = (file) => String(file || "").split(/[\\/]/).filter(Boolean).pop() || "";
const host = (url) => {
  try {
    return new URL(String(url)).hostname;
  } catch {
    return clip(url, 60);
  }
};

/** PowerShell로 감싼 명령은 안쪽만 보인다 */
const shortCommand = (command) => {
  const text = Array.isArray(command) ? command.join(" ") : String(command || "");
  const inner = /powershell(?:\.exe)?"?\s+(?:-NoProfile\s+)?-Command\s+"([\s\S]*)"\s*$/i.exec(text)?.[1] || /^(?:cmd(?:\.exe)?\s+\/[cC]\s+)([\s\S]*)$/.exec(text)?.[1];
  return clip((inner || text).replace(/\\"/g, '"').replace(/\\\\/g, "\\"));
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
const commandStep = (command) => {
  const short = shortCommand(command);
  const found = SHELL_WORDS.find(([pattern]) => pattern.test(short));
  if (!found) return `명령 실행 · ${short}`;
  const target = /(?:-(?:LiteralPath|Path|FilePath)\s+)?['"]([^'"]+)['"]/.exec(short)?.[1] || /\s([^\s|;-][^\s|;]*)/.exec(short)?.[1] || "";
  return target ? `${found[1]} · ${baseName(target) || target}` : found[1];
};

/** Claude Code의 도구 하나 */
const claudeStep = (name, input = {}) => {
  const tool = String(name || "");
  if (tool.startsWith(`mcp__${SELF}__`)) return null;
  if (tool.startsWith("mcp__")) {
    const [, server, ...rest] = tool.split("__");
    return `${server} · ${rest.join("__")}`;
  }
  const file = baseName(input.file_path || input.notebook_path || input.path);
  switch (tool) {
    case "Bash":
    case "PowerShell":
      return `명령 실행 · ${clip(input.description || shortCommand(input.command))}`;
    case "Read":
      return `파일 읽기 · ${file}`;
    case "Write":
      return `파일 만들기 · ${file}`;
    case "Edit":
    case "MultiEdit":
    case "NotebookEdit":
      return `파일 고치기 · ${file}`;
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
    default:
      return tool;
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
      return item.server === SELF ? null : `${item.server} · ${item.tool}`;
    case "dynamicToolCall":
      return item.tool ? `도구 · ${item.tool}` : null;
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
  if (tool === "Bash" || tool === "PowerShell") return { kind: "run", reason: "이 컴퓨터에서 명령을 돌리려고 해요.", rows: [{ name: "명령", value: clip(input.command, 400) }, ...(input.description ? [{ name: "하려는 일", value: clip(input.description, 200) }] : [])] };
  if (["Write", "Edit", "MultiEdit", "NotebookEdit"].includes(tool)) return { kind: "change", reason: tool === "Write" ? "파일을 만들거나 덮어쓰려고 해요." : "파일을 고치려고 해요.", rows: [{ name: "파일", value: String(input.file_path || input.notebook_path || "") }] };
  if (tool === "WebFetch") return { kind: "url", reason: "이 웹 페이지를 읽으려고 해요.", rows: [{ name: "주소", value: String(input.url || "") }] };
  const step = claudeStep(tool, input) || tool;
  return { kind: "unknown", reason: "", rows: [{ name: "하려는 일", value: step }, { name: "내용", value: clip(JSON.stringify(input), 300) }] };
};

module.exports = { claudeStep, codexStep, claudeAskRows, shortCommand, clip, SELF };
