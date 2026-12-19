// Codex·Claude Code에 부탁을 넘기는 부분. 실제 프로그램 대신 같은 말을 하는 가짜를 켠다.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const { claudeStep, codexStep, claudeAskRows, shortCommand } = require("../desktop/main/ai/steps");
const { createCodex } = require("../desktop/main/ai/codex");
const { createClaudeCodeAgent } = require("../desktop/main/ai/claudeCodeAgent");
const { createHistory } = require("../desktop/main/memory");
const { DEFAULTS, ONE_OF } = require("../desktop/main/store");

/** 한 줄에 JSON 하나를 주고받는 가짜 프로그램. reply(message, send)가 받은 말에 답한다 */
const fakeChild = (reply) => {
  const child = new EventEmitter();
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.exitCode = null;
  child.got = [];
  child.kill = () => {
    if (child.exitCode !== null) return;
    child.exitCode = 1;
    child.emit("exit", 1);
  };
  const send = (message) => child.stdout.write(`${JSON.stringify(message)}\n`);
  let rest = "";
  child.stdin.on("data", (chunk) => {
    const lines = (rest + chunk).split("\n");
    rest = lines.pop();
    for (const line of lines.filter(Boolean)) {
      const message = JSON.parse(line);
      child.got.push(message);
      reply(message, send, child);
    }
  });
  return child;
};

test("한 일 줄: Claude Code의 도구를 쉬운 말로, weniv mallo 자신의 도구는 뺀다", () => {
  assert.equal(claudeStep("Bash", { command: "dir", description: "폴더 보기" }), "명령 실행 · 폴더 보기");
  assert.equal(claudeStep("Read", { file_path: "C:\\문서\\보고서.hwpx" }), "파일 읽기 · 보고서.hwpx");
  assert.equal(claudeStep("Write", { file_path: "/tmp/a.md" }), "파일 만들기 · a.md");
  assert.equal(claudeStep("Edit", { file_path: "C:/x/b.js" }), "파일 고치기 · b.js");
  assert.equal(claudeStep("WebFetch", { url: "https://weniv.co.kr/a?b" }), "웹 페이지 읽기 · weniv.co.kr");
  assert.equal(claudeStep("mcp__weniv-mallo__click", {}), null);
  assert.equal(claudeStep("mcp__notion__search", {}), "다른 도구 쓰기 · notion");
  assert.equal(claudeStep("TodoWrite", {}), null);
  assert.equal(claudeStep("Glob", { pattern: "**/*.md" }), "파일 찾기 · **/*.md");
});

test("한 일 줄: Codex의 일", () => {
  assert.equal(codexStep({ type: "commandExecution", command: "ls", commandActions: [{ type: "read", name: "a.txt", path: "C:\\a.txt" }] }), "파일 읽기 · a.txt");
  assert.equal(codexStep({ type: "commandExecution", command: '"C:\\WINDOWS\\powershell.exe" -Command "Get-ChildItem -Force"', commandActions: [{ type: "unknown" }] }), "폴더 보기");
  assert.equal(codexStep({ type: "fileChange", changes: [{ path: "/x/a.md" }, { path: "/x/b.md" }] }), "파일 고치기 · a.md, b.md");
  assert.equal(codexStep({ type: "mcpToolCall", server: "weniv-mallo", tool: "look" }), null);
  assert.equal(codexStep({ type: "mcpToolCall", server: "figma", tool: "use" }), "다른 도구 쓰기 · figma");
  assert.equal(codexStep({ type: "reasoning" }), null);
  assert.equal(shortCommand("cmd /c dir"), "dir");
});

test("허락 물음: 명령은 명령을, 파일은 파일을 보인다", () => {
  assert.deepEqual(claudeAskRows("Bash", { command: "rm -rf x", description: "지우기" }), { kind: "run", reason: "이 컴퓨터에서 명령을 돌리려고 해요.", rows: [{ name: "명령", value: "rm -rf x" }, { name: "하려는 일", value: "지우기" }] });
  assert.equal(claudeAskRows("Write", { file_path: "C:\\없는\\새파일.txt" }).kind, "create");
  assert.equal(claudeAskRows("Write", { file_path: __filename }).kind, "change");
  assert.equal(claudeAskRows("Edit", { file_path: "C:\\a.txt" }).kind, "change");
  assert.equal(claudeAskRows("Something", { a: 1 }).kind, "tool");
});

