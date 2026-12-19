// Claude 앱(Desktop·Code)에 weniv mallo를 연결하는 설정 파일 고치기. 실제 사용자 설정 대신 임시 폴더 사본으로만 시험한다.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createClaudeConfig } = require("../desktop/main/claudeConfig");
const { createClaudeCode, plain } = require("../desktop/main/claudeCode");

const NAME = "weniv-mallo";
const config = createClaudeConfig({ serverName: NAME });
const entry = { command: "mallo.exe", args: ["server.js", "--run", "t"], env: { ELECTRON_RUN_AS_NODE: "1" } };
const sandbox = (text) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mallo-cfg-"));
  const file = path.join(dir, "claude_desktop_config.json");
  if (text !== undefined) fs.writeFileSync(file, text);
  return { dir, file, read: () => JSON.parse(fs.readFileSync(file, "utf8")), left: () => fs.readdirSync(dir).filter((name) => /lock|tmp/.test(name)) };
};

test("Claude Desktop 설정: 파일이 없으면 만들고, 있으면 다른 서버와 다른 설정을 그대로 둔다", () => {
  const none = sandbox();
  assert.deepEqual(config.connectServer(entry, [none.file]), [none.file]);
  assert.equal(none.read().mcpServers[NAME].command, "mallo.exe");
  assert.deepEqual(none.left(), []);

  const other = sandbox(JSON.stringify({ theme: "dark", preferences: { a: 1 }, mcpServers: { notion: { command: "npx", args: ["n"] } } }));
  config.connectServer(entry, [other.file]);
  const saved = other.read();
  assert.equal(saved.theme, "dark");
  assert.deepEqual(saved.preferences, { a: 1 });
  assert.deepEqual(saved.mcpServers.notion, { command: "npx", args: ["n"] });
  assert.ok(config.isConnected([other.file]));
  // 다시 연결해도 달라질 것이 없으면 쓰지 않는다
  assert.deepEqual(config.connectServer(entry, [other.file]), []);
  // 빼면 weniv mallo만 빠진다
  config.uninstallServer([other.file]);
  assert.deepEqual(Object.keys(other.read().mcpServers), ["notion"]);
  assert.equal(other.read().theme, "dark");
  assert.ok(fs.existsSync(`${other.file}.${NAME}-backup`)); // 고치기 전 사본
});

test("Claude Desktop 설정: 깨진 파일은 고치지 않고 알린다. 빈 파일·BOM은 읽는다", () => {
  for (const bad of ["{ 깨진", "[]", JSON.stringify({ mcpServers: [] }), JSON.stringify({ mcpServers: null }), '"문자열"']) {
    const broken = sandbox(bad);
    assert.throws(() => config.connectServer(entry, [broken.file]), /JSON 형식 오류/);
    assert.throws(() => config.uninstallServer([broken.file]), /JSON 형식 오류/);
    assert.equal(fs.readFileSync(broken.file, "utf8"), bad, "깨진 파일은 그대로");
    assert.deepEqual(broken.left(), [], "잠금·임시 파일이 남지 않는다");
    assert.equal(config.isConnected([broken.file]), false);
  }
  const empty = sandbox("   \n");
  config.connectServer(entry, [empty.file]);
  assert.equal(empty.read().mcpServers[NAME].command, "mallo.exe");
  const bom = sandbox(`\uFEFF${JSON.stringify({ keep: true })}`);
  config.connectServer(entry, [bom.file]);
  assert.equal(bom.read().keep, true);
});

test("Claude Desktop 설정: 여러 자리 중 하나라도 깨졌으면 어느 파일도 먼저 고치지 않는다", () => {
  const good = sandbox(JSON.stringify({ a: 1 }));
  const bad = sandbox("{ 깨진");
  assert.throws(() => config.connectServer(entry, [good.file, bad.file]), /JSON 형식 오류/);
  assert.deepEqual(good.read(), { a: 1 });
});

