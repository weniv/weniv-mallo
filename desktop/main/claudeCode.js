// Claude Code(터미널)에 weniv mallo를 넣고 뺀다. 설정 파일을 직접 고치지 않고 Claude Code 자신의 명령(claude mcp …)을 부른다.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFile } = require("node:child_process");

const SERVER = "weniv-mallo";

/** claude 실행 파일. .cmd·.ps1은 셸을 거쳐야 해서 쓰지 않는다 */
const findClaude = (env = process.env) => {
  const home = env.USERPROFILE || os.homedir();
  const name = process.platform === "win32" ? "claude.exe" : "claude";
  const npm = path.join(env.APPDATA || path.join(home, "AppData", "Roaming"), "npm", "node_modules", "@anthropic-ai", "claude-code", "bin");
  const folders = [path.join(home, ".local", "bin"), ...(env.PATH || env.Path || "").split(path.delimiter), npm];
  return folders.filter(Boolean).map((folder) => path.join(folder, name)).find((file) => fs.existsSync(file)) || null;
};

const run = (args) =>
  new Promise((resolve, reject) => {
    const claude = findClaude();
    if (!claude) {
      reject(new Error("Claude Code를 찾지 못했어요. 먼저 설치해 주세요."));
      return;
    }
    execFile(claude, args, { timeout: 60_000, windowsHide: true }, (error, stdout, stderr) => {
      if (error) reject(new Error(String(stderr || stdout || error.message).trim().slice(0, 300)));
      else resolve(String(stdout));
    });
  });

/** Claude Code가 영어로 알려 준 오류를 무엇을 하면 되는지 쉬운 말로 */
const plain = (raw) => {
  const text = String(raw || "");
  if (/[가-힣]/.test(text)) return text; // 이미 쉬운 말
  if (/corrupt/i.test(text)) return "Claude Code의 설정 파일(.claude.json)이 깨져 있어서 연결을 바꾸지 못했어요. 설정 파일은 그대로 두었어요. Claude Code를 한 번 켜서 복구하거나 파일을 확인해 주세요.";
  if (/ENOENT|not found|is not recognized/i.test(text) && /claude/i.test(text)) return "Claude Code를 찾지 못했어요. 먼저 설치해 주세요.";
  if (/timed? ?out|ETIMEDOUT|killed/i.test(text)) return "Claude Code가 답하지 않아요. 잠시 뒤 다시 해 주세요.";
  if (/unknown (?:option|command)|unrecognized|too many arguments/i.test(text)) return "Claude Code가 오래된 판이라 연결할 수 없어요. 새 판으로 바꿔 주세요.";
  return "Claude Code가 연결을 바꾸지 못했어요. Claude Code를 새 판으로 바꾸거나, 터미널에서 claude를 한 번 켜서 확인해 주세요.";
};

/** 사용자 설정에 들어 있는 항목 (읽기만) */
const readEntry = () => {
  try {
    return JSON.parse(fs.readFileSync(path.join(process.env.CLAUDE_CONFIG_DIR || os.homedir(), ".claude.json"), "utf8")).mcpServers?.[SERVER] || null;
  } catch {
    return null;
  }
};

/** 시험에서 가짜 claude·설정으로 바꿔 끼울 수 있게 만든다 */
const createClaudeCode = ({ exec = run, read = readEntry } = {}) => {
  const remove = () => exec(["mcp", "remove", "--scope", "user", SERVER]);
  return {
    isConnected: () => !!read(),
    /** 이미 연결돼 있으면 새 항목으로 바꾼다. 바꾸다 실패하면 앞의 연결을 되돌려 놓는다 */
    async connect(entry) {
      const before = read();
      try {
        if (before) await remove();
        await exec(["mcp", "add-json", "--scope", "user", SERVER, JSON.stringify({ type: "stdio", ...entry })]);
      } catch (error) {
        if (before) await exec(["mcp", "add-json", "--scope", "user", SERVER, JSON.stringify(before)]).catch(() => {});
        throw new Error(plain(error.message));
      }
    },
    /** 연결돼 있지 않으면 할 일이 없다 (영어 오류를 보이지 않는다) */
    async disconnect() {
      if (!read()) return;
      try {
        await remove();
      } catch (error) {
        throw new Error(plain(error.message));
      }
    },
  };
};

const shared = createClaudeCode();
module.exports = { findClaude, createClaudeCode, plain, isConnected: shared.isConnected, connect: shared.connect, disconnect: shared.disconnect };