test("설정: Codex·Claude Code를 고를 수 있고 모델은 비워 두면 알아서", () => {
  assert.ok(ONE_OF.ai.includes("codex") && ONE_OF.ai.includes("claudeCode"));
  assert.equal(DEFAULTS.codexModel, "");
  assert.equal(DEFAULTS.claudeCodeModel, "");
});

test("지난 대화: 어느 AI로 했는지와 이어 갈 대화 번호를 남긴다", () => {
  const flip = (buffer) => Buffer.from(buffer.map((byte) => byte ^ 0x5a));
  const safeStorage = { isEncryptionAvailable: () => true, encryptString: (text) => flip(Buffer.from(text)), decryptString: (buffer) => flip(buffer).toString() };
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "mallo-agents-")), "history.bin");
  const past = createHistory({ file, safeStorage });
  past.add({ user: "보고서 만들어 줘", ai: "만들었어요", topic: 7, via: "codex", thread: "019f-abc-123" });
  past.add({ user: "이상한 값", ai: "답", topic: 8, via: "evil", thread: "../../x" });
  const again = createHistory({ file, safeStorage });
  const [turn] = again.topic(7);
  assert.equal(turn.via, "codex");
  assert.equal(turn.thread, "019f-abc-123");
  const [bad] = again.topic(8);
  assert.equal(bad.via, "");
  assert.equal(bad.thread, "");
  assert.equal(again.topics().topics.find((topic) => topic.id === 7).via, "codex");
});

/** Codex 앱 서버 흉내: 부탁을 받으면 명령 하나를 허락받고 돌린 뒤 답한다 */
const codexServer = ({ account = { type: "chatgpt", email: "me@example.com" }, decide } = {}) =>
  fakeChild((message, send) => {
    const { id, method, params } = message;
    if (method === "initialize") send({ id, result: { userAgent: "codex" } });
    if (method === "account/read") send({ id, result: { account } });
    if (method === "model/list") send({ id, result: { data: [{ id: "a", model: "gpt-x", displayName: "GPT X", hidden: false }, { id: "b", model: "hidden", hidden: true }] } });
    if (method === "thread/start") send({ id, result: { thread: { id: "thr-1" } } });
    if (method === "turn/start") {
      send({ id, result: { turn: { id: "turn-1" } } });
      send({ method: "turn/started", params: { threadId: "thr-1", turn: { id: "turn-1" } } });
      send({ method: "item/completed", params: { threadId: "thr-1", item: { type: "agentMessage", phase: "commentary", text: "폴더를 볼게요." } } });
      send({ id: 0, method: "item/commandExecution/requestApproval", params: { threadId: "thr-1", turnId: "turn-1", command: "dir", cwd: "C:\\x", reason: "폴더 보기" } });
    }
    if (id === 0 && !method) {
      decide?.(message.result);
      send({ method: "item/started", params: { threadId: "thr-1", item: { type: "commandExecution", command: "dir", commandActions: [{ type: "listFiles", path: "C:\\x" }] } } });
      send({ method: "item/started", params: { threadId: "thr-1", item: { type: "mcpToolCall", server: "weniv-mallo", tool: "look" } } });
      send({ method: "item/completed", params: { threadId: "thr-1", item: { type: "agentMessage", phase: "final_answer", text: "파일이 3개 있어요." } } });
      send({ method: "turn/completed", params: { threadId: "thr-1", turn: { id: "turn-1", status: "completed" } } });
    }
  });

test("Codex: 로그인 상태·모델을 읽고, 부탁 하나를 허락을 받아 끝까지 한다", async () => {
  let decision = null;
  const server = codexServer({ decide: (result) => (decision = result.decision) });
  const codex = createCodex({ find: () => "codex.exe", openBrowser: () => {}, spawnServer: () => server, tempDir: os.tmpdir() });
  assert.deepEqual(await codex.status(), { installed: true, connected: true, email: "me@example.com", plan: "" });
  assert.deepEqual(await codex.models(), [{ id: "gpt-x", name: "GPT X" }]);
  const steps = [];
  const asked = [];
  const result = await codex.run({ text: "폴더에 뭐가 있어?", cwd: "C:\\x", mcp: { command: "mallo.exe", args: ["server.js", "--run", "t"] }, onStep: (step) => steps.push(step), ask: async (question) => (asked.push(question), "always") });
  assert.deepEqual(result, { text: "파일이 3개 있어요.", session: "thr-1" });
  assert.deepEqual(steps, ["폴더를 볼게요.", "폴더 보기 · x"]);
  assert.equal(asked[0].kind, "peek"); // dir은 읽기만 하는 명령
  assert.equal(asked[0].always, true);
  assert.equal(decision, "acceptForSession");
  const start = server.got.find((message) => message.method === "thread/start").params;
  assert.equal(start.sandbox, "workspace-write");
  assert.deepEqual(start.config.mcp_servers["weniv-mallo"].args, ["server.js", "--run", "t"]);
  codex.close();
});