test("Claude Desktop 설정: 옛 HTTP 항목이 있어도 새 stdio 설정과 섞이지 않고, 꺼 둔 항목은 다시 켠다", () => {
  const old = sandbox(JSON.stringify({ mcpServers: { [NAME]: { url: "http://x", oauth: {}, type: "http", command: "old", enabled: false, env: { KEEP: "1" } } } }));
  config.connectServer(entry, [old.file]);
  const saved = old.read().mcpServers[NAME];
  assert.equal(saved.url, undefined);
  assert.equal(saved.type, undefined);
  assert.equal(saved.enabled, true);
  assert.equal(saved.command, "mallo.exe");
  assert.deepEqual(saved.env, { KEEP: "1", ELECTRON_RUN_AS_NODE: "1" });
});

test("Claude Desktop 설정: 다른 앱이 저장하는 중이면(잠금) 기다리라고 알리고, 죽은 프로그램이 남긴 잠금은 치운다", () => {
  const busy = sandbox(JSON.stringify({}));
  fs.writeFileSync(`${busy.file}.wenote-ai.lock`, String(process.pid)); // 살아 있는 프로그램
  assert.throws(() => config.connectServer(entry, [busy.file]), /다른 앱이 AI 연결 설정을 저장하고 있어요/);
  assert.deepEqual(busy.read(), {});
  fs.writeFileSync(`${busy.file}.wenote-ai.lock`, "2147483646"); // 없는 프로그램
  config.connectServer(entry, [busy.file]);
  assert.ok(config.isConnected([busy.file]));
  assert.deepEqual(busy.left(), []);
});

// ── Claude Code ──
/** 가짜 claude: 설정 파일 대신 메모리에 항목을 둔다 */
const fakeCode = ({ failAdd = 0, failRemove = "" } = {}) => {
  const state = { entry: null, calls: [], failAdd };
  const exec = async (args) => {
    state.calls.push(args.slice(0, 2).join(" "));
    if (args[1] === "remove") {
      if (failRemove) throw new Error(failRemove);
      if (!state.entry) throw new Error(`No MCP server named "${NAME}" in user scope`);
      state.entry = null;
    } else {
      if (state.failAdd > 0) { state.failAdd -= 1; throw new Error("Claude configuration file at C:\\x\\.claude.json is corrupted: JSON Parse error"); }
      state.entry = JSON.parse(args[5]);
    }
    return "";
  };
  return { state, code: createClaudeCode({ exec, read: () => state.entry }) };
};

test("Claude Code 연결: 이미 있으면 바꾸고, 없는데 빼도 오류를 보이지 않는다", async () => {
  const { state, code } = fakeCode();
  await code.disconnect(); // 연결이 없다: 아무 일도 하지 않는다
  assert.deepEqual(state.calls, []);
  await code.connect({ command: "a", args: [] });
  await code.connect({ command: "b", args: [] });
  assert.equal(state.entry.command, "b");
  assert.ok(code.isConnected());
  await code.disconnect();
  assert.equal(code.isConnected(), false);
});

test("Claude Code 연결: 설정이 깨져 못 바꾸면 영어 오류 대신 쉬운 말로 알리고, 있던 연결은 되돌려 놓는다", async () => {
  const { state, code } = fakeCode();
  await code.connect({ command: "a", args: [] });
  state.failAdd = 1; // 새로 넣다 실패
  await assert.rejects(() => code.connect({ command: "b", args: [] }), (error) => /설정 파일\(\.claude\.json\)이 깨져/.test(error.message) && !/JSON Parse/.test(error.message));
  assert.equal(state.entry?.command, "a", "앞의 연결이 되살아난다");
  assert.match(plain("spawn claude ENOENT"), /찾지 못했어요/);
  assert.match(plain("error: unknown option '--scope'"), /새 판/);
  assert.match(plain("뭔가 한국어"), /뭔가 한국어/);
  assert.match(plain("???"), /연결을 바꾸지 못했어요/);
});
