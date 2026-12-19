// 내 컴퓨터의 작은 AI가 부탁을 끝까지 하게 거드는 흐름: 하지 않은 일을 했다고 하면 기록과 견주고, 도구 부르는 모양이 깨져도 되살린다.
const test = require("node:test");
const assert = require("node:assert/strict");
const { createAgent } = require("../desktop/main/agent");
const { createLocal, lift } = require("../desktop/main/ai/local");
const { TOOLS } = require("../desktop/main/tools");

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const lines = (...events) => new Response(`${events.map((event) => JSON.stringify(event)).join("\n")}\n`, { status: 200 });
const say = (content) => lines({ message: { content }, done: true, done_reason: "stop" });
const call = (name, args) => lines({ message: { content: "", tool_calls: [{ function: { name, arguments: args } }] }, done: true, done_reason: "stop" });

/** 켜진 Ollama 흉내: 부를 때마다 차례대로 답한다 */
const ollama = (answers) => {
  const sent = [];
  const fetch = async (url, init) => {
    const target = String(url);
    if (target.endsWith("/api/tags")) return json({ models: [{ name: "m" }] });
    if (target.endsWith("/api/show")) return json({ capabilities: ["completion", "tools"], model_info: { "x.context_length": 32768 } });
    if (target.endsWith("/api/chat")) {
      sent.push(JSON.parse(init.body));
      return answers.shift()();
    }
    throw new TypeError("fetch failed");
  };
  return { fetch, sent };
};
const work = async (answers, request, calls = []) => {
  const fake = ollama(answers);
  const local = createLocal({ fetch: fake.fetch, places: ["http://127.0.0.1:11434"] });
  const [model] = await local.listModels();
  const events = [];
  const desk = {
    begin() {}, reset() {}, forget() {}, left: () => 0,
    call: async (name, args) => (calls.push(name), { text: name === "type_text" ? "글을 넣었어요" : "[창] 메모장" }),
  };
  const agent = createAgent({ desk, createConversation: (options) => local.createConversation({ ...options, model: model.id }), onEvent: (event) => events.push(event) });
  const result = await agent.run(request);
  return { result, events, sent: fake.sent };
};

test("로컬 AI: 하지 않은 일을 했다고 답하면 기록과 견주어 실제로 하게 시킨다", async () => {
  const calls = [];
  const { result, sent } = await work([() => say("메모장에 안녕이라고 적었어요."), () => call("list_windows", {}), () => call("type_text", { window: 1, text: "안녕" }), () => say("메모장에 안녕을 적었어요.")], "메모장에 안녕 적어 줘", calls);
  assert.deepEqual(calls, ["list_windows", "type_text"], "답만 하고 끝내지 않고 도구로 실제로 한다");
  assert.equal(result.text, "메모장에 안녕을 적었어요.");
  const second = sent[1].messages.map((message) => message.content).join("\n");
  assert.match(second, /실제로 움직인 일이 없다/);
});

test("로컬 AI: 하겠다는 말만 하고 끝내도 한 번 되돌려 이어서 하게 한다", async () => {
  const calls = [];
  const { result } = await work([() => say("확인해 보겠습니다."), () => call("look", { window: 1 }), () => say("창에는 메모장이 열려 있어요.")], "메모장 창을 확인해 줘", calls);
  assert.deepEqual(calls, ["look"]);
  assert.match(result.text, /메모장/);
});

test("로컬 AI: 도구 부르는 모양을 글로 적으면 도구 호출로 되살리고, 화면에 비친 글은 지운다", async () => {
  const calls = [];
  const { events, result } = await work([() => say('```json\n{"name": "look", "arguments": {"window": 1}}\n```'), () => say("창에는 메모장이 있어요.")], "화면을 읽어 줘", calls);
  assert.deepEqual(calls, ["look"]);
  assert.equal(result.text, "창에는 메모장이 있어요.");
  assert.ok(events.some((event) => event.type === "redo"));
});

test("로컬 AI: 글 속의 JSON이나 우리 도구가 아닌 이름은 도구 호출로 보지 않는다", () => {
  const tools = [{ name: "look" }];
  assert.deepEqual(lift('{"name":"look","arguments":{"a":1}}', tools), { name: "look", args: { a: 1 } });
  assert.deepEqual(lift('<tool_call>\n{"name":"look","parameters":{}}\n</tool_call>', tools), { name: "look", args: {} });
  assert.deepEqual(lift('{"name":"rm_rf","arguments":{}}', tools), { name: "rm_rf", args: {} }); // 없는 도구: 검사가 돌려보낸다
  assert.equal(lift('{"name":"look"}', tools), null);
  assert.equal(lift('이렇게 부르면 돼요: {"name":"look","arguments":{}}', tools), null);
  assert.equal(lift("{ 깨진", tools), null);
  assert.equal(lift('{"name":"look","arguments":3}', tools), null);
  assert.equal(lift('{"title":"보고서","parameters":{}}', tools), null);
});

