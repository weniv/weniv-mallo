// AI 연결의 오류: 어느 연결이든 영어 원문 대신 쉬운 한국어로, 무엇을 하면 되는지 알려 주고 멈추지 않고 끝난다.
const test = require("node:test");
const assert = require("node:assert/strict");
const os = require("node:os");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const { createChatGPT, readEvents } = require("../desktop/main/ai/chatgpt");
const { createClaude } = require("../desktop/main/ai/claude");
const { createLocal } = require("../desktop/main/ai/local");
const { createCodex } = require("../desktop/main/ai/codex");
const { createClaudeCodeAgent } = require("../desktop/main/ai/claudeCodeAgent");
const { plainWhy, reasonOf } = require("../desktop/main/ai/steps");
const { TOOLS } = require("../desktop/main/tools");

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const sse = (text) => new Response(text, { status: 200, headers: { "Content-Type": "text/event-stream" } });
const noEnglish = (error) => assert.ok(!/[A-Za-z]{4,}/.test(error.message.replace(/ChatGPT|Claude|Codex|Ollama|LM Studio|weniv mallo|Studio|Code/g, "")), `영어가 보인다: ${error.message}`);

const gpt = (fetch) => {
  const conversation = createChatGPT({ fetch, auth: { accessToken: async () => "t" } }).createConversation({ system: "s", tools: TOOLS, model: "m" });
  conversation.addUser("안녕");
  return conversation;
};
const claude = (fetch) => {
  const conversation = createClaude({ getKey: () => "k", fetch }).createConversation({ system: "s", tools: TOOLS, model: "m" });
  conversation.addUser("안녕");
  return conversation;
};

test("영어로 온 까닭을 쉬운 말로: 모델·요금·길이·바쁨", () => {
  assert.match(plainWhy("The model `x` does not exist", 404), /모델/);
  assert.doesNotMatch(plainWhy("The model `x` does not exist", 404), /알아서/); // API에는 '알아서'가 없다
  assert.match(plainWhy("Your credit balance is too low", 400), /결제/);
  assert.match(plainWhy("prompt is too long: 250000 tokens", 400), /너무 길어/);
  assert.match(plainWhy("Overloaded", 529), /바빠요/);
  assert.match(plainWhy("???", 502), /바빠요/);
  assert.match(plainWhy("???", 400), /다시 부탁/);
  // Codex가 알려 주는 이름(codexErrorInfo)
  assert.match(reasonOf('"contextWindowExceeded"'), /너무 길어/);
  assert.match(reasonOf('"usageLimitExceeded"'), /한도/);
  assert.match(reasonOf('"httpConnectionFailed"'), /인터넷/);
  assert.match(reasonOf("workspace routing discovery failed"), /인터넷/);
  assert.match(reasonOf("The 'gpt-x' model is not supported when using Codex with a ChatGPT account. \"modelNotFound\""), /모델/);
});

test("ChatGPT: 없는 모델·잘못된 요청·인터넷 끊김·깨진 답을 쉬운 말로 알린다", async () => {
  await assert.rejects(() => gpt(async () => json({ error: { message: "The model `m` does not exist", code: "model_not_found", param: "model" } }, 404)).next(), (error) => (noEnglish(error), /모델/.test(error.message) && error.status === 404));
  await assert.rejects(() => gpt(async () => json({ error: { message: "Invalid value: 'foo'.", code: "invalid_value" } }, 400)).next(), (error) => (noEnglish(error), /다시 부탁/.test(error.message)));
  await assert.rejects(() => gpt(async () => sse('data: {"type":"response.output_text.delta", "delta": \n\n')).next(), { code: "INTERRUPTED" });
  await assert.rejects(() => gpt(async () => sse("data: {broken\n\n")).next(), (error) => (noEnglish(error), error.code === "INTERRUPTED"));
  await assert.rejects(() => (async () => { for await (const event of readEvents([Buffer.from("data: {x\n\n")])) void event; })(), { code: "INTERRUPTED" });
});

test("ChatGPT: 인터넷이 끊기면 영어 'fetch failed' 대신 쉬운 말로 알리고, 멈추면 멈춘 것으로 본다", async () => {
  await assert.rejects(() => gpt(async () => { throw new TypeError("fetch failed"); }).next(), (error) => error.code === "NETWORK" && /인터넷/.test(error.message));
  const stopper = new AbortController();
  stopper.abort();
  await assert.rejects(() => gpt(async () => { throw Object.assign(new Error("aborted"), { code: "STOPPED" }); }).next({ signal: stopper.signal }), { code: "STOPPED" });
});