test("Codex: 허락하지 않으면 거절로 답하고, 로그인 안 됐으면 연결 안 됨", async () => {
  let decision = null;
  const codex = createCodex({ find: () => "codex.exe", openBrowser: () => {}, spawnServer: () => codexServer({ decide: (result) => (decision = result.decision) }) });
  await codex.run({ text: "x", cwd: os.tmpdir(), ask: async () => false });
  assert.equal(decision, "decline");
  codex.close();
  const out = createCodex({ find: () => "codex.exe", openBrowser: () => {}, spawnServer: () => codexServer({ account: null }) });
  assert.equal((await out.status()).connected, false);
  out.close();
  assert.deepEqual(await createCodex({ find: () => null, openBrowser: () => {} }).status(), { installed: false, connected: false, email: "" });
});

test("Codex: 멈추면 하던 일을 끊는다", async () => {
  const server = fakeChild((message, send) => {
    const { id, method } = message;
    if (method === "initialize") send({ id, result: {} });
    if (method === "thread/start") send({ id, result: { thread: { id: "thr-2" } } });
    if (method === "turn/start") send({ id, result: { turn: { id: "turn-2" } } });
    if (method === "turn/interrupt") {
      send({ id, result: {} });
      send({ method: "turn/completed", params: { threadId: "thr-2", turn: { id: "turn-2", status: "interrupted" } } });
    }
  });
  const codex = createCodex({ find: () => "codex.exe", openBrowser: () => {}, spawnServer: () => server });
  const stopper = new AbortController();
  const running = codex.run({ text: "오래 걸리는 일", cwd: os.tmpdir(), signal: stopper.signal, ask: async () => true });
  setTimeout(() => stopper.abort(), 30);
  await assert.rejects(running, { code: "STOPPED" });
  assert.ok(server.got.some((message) => message.method === "turn/interrupt"));
  codex.close();
});

/** Claude Code 흉내: 명령 하나를 허락받고 답한다 */
const claudeChild = ({ seen }) =>
  fakeChild((message, send) => {
    if (message.type === "control_request") send({ type: "control_response", response: { subtype: "success", request_id: message.request_id, response: { hooks_applied: true } } });
    if (message.type === "user") {
      send({ type: "system", subtype: "init", session_id: "ses-1" });
      send({ type: "assistant", message: { content: [{ type: "text", text: "확인해 볼게요." }, { type: "tool_use", name: "Bash", input: { command: "del a.txt", description: "파일 지우기" } }] } });
      send({ type: "control_request", request_id: "p1", request: { subtype: "can_use_tool", tool_name: "Bash", input: { command: "del a.txt" }, permission_suggestions: [{ type: "addRules", rules: [{ toolName: "Bash", ruleContent: "del:*" }], behavior: "allow", destination: "localSettings" }, { type: "addRules", rules: [{ toolName: "Bash", ruleContent: "dir:*" }], behavior: "allow", destination: "session" }] } });
    }
    if (message.type === "control_response") {
      seen.push(message.response.response);
      send({ type: "assistant", message: { content: [{ type: "tool_use", name: "mcp__weniv-mallo__look", input: {} }, { type: "text", text: "지웠어요." }] } });
      send({ type: "result", subtype: "success", is_error: false, result: "지웠어요.", session_id: "ses-1" });
    }
  });