test("로컬 AI: 모델이 값을 깨뜨려 보내면 AI에게 다시 부르라고 알리고, 프로그램이 꺼지면 쉬운 말로 끝낸다", async () => {
  const calls = [];
  const { result, sent } = await work([() => call("look", "{깨진"), () => call("look", { window: 1 }), () => say("읽었어요.")], "화면을 읽어 줘", calls);
  assert.deepEqual(calls, ["look"]);
  assert.equal(result.text, "읽었어요.");
  assert.ok(sent[1].messages.some((message) => /JSON/.test(message.content || "")));
  await assert.rejects(() => work([() => { throw new TypeError("fetch failed"); }], "화면을 읽어 줘"), { code: "LOCAL_DOWN" });
});

// ── 진짜 연결로: 멈추기와 갑자기 꺼짐 ──
const http = require("node:http");
const fakeOllamaServer = (chat) =>
  new Promise((resolve) => {
    const server = http.createServer((request, response) => {
      response.setHeader("Content-Type", "application/json");
      if (request.url === "/api/tags") return response.end(JSON.stringify({ models: [{ name: "m" }] }));
      if (request.url === "/api/show") return response.end(JSON.stringify({ capabilities: ["completion", "tools"], model_info: { "x.context_length": 32768 } }));
      request.resume();
      return chat(request, response);
    });
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
const open = async (server) => {
  const home = `http://127.0.0.1:${server.address().port}`;
  const local = createLocal({ fetch: globalThis.fetch, places: [home] });
  const [model] = await local.listModels();
  const conversation = local.createConversation({ system: "s", tools: TOOLS, model: model.id });
  conversation.addUser("긴 글을 써 줘");
  return conversation;
};

test("로컬 AI: 글을 받는 도중 멈추기를 누르면 바로 멈추고 연결을 끊는다", async () => {
  let closed = false;
  const server = await fakeOllamaServer((request, response) => {
    response.write(`${JSON.stringify({ message: { content: "가나다" }, done: false })}\n`);
    response.on("close", () => (closed = true));
  });
  try {
    const conversation = await open(server);
    const stopper = new AbortController();
    const started = Date.now();
    const pending = conversation.next({ signal: stopper.signal, onText: () => setTimeout(() => stopper.abort(), 20) });
    await assert.rejects(pending, { code: "STOPPED" });
    assert.ok(Date.now() - started < 1500);
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.ok(closed, "서버 쪽 연결이 끊긴다 (모델이 계속 계산하지 않게)");
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test("로컬 AI: 글을 받는 도중 AI 프로그램이 꺼지면 멈추지 않고 쉬운 말로 끝난다", async () => {
  const server = await fakeOllamaServer((request, response) => {
    response.write(`${JSON.stringify({ message: { content: "가나다" }, done: false })}\n`);
    setTimeout(() => response.destroy(), 30);
  });
  try {
    const conversation = await open(server);
    await assert.rejects(() => conversation.next(), (error) => error.code?.startsWith("LOCAL") && /다시 해 주세요|확인해 주세요/.test(error.message));
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test("로컬 AI: 생각만 하는 모델(템플릿이 <think>를 미리 열어 둔 것)은 생각을 따로 받고, 닫는 </think>만 오는 글은 걸러 낸다", async () => {
  const { hideThinking } = require("../desktop/main/ai/local");
  const sent = [];
  const fetch = async (url, init) => {
    const target = String(url);
    if (target.endsWith("/api/tags")) return json({ models: [{ name: "think-only" }, { name: "hybrid" }] });
    if (target.endsWith("/api/show")) {
      const name = JSON.parse(init.body).model;
      return json({ capabilities: ["completion", "tools", "thinking"], template: name === "think-only" ? '<|im_start|>assistant\n<think>\n{{ end }}\n{{- end }}' : '<|im_start|>assistant\n{{ if and $.IsThinkSet (not $.Think) -}}\n<think>\n\n</think>\n\n{{ end -}}' });
    }
    sent.push(JSON.parse(init.body));
    return say("답");
  };
  const local = createLocal({ fetch, places: ["http://127.0.0.1:11434"] });
  const models = await local.listModels();
  for (const model of models) {
    const conversation = local.createConversation({ system: "s", tools: TOOLS, model: model.id });
    conversation.addUser("안녕");
    await conversation.next();
  }
  assert.deepEqual(sent.map((body) => body.think), [true, false]);
  const hide = hideThinking();
  hide.add("Okay, let's see.\n");
  hide.add("</think>\n\n391입니다.");
  assert.equal(hide.text(), "391입니다.");
});

test("로컬 AI: 없는 도구를 글로 부르면 '모르는 도구'라고 돌려보내 AI가 다시 고르게 한다", async () => {
  const calls = [];
  const { result, sent } = await work([() => say('{"name": "send_message", "parameters": {"text": "늦어요"}}'), () => call("list_windows", {}), () => say("창이 세 개 있어요.")], "열려 있는 창을 알려 줘", calls);
  assert.deepEqual(calls, ["list_windows"]);
  assert.equal(result.text, "창이 세 개 있어요.");
  assert.ok(sent[1].messages.some((message) => /모르는 도구예요: send_message/.test(message.content || "")));
});