test("Claude API: 없는 모델·과부하·결제·너무 긴 글·깨진 답을 쉬운 말로 알린다", async () => {
  const fail = (status, type, message) => claude(async () => json({ type: "error", error: { type, message } }, status)).next();
  await assert.rejects(() => fail(404, "not_found_error", "model: x"), (error) => (noEnglish(error), /모델/.test(error.message)));
  await assert.rejects(() => fail(529, "overloaded_error", "Overloaded"), (error) => (noEnglish(error), /바빠요/.test(error.message)));
  await assert.rejects(() => fail(400, "invalid_request_error", "Your credit balance is too low to access the Anthropic API."), (error) => (noEnglish(error), /결제/.test(error.message) && /credit balance/.test(error.detail)));
  await assert.rejects(() => fail(400, "invalid_request_error", "prompt is too long: 250000 tokens > 200000 maximum"), (error) => (noEnglish(error), /너무 길어/.test(error.message)));
  await assert.rejects(() => claude(async () => sse("event: message_start\ndata: {broken\n\n")).next(), (error) => (noEnglish(error), error.code === "INTERRUPTED"));
});

// ── 이 컴퓨터의 AI ──
const tags = { models: [{ name: "m" }] };
const info = { capabilities: ["completion", "tools"], model_info: { "x.context_length": 32768 } };
const ollama = (chat) => async (url, init) => {
  const target = String(url);
  if (target.endsWith("/api/tags")) return json(tags);
  if (target.endsWith("/api/show")) return json(info);
  if (target.endsWith("/api/chat")) return chat(init);
  throw new TypeError("fetch failed");
};
const ask = async (chat) => {
  const local = createLocal({ fetch: ollama(chat), places: ["http://127.0.0.1:11434"] });
  const [model] = await local.listModels();
  const conversation = local.createConversation({ system: "s", tools: TOOLS, model: model.id });
  conversation.addUser("안녕");
  return conversation.next();
};

test("로컬 AI: 모델이 없거나 프로그램이 멈추면 영어 대신 무엇을 하면 되는지 알린다", async () => {
  await assert.rejects(() => ask(async () => json({ error: "model 'm' not found" }, 404)), (error) => (noEnglish(error), error.code === "LOCAL_MODEL" && /다시 골라/.test(error.message)));
  await assert.rejects(() => ask(async () => json({ error: "llama runner process has terminated: exit status 2" }, 500)), (error) => (noEnglish(error), error.code === "LOCAL" && /작은 모델|다시 켜/.test(error.message) && /llama runner/.test(error.detail)));
  await assert.rejects(() => ask(async () => new Response("{broken\n", { status: 200 })), (error) => (noEnglish(error), error.code === "LOCAL"));
  await assert.rejects(() => ask(async () => { throw new TypeError("fetch failed"); }), { code: "LOCAL_DOWN" });
});

test("로컬 AI: 프로그램이 도구의 값이 깨졌다고 500으로 알려도 한 번 더 시킨다", async () => {
  let calls = 0;
  const answer = await ask(async () => {
    calls += 1;
    if (calls === 1) return json({ error: "error parsing tool call: raw='{\"a\":' err=unexpected end of JSON input" }, 500);
    return new Response(`${JSON.stringify({ message: { content: "됐어요" }, done: true, done_reason: "stop" })}\n`, { status: 200 });
  });
  assert.equal(calls, 2);
  assert.equal(answer.text, "됐어요");
});

// ── Codex ──
const fakeChild = (reply) => {
  const child = new EventEmitter();
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.exitCode = null;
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
    for (const line of lines.filter(Boolean)) reply?.(JSON.parse(line), send, child);
  });
  return child;
};
const codexFailing = (error, info = "") => fakeChild((message, send) => {
  const { id, method } = message;
  if (method === "initialize") send({ id, result: {} });
  if (method === "thread/start") send({ id, result: { thread: { id: "thr" } } });
  if (method === "turn/start") {
    send({ id, result: { turn: { id: "t1" } } });
    send({ method: "turn/completed", params: { threadId: "thr", turn: { id: "t1", status: "failed", error: { message: error, codexErrorInfo: info } } } });
  }
});
const tryCodex = (spawnServer) => createCodex({ find: () => "codex.exe", openBrowser() {}, spawnServer }).run({ text: "x", cwd: os.tmpdir(), ask: async () => true });

test("Codex: 모델 틀림·인터넷 끊김·한도·로그인 풀림을 쉬운 말로 알린다", async () => {
  await assert.rejects(() => tryCodex(() => codexFailing("The 'gpt-x' model is not supported when using Codex with a ChatGPT account.", "modelNotFound")), (error) => (noEnglish(error), /모델/.test(error.message) && error.code === "CODEX"));
  await assert.rejects(() => tryCodex(() => codexFailing("workspace routing discovery failed", "other")), (error) => /인터넷/.test(error.message));
  await assert.rejects(() => tryCodex(() => codexFailing("", "usageLimitExceeded")), (error) => /한도/.test(error.message));
  await assert.rejects(() => tryCodex(() => codexFailing("Your access token could not be refreshed", "unauthorized")), { code: "SIGNED_OUT" });
});