test("Claude Code: 한 일을 줄로, 허락을 물어 '계속 허락'이면 제안된 규칙을 함께 보낸다", async () => {
  const seen = [];
  let args = null;
  const agent = createClaudeCodeAgent({ find: () => "claude.exe", spawnClaude: (exe, given) => ((args = given), claudeChild({ seen })) });
  const steps = [];
  const result = await agent.run({ text: "a.txt 지워 줘", cwd: os.tmpdir(), model: "sonnet", session: "old-ses", mcp: { command: "mallo.exe", args: ["s.js", "--run", "t"] }, onStep: (step) => steps.push(step), ask: async () => "always" });
  assert.equal(result.text, "지웠어요.");
  assert.equal(result.session, "ses-1");
  assert.deepEqual(steps, ["확인해 볼게요.", "명령 실행 · 파일 지우기"]);
  assert.equal(seen[0].behavior, "allow");
  // 사용자의 설정 파일에 남는 규칙(localSettings)은 넘기지 않고, 이 부탁 동안만 쓰는 규칙만 넘긴다
  assert.equal(seen[0].updatedPermissions.length, 1);
  assert.equal(seen[0].updatedPermissions[0].rules[0].ruleContent, "dir:*");
  assert.ok(args.includes("--permission-prompt-tool") && args.includes("stdio"));
  assert.equal(args[args.indexOf("--resume") + 1], "old-ses");
  assert.equal(args[args.indexOf("--permission-mode") + 1], "default");
  assert.ok(args.includes("--strict-mcp-config"));
  assert.equal(args[args.indexOf("--model") + 1], "sonnet");
  assert.deepEqual(JSON.parse(args[args.indexOf("--mcp-config") + 1]).mcpServers["weniv-mallo"].args, ["s.js", "--run", "t"]);
});

test("Claude Code: 거절하면 deny로 답하고, 로그인이 풀렸으면 SIGNED_OUT", async () => {
  const seen = [];
  const agent = createClaudeCodeAgent({ find: () => "claude.exe", spawnClaude: () => claudeChild({ seen }) });
  await agent.run({ text: "x", cwd: os.tmpdir(), ask: async () => false });
  assert.equal(seen[0].behavior, "deny");
  const out = createClaudeCodeAgent({
    find: () => "claude.exe",
    spawnClaude: () =>
      fakeChild((message, send) => {
        if (message.type === "user") send({ type: "result", subtype: "success", is_error: true, result: "Not logged in · Please run /login" });
      }),
  });
  await assert.rejects(out.run({ text: "x", cwd: os.tmpdir(), ask: async () => true }), { code: "SIGNED_OUT" });
});

test("Claude Code: 일하는 동안 더 한 말은 그대로 넣고, 그 말로 한 번 더 일한 답을 기다린다", async () => {
  let turns = 0;
  const agent = createClaudeCodeAgent({
    find: () => "claude.exe",
    spawnClaude: () =>
      fakeChild((message, send) => {
        if (message.type !== "user") return;
        turns += 1;
        const at = turns;
        setTimeout(() => {
          send({ type: "assistant", message: { content: [{ type: "text", text: `답 ${at}` }] } });
          send({ type: "result", subtype: "success", is_error: false, result: `답 ${at}`, session_id: "s" });
        }, at === 1 ? 40 : 70);
      }),
  });
  const running = agent.run({ text: "첫 부탁", cwd: os.tmpdir(), ask: async () => true });
  setTimeout(() => assert.equal(agent.note("그리고 이것도"), true), 10);
  assert.equal((await running).text, "답 2");
  assert.equal(agent.note("끝난 뒤"), false);
});

test("묻지 않기를 켜면 Claude Code는 bypassPermissions, Codex는 묻지 않고 막지 않는다", async () => {
  let args = null;
  const agent = createClaudeCodeAgent({ find: () => "claude.exe", spawnClaude: (exe, given) => ((args = given), claudeChild({ seen: [] })) });
  await agent.run({ text: "x", cwd: os.tmpdir(), free: true, ask: async () => true });
  assert.equal(args[args.indexOf("--permission-mode") + 1], "bypassPermissions");
  const server = codexServer();
  const codex = createCodex({ find: () => "codex.exe", openBrowser: () => {}, spawnServer: () => server });
  await codex.run({ text: "x", cwd: os.tmpdir(), free: true, ask: async () => true });
  const start = server.got.find((message) => message.method === "thread/start").params;
  assert.equal(start.approvalPolicy, "untrusted"); // 모든 명령이 weniv mallo의 검사를 지난다
  assert.equal(start.sandbox, "danger-full-access");
  assert.equal(DEFAULTS.agentFree, true);
  codex.close();
});
