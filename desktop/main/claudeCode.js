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

/** 사용자 설정에 들어 있는 항목 (읽기만) */
const readEntry = () => {
  try {
    return JSON.parse(fs.readFileSync(path.join(process.env.CLAUDE_CONFIG_DIR || os.homedir(), ".claude.json"), "utf8")).mcpServers?.[SERVER] || null;
  } catch {
    return null;
  }
};

const remove = () => run(["mcp", "remove", "--scope", "user", SERVER]);
const connect = async (entry) => {
  if (readEntry()) await remove();
  await run(["mcp", "add-json", "--scope", "user", SERVER, JSON.stringify({ type: "stdio", ...entry })]);
};

module.exports = { findClaude, isConnected: () => !!readEntry(), connect, disconnect: remove };