test("Codex: 앱 서버를 모르는 낡은 판은 새 판으로 바꾸라고 알리고, 갑자기 꺼져도 멈추지 않고 끝난다", async () => {
  const old = () => {
    const child = fakeChild();
    setTimeout(() => {
      child.stderr.write("error: unrecognized subcommand 'app-server'\n");
      setTimeout(() => child.kill(), 5);
    }, 5);
    return child;
  };
  await assert.rejects(() => tryCodex(old), (error) => error.code === "OLD" && /새 판/.test(error.message));
  const dies = () => fakeChild((message, send, child) => {
    if (message.method === "initialize") send({ id: message.id, result: {} });
    if (message.method === "thread/start") send({ id: message.id, result: { thread: { id: "thr" } } });
    if (message.method === "turn/start") setTimeout(() => child.kill(), 5);
  });
  await assert.rejects(() => tryCodex(dies), { code: "CODEX" });
});

// ── Claude Code ──
const claudeFailing = (result) => fakeChild((message, send) => {
  if (message.type === "control_request") send({ type: "control_response", response: { subtype: "success", request_id: message.request_id } });
  if (message.type === "user") send({ type: "result", subtype: "error_during_execution", is_error: true, result, session_id: "s1" });
});
const tryClaudeCode = (spawnClaude) => createClaudeCodeAgent({ find: () => "claude.exe", spawnClaude, replay: async () => false }).run({ text: "x", cwd: os.tmpdir(), ask: async () => true });

test("Claude Code: 속도 제한·과부하·모델 틀림·로그인 풀림·낡은 판·빈 답을 쉬운 말로 알린다", async () => {
  const cases = [
    ["API Error: 429 rate_limit_error: This request would exceed your account's rate limit.", "CLAUDE_CODE", /한도/],
    ["API Error: 529 overloaded_error", "CLAUDE_CODE", /바빠요/],
    ["There's an issue with the selected model (nope). It may not exist or you may not have access to it.", "CLAUDE_CODE", /모델/],
    ["Invalid API key · Please run /login", "SIGNED_OUT", /로그인/],
  ];
  for (const [text, code, message] of cases) await assert.rejects(() => tryClaudeCode(() => claudeFailing(text)), (error) => (noEnglish(error), error.code === code && message.test(error.message)), text);
  // 낡은 판: 모르는 옵션이라며 아무 말 없이 끝난다
  const old = () => {
    const child = fakeChild();
    setTimeout(() => {
      child.stderr.write("error: unknown option '--permission-prompt-tool'\n");
      child.kill();
    }, 5);
    return child;
  };
  await assert.rejects(() => tryClaudeCode(old), (error) => error.code === "OLD" && /새 판/.test(error.message));
  // 빈 답: 멈추지 않고 '끝났어요'로 끝난다
  const empty = await tryClaudeCode(() => fakeChild((message, send) => {
    if (message.type === "user") send({ type: "result", subtype: "success", is_error: false, result: "", session_id: "s1" });
  }));
  assert.equal(empty.text, "끝났어요.");
});

test("ChatGPT: 답을 받는 도중 멈추면 바로 STOPPED로 끝난다 (진짜 연결)", async () => {
  const http = require("node:http");
  let closed = false;
  const server = http.createServer((request, response) => {
    request.resume();
    response.writeHead(200, { "Content-Type": "text/event-stream" });
    response.write(`data: ${JSON.stringify({ type: "response.output_text.delta", delta: "가나다" })}\n\n`);
    response.on("close", () => (closed = true));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const port = server.address().port;
    const fetch = (url, init) => globalThis.fetch(String(url).replace("https://api.openai.com", `http://127.0.0.1:${port}`), init);
    const conversation = createChatGPT({ fetch, auth: { accessToken: async () => "t" } }).createConversation({ system: "s", tools: TOOLS, model: "m" });
    conversation.addUser("긴 글");
    const stopper = new AbortController();
    const started = Date.now();
    await assert.rejects(conversation.next({ signal: stopper.signal, onText: () => setTimeout(() => stopper.abort(), 20) }), { code: "STOPPED" });
    assert.ok(Date.now() - started < 1500);
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.ok(closed);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test("Codex: 대화를 여는 사이에 멈추면 부탁을 보내지 않고 바로 멈춘다", async () => {
  const stopper = new AbortController();
  let sent = false;
  const server = fakeChild((message, send) => {
    if (message.method === "initialize") send({ id: message.id, result: {} });
    if (message.method === "thread/start") setTimeout(() => send({ id: message.id, result: { thread: { id: "thr" } } }), 40);
    if (message.method === "turn/start") sent = true;
  });
  const codex = createCodex({ find: () => "codex.exe", openBrowser() {}, spawnServer: () => server });
  const running = codex.run({ text: "x", cwd: os.tmpdir(), signal: stopper.signal, ask: async () => true });
  setTimeout(() => stopper.abort(), 10);
  await assert.rejects(running, (error) => error.code === "STOPPED" && error.session === "thr");
  assert.equal(sent, false);
  codex.close();
});
