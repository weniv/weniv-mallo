const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createClaudeConfig } = require("../desktop/main/claudeConfig");

test("Claude Desktop이 없으면 연결·빼기가 설정 폴더를 만들지 않고, 설치 판정도 바뀌지 않는다", (context) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mallo-cc-"));
  context.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const config = createClaudeConfig({ serverName: "weniv-mallo" });
  const file = path.join(root, "Roaming", "Claude", "claude_desktop_config.json");
  assert.equal(config.isClaudeInstalled([file]), false);
  assert.deepEqual(config.uninstallServer([file]), []);
  assert.throws(() => config.connectServer({ command: "x", args: [] }, [file]), /Claude Desktop/);
  assert.equal(fs.existsSync(path.dirname(file)), false);
  assert.equal(config.isClaudeInstalled([file]), false);
});

test("Claude Desktop이 있으면 그 자리에만 연결한다", (context) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mallo-cc-"));
  context.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const config = createClaudeConfig({ serverName: "weniv-mallo" });
  const there = path.join(root, "A", "claude_desktop_config.json");
  const absent = path.join(root, "B", "claude_desktop_config.json");
  fs.mkdirSync(path.dirname(there), { recursive: true });
  assert.deepEqual(config.installServer({ command: "x", args: [] }, [there, absent]), [there]);
  assert.equal(fs.existsSync(path.dirname(absent)), false);
  assert.equal(config.readServerEntry([there]).command, "x");
});
