// 0.6.0 출시 전 고친 것: Codex·Claude Code 연결의 오류·이어 가기·멈추기·말 전달.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const { codexStep, claudeStep, claudeAskRows, shortCommand, readOnlyCommand, waitingStep, reasonOf, SIGNED_OUT } = require("../desktop/main/ai/steps");
const { createCodex } = require("../desktop/main/ai/codex");
const { createClaudeCodeAgent } = require("../desktop/main/ai/claudeCodeAgent");
const { wordAsk } = require("../desktop/main/asks");
const { createHistory } = require("../desktop/main/memory");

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

test("명령 한 줄: 작은따옴표·pwsh·옵션·파이프를 풀어 사람 말로", () => {
  const ps = '"C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe"';
  assert.equal(codexStep({ type: "commandExecution", command: `${ps} -Command '$d = "C:\\x"; Set-Content -LiteralPath (Join-Path $d "a.txt") -Value hi'`, commandActions: [{ type: "unknown" }] }), "파일 만들기 · a.txt");
  assert.equal(shortCommand(`${ps} -NoProfile -NonInteractive -Command "Get-Content a.txt"`), "Get-Content a.txt");
  assert.equal(codexStep({ type: "commandExecution", command: '"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -Command "Get-Content a.txt"', commandActions: [{ type: "unknown" }] }), "파일 읽기 · a.txt");
  // 파이프 뒤 낱말(Select-Object)을 대상으로 착각하지 않는다
  assert.equal(codexStep({ type: "commandExecution", command: "Get-ChildItem -Force | Select-Object Name", commandActions: [{ type: "unknown" }] }), "폴더 보기");
  // 풀 수 없는 명령은 원문 대신 '명령 실행'만
  assert.equal(codexStep({ type: "commandExecution", command: `${ps} -EncodedCommand AAAA`, commandActions: [{ type: "unknown" }] }), "명령 실행");
  assert.equal(claudeStep("Read", {}), "파일 읽기");
});

test("허락 창: 읽기만 하는 명령은 가볍게, 다른 도구는 JSON 없이 이름만", () => {
  assert.ok(readOnlyCommand("Get-ChildItem -Force | Select-Object Name"));
  assert.ok(!readOnlyCommand("Get-ChildItem | Remove-Item"));
  assert.ok(!readOnlyCommand("Get-Content a.txt > b.txt"));
  const peek = claudeAskRows("PowerShell", { command: "Get-ChildItem -Force" });
  assert.equal(peek.kind, "peek");
  assert.equal(wordAsk({ id: 1, ...peek }).yes, "살펴보기");
  assert.equal(wordAsk({ id: 1, ...peek }).careful, false);
  assert.equal(claudeAskRows("Bash", { command: "rm -rf x" }).kind, "run");
  const other = claudeAskRows("mcp__claude_ai_Gmail__search_threads", { query: "비밀 내용" });
  assert.equal(other.kind, "tool");
  assert.ok(other.rows.every((row) => !row.value.includes("비밀 내용") && !row.value.includes("{")));
  assert.equal(claudeStep("SomethingNew", {}), "다른 도구 쓰기");
  assert.equal(codexStep({ type: "mcpToolCall", server: "figma", tool: "x" }), "다른 도구 쓰기 · figma");
});

test("오류는 한국어로, 로그인 풀림은 일 내용 속 낱말에 속지 않는다", () => {
  assert.match(reasonOf("There's an issue with the selected model (x)"), /모델/);
  assert.match(reasonOf("429 rate limit exceeded"), /한도/);
  assert.match(reasonOf("totally unknown english failure"), /알려 주지 않았어요/);
  assert.ok(SIGNED_OUT.test("Not logged in · Please run /login"));
  assert.ok(!SIGNED_OUT.test("파일에 authentication 설정을 넣어 줘"));
  assert.match(waitingStep(25), /25초/);
  assert.match(waitingStep(130), /2분/);
});

const claudeFake = (script) => fakeChild((message, send, child) => script(message, send, child));

test("Claude Code: 이어 가던 대화가 사라졌으면 NO_SESSION으로 알리고 영어는 보이지 않는다", async () => {
  const agent = createClaudeCodeAgent({
    find: () => "claude.exe",
    spawnClaude: () => claudeFake((message, send) => message.type === "user" && send({ type: "result", subtype: "error_during_execution", is_error: true, errors: ["No conversation found with session ID: abc"], session_id: "new-1" })),
  });
  await assert.rejects(agent.run({ text: "x", session: "abc", cwd: os.tmpdir(), ask: async () => true }), (error) => error.code === "NO_SESSION" && error.session === "" && !/No conversation/.test(error.message));
});

test("Claude Code: 영어 오류는 한국어로, 실패·멈춤에도 대화 번호를 싣는다", async () => {
  const agent = createClaudeCodeAgent({
    find: () => "claude.exe",
    spawnClaude: () => claudeFake((message, send) => message.type === "user" && send({ type: "result", subtype: "success", is_error: true, result: "There's an issue with the selected model (opus)", session_id: "ses-9" })),
  });
  await assert.rejects(agent.run({ text: "x", cwd: os.tmpdir(), ask: async () => true }), (error) => error.code === "CLAUDE_CODE" && error.session === "ses-9" && /모델/.test(error.message) && !/There's/.test(error.message));
  const slow = createClaudeCodeAgent({ find: () => "claude.exe", spawnClaude: () => claudeFake((message, send) => message.type === "user" && send({ type: "system", subtype: "init", session_id: "ses-7" })) });
  const stopper = new AbortController();
  const running = slow.run({ text: "x", cwd: os.tmpdir(), signal: stopper.signal, ask: async () => true });
  setTimeout(() => stopper.abort(), 30);
  await assert.rejects(running, (error) => error.code === "STOPPED" && error.session === "ses-7");
});

test("Claude Code: 읽었다고 알려 주면 바로 끝내고, 못 읽은 말은 lost로 알린다", async () => {
  // --replay-user-messages를 알아듣는 판: 더 넣은 말을 읽으면 같은 말을 되돌려 준다
  let replies = 0;
  const reading = createClaudeCodeAgent({
    find: () => "claude.exe",
    replay: async () => true,
    spawnClaude: () =>
      claudeFake((message, send) => {
        if (message.type !== "user") return;
        replies += 1;
        send({ type: "user", isReplay: true, message: message.message });
        if (replies === 1) setTimeout(() => send({ type: "result", subtype: "success", is_error: false, result: "끝", session_id: "s" }), 60);
      }),
  });
  const first = reading.run({ text: "첫", cwd: os.tmpdir(), ask: async () => true });
  setTimeout(() => assert.equal(reading.note("더"), true), 15);
  const started = Date.now();
  const done = await first;
  assert.equal(done.lost, 0);
  assert.ok(Date.now() - started < 1000, "읽은 말은 기다리지 않는다");
  // 읽었다는 답이 끝내 없으면 lost
  const deaf = createClaudeCodeAgent({
    find: () => "claude.exe",
    replay: async () => true,
    spawnClaude: () => claudeFake((message, send) => message.type === "user" && !message.message.content.includes("더") && (send({ type: "user", isReplay: true, message: message.message }), setTimeout(() => send({ type: "result", subtype: "success", is_error: false, result: "끝", session_id: "s" }), 40))),
  });
  const lostRun = deaf.run({ text: "첫", cwd: os.tmpdir(), ask: async () => true });
  setTimeout(() => deaf.note("더"), 10);
  const timer = setTimeout(() => {}, 0);
  clearTimeout(timer);
  const t = Date.now();
  const lost = await Promise.race([lostRun, new Promise((resolve) => setTimeout(() => resolve("late"), 3000))]);
  assert.equal(lost, "late", "못 읽은 말이 있으면 잠깐 기다린다");
  deaf.close();
});

test("Claude Code: close는 일하던 프로세스를 끝낸다", async () => {
  const child = claudeFake(() => {});
  const agent = createClaudeCodeAgent({ find: () => "claude.exe", spawnClaude: () => child });
  const running = agent.run({ text: "x", cwd: os.tmpdir(), ask: async () => true });
  running.catch(() => {});
  await new Promise((resolve) => setTimeout(resolve, 20));
  agent.close();
  assert.notEqual(child.exitCode, null);
  await assert.rejects(running);
});

const codexBase = ({ resume, steer, turn } = {}) =>
  fakeChild((message, send) => {
    const { id, method, params } = message;
    if (method === "initialize") send({ id, result: {} });
    if (method === "account/read") send({ id, result: { account: { email: "a@b" } } });
    if (method === "thread/resume") resume ? send(resume(id)) : send({ id, error: { code: -1, message: "thread not found" } });
    if (method === "thread/start") send({ id, result: { thread: { id: "thr-new" } } });
    if (method === "turn/steer") steer ? send(steer(id)) : send({ id, result: {} });
    if (method === "turn/start") {
      send({ id, result: { turn: { id: "t1" } } });
      send({ method: "turn/started", params: { threadId: params.threadId, turn: { id: "t1" } } });
      if (turn) turn(send, params.threadId);
    }
  });

test("Codex: 이어 가던 대화가 없으면 NO_SESSION, 실패·로그아웃은 한국어로 session을 싣는다", async () => {
  const codex = createCodex({ find: () => "codex.exe", openBrowser: () => {}, spawnServer: () => codexBase() });
  await assert.rejects(codex.run({ text: "x", session: "old", cwd: os.tmpdir(), ask: async () => true }), { code: "NO_SESSION" });
  codex.close();
  const failing = createCodex({
    find: () => "codex.exe",
    openBrowser: () => {},
    spawnServer: () => codexBase({ turn: (send, threadId) => send({ method: "turn/completed", params: { threadId, turn: { id: "t1", status: "failed", error: { message: "stream error: 429 Too Many Requests" } } } }) }),
  });
  await assert.rejects(failing.run({ text: "x", cwd: os.tmpdir(), ask: async () => true }), (error) => error.code === "CODEX" && error.session === "thr-new" && /한도/.test(error.message) && !/stream error/.test(error.message));
  failing.close();
  const out = createCodex({
    find: () => "codex.exe",
    openBrowser: () => {},
    spawnServer: () => codexBase({ turn: (send, threadId) => send({ method: "turn/completed", params: { threadId, turn: { id: "t1", status: "failed", error: { message: "401 Unauthorized: token expired, please sign in again" } } } }) }),
  });
  await assert.rejects(out.run({ text: "x", cwd: os.tmpdir(), ask: async () => true }), { code: "SIGNED_OUT" });
  out.close();
});

test("Codex: 말을 넣지 못하면 false로 알려 다음 부탁으로 넘기게 한다", async () => {
  const server = codexBase({ steer: (id) => ({ id, error: { code: -1, message: "turn is over" } }) });
  const codex = createCodex({ find: () => "codex.exe", openBrowser: () => {}, spawnServer: () => server });
  const running = codex.run({ text: "x", cwd: os.tmpdir(), signal: undefined, ask: async () => true });
  running.catch(() => {});
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(await codex.note("더"), false);
  codex.close();
  await assert.rejects(running);
  assert.equal(codex.note("일 없을 때"), false); // 하는 일이 없으면 바로 거짓
});

test("Codex: 상태를 못 읽어도 서버가 계속 남지 않게 쉬는 시간을 건다", async () => {
  const server = fakeChild((message, send) => {
    if (message.method === "initialize") send({ id: message.id, result: {} });
    if (message.method === "account/read") send({ id: message.id, error: { code: -1, message: "boom" } });
  });
  const codex = createCodex({ find: () => "codex.exe", openBrowser: () => {}, spawnServer: () => server });
  assert.equal((await codex.status()).connected, false);
  codex.close();
});

test("기록: 한도에 닿으면 한꺼번에 덜어 내 매번 다시 쓰지 않는다", () => {
  const flip = (buffer) => Buffer.from(buffer.map((byte) => byte ^ 0x5a));
  const safeStorage = { isEncryptionAvailable: () => true, encryptString: (text) => flip(Buffer.from(text)), decryptString: (buffer) => flip(buffer).toString() };
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "mallo-keep-")), "history.bin");
  const past = createHistory({ file, safeStorage });
  for (let index = 0; index < 5001; index += 1) past.add({ user: `u${index}`, ai: "a", topic: 1 });
  assert.equal(past.count(), 4500);
  assert.equal(past.topics({ count: 150 }).topics.length, 1);
});

test("읽기만 하는 명령 판정: 파이프 뒤에서 별칭(tee·sc·ni·mv)으로 파일을 쓰는 명령은 가볍게 보지 않는다", () => {
  const { readOnlyCommand, reasonOf } = require("../desktop/main/ai/steps");
  for (const command of ["Get-Content a.txt | tee b.txt", "Get-Content a | sc b.txt", "Get-ChildItem | ni x", "cat a | mv b c", "ls | clip", "Get-Content a | Tee-Object b"]) assert.equal(readOnlyCommand(command), false, command);
  for (const command of ["Get-ChildItem -Recurse", "Get-Content a.txt | Select-String 오류", "rg 견적 docs | Select-Object -First 5", "Get-ChildItem | Sort-Object Length"]) assert.equal(readOnlyCommand(command), true, command);
  // 경로가 너무 길다는 Windows 오류를 '대화가 길어졌다'로 잘못 알리지 않는다
  assert.doesNotMatch(reasonOf("The filename or extension is too long"), /대화가/);
  assert.match(reasonOf("prompt is too long"), /대화가 너무 길어졌어요/);
});
