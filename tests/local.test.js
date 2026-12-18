// 내 컴퓨터의 AI. 실제 답의 모양(Ollama /api/chat, OpenAI 호환 /v1)을 흉내 내는 서버를 이 컴퓨터에 띄워 본다.
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { createLocal, looping, hideThinking, homeOf, straighten } = require("../desktop/main/ai/local");
const { createLocalFetch } = require("../desktop/main/net");

const TOOLS = [{ name: "look", description: "보기", parameters: { type: "object", properties: { window: { type: "integer" }, more: { type: "boolean" } }, required: ["window"] } }];
const serve = async (t, answer) => {
  const asked = [];
  const server = http.createServer((request, response) => {
    let text = "";
    request.on("data", (chunk) => { text += chunk; });
    request.on("end", () => {
      const body = text ? JSON.parse(text) : null;
      asked.push({ path: request.url, body });
      const given = answer(request.url, body, asked);
      response.writeHead(given === undefined ? 404 : Number.isInteger(given.status) ? given.status : 200, { "Content-Type": "application/json" });
      response.end(given === undefined ? '{"error":"not found"}' : given.raw ?? JSON.stringify(given.json ?? given));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  return { home: `http://127.0.0.1:${server.address().port}`, asked };
};
const lines = (...events) => ({ raw: events.map((event) => JSON.stringify(event)).join("\n") });
const events = (...list) => ({ raw: `${list.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("")}data: [DONE]\n\n` });

test("이 컴퓨터 안의 주소로만 보낸다", async () => {
  let sent = 0;
  const fetch = createLocalFetch(async (url, init) => {
    sent += 1;
    assert.equal(init.redirect, "error");
    return { status: 200 };
  });
  for (const url of ["http://192.168.0.50:11434/api/tags", "https://127.0.0.1/", "http://127.0.0.1.evil.example/", "http://ollama.com/api/tags", "http://localhost@evil.example/"]) await assert.rejects(() => fetch(url), /보내지 않았어요/, url);
  assert.equal(sent, 0);
  await fetch("http://127.0.0.1:11434/api/tags");
  assert.equal(homeOf("127.0.0.1:8080/v1"), "http://127.0.0.1:8080");
  for (const address of ["http://example.com", "https://127.0.0.1", "http://192.168.0.50:11434", "ftp://127.0.0.1"]) assert.equal(homeOf(address), null, address);
  await assert.rejects(() => createLocal({ fetch, places: [] }).listModels("http://example.com"), /이 컴퓨터 안의 주소/);
});

test("Ollama: 클라우드 모델은 빼고, 긴 문맥으로 묻고, 도구를 부르고, 답을 잇는다", async (t) => {
  const { home, asked } = await serve(t, (path, body, all) => {
    if (path === "/api/tags") return { models: [{ name: "qwen:4b" }, { name: "big:cloud" }, { name: "far", remote_host: "https://ollama.com" }, { name: "old:7b" }, { name: "embed" }] };
    if (path === "/api/show") return { capabilities: { "qwen:4b": ["completion", "tools", "thinking"], "old:7b": ["completion"], embed: ["embedding"] }[body.model], model_info: { "qwen.context_length": 262144 } };
    if (path === "/api/chat") {
      if (all.filter((item) => item.path === "/api/chat").length === 1) return lines({ message: { content: "" } }, { message: { content: "", tool_calls: [{ function: { name: "look", arguments: { window: "3", more: "true" } } }] } }, { done: true, done_reason: "stop", prompt_eval_count: 25000, eval_count: 10 });
      return lines({ message: { content: "<think>음" } }, { message: { content: "…</think>다 " } }, { message: { content: "했어요" } }, { done: true, done_reason: "stop", prompt_eval_count: 900, eval_count: 10 });
    }
    return undefined;
  });
  const local = createLocal({ fetch: createLocalFetch(), places: [home] });
  const models = await local.listModels();
  assert.deepEqual(models.map(({ name, tools }) => [name, tools]), [["qwen:4b", true], ["old:7b", false]]);
  const conversation = local.createConversation({ system: "지시", tools: TOOLS, model: models[0].id, history: [{ user: "앞", ai: "답" }] });
  conversation.addUser("3번 창 봐 줘");
  const first = await conversation.next();
  assert.deepEqual([first.calls[0].name, first.calls[0].args], ["look", { window: 3, more: true }]);
  assert.equal(conversation.crowded(), true);
  conversation.addResults([{ id: first.calls[0].id, name: "look", text: "화면", image: { mime: "image/png", data: "AAAA" } }]);
  let shown = "";
  const second = await conversation.next({ onText: (text) => { shown += text; } });
  assert.deepEqual([second.text, shown, conversation.crowded()], ["다 했어요", "다 했어요", false]);
  const { body } = asked.at(-1);
  assert.equal(body.options.num_ctx, 32768);
  assert.equal(body.think, false);
  assert.deepEqual(body.messages.map((message) => message.role), ["system", "user", "assistant", "user", "assistant", "tool", "user"]);
  assert.equal(body.messages[5].tool_name, "look");
  assert.ok(!JSON.stringify(body).includes("AAAA"), "그림을 못 보는 모델에 그림을 보냈다");
  await assert.rejects(() => local.createConversation({ system: "", tools: TOOLS, model: models[1].id }).next(), /도구를 쓸 수 없어요/);
});

test("LM Studio: 켜지 않은 모델은 긴 문맥으로 켜고, 짧게 켠 모델은 알려 준다", async (t) => {
  const { home, asked } = await serve(t, (path) => {
    if (path === "/api/v1/models") return { models: [{ type: "llm", key: "qwen/4b", display_name: "Qwen 4B", max_context_length: 262144, loaded_instances: [], capabilities: { vision: true, trained_for_tool_use: true } }, { type: "llm", key: "short", loaded_instances: [{ id: "short:1", config: { context_length: 4096 } }], max_context_length: 8192 }, { type: "embedding", key: "e", loaded_instances: [] }] };
    if (path === "/api/v1/models/load") return { type: "llm", instance_id: "qwen/4b:2", status: "loaded" };
    if (path === "/v1/chat/completions") return events({ choices: [{ delta: { tool_calls: [{ index: 0, id: "a1", function: { name: "look", arguments: "" } }] } }] }, { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '{"window"' } }] } }] }, { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: ":3}" } }] }, finish_reason: "tool_calls" }] }, { choices: [], usage: { total_tokens: 100 } });
    return undefined;
  });
  const local = createLocal({ fetch: createLocalFetch(), places: [home] });
  const models = await local.listModels();
  assert.deepEqual(models.map((model) => model.name), ["Qwen 4B", "short"]);
  const conversation = local.createConversation({ system: "지시", tools: TOOLS, model: models[0].id });
  conversation.addUser("봐 줘");
  assert.deepEqual((await conversation.next()).calls, [{ id: "a1", name: "look", args: { window: 3 } }]);
  assert.deepEqual(asked.find((item) => item.path.endsWith("/load")).body, { model: "qwen/4b", context_length: 32768 });
  assert.equal(asked.at(-1).body.model, "qwen/4b:2");
  conversation.addResults([{ id: "a1", name: "look", text: "화면", image: { mime: "image/png", data: "AAAA" } }]);
  await conversation.next();
  const { messages } = asked.at(-1).body;
  assert.equal(messages[2].tool_calls[0].id, messages[3].tool_call_id);
  assert.match(messages[4].content[1].image_url.url, /^data:image\/png;base64,AAAA$/);
  await assert.rejects(() => local.createConversation({ system: "", tools: TOOLS, model: models[1].id }).next(), /너무 짧아요/);
});

test("켜져 있지 않거나 다른 서버이면 빈 목록, 오류는 쉬운 말로", async (t) => {
  assert.deepEqual(await createLocal({ fetch: createLocalFetch(), places: ["http://127.0.0.1:1"] }).listModels(), []);
  const other = await serve(t, () => undefined);
  assert.deepEqual(await createLocal({ fetch: createLocalFetch(), places: [other.home] }).listModels(), []);
  const { home } = await serve(t, (path) => {
    if (path === "/v1/models") return { data: [{ id: "C:/models/a.gguf", meta: { n_ctx: 32768 } }] };
    if (path === "/v1/chat/completions") return { status: 400, json: { error: { message: "request exceeds the available context size" } } };
    return undefined;
  });
  const local = createLocal({ fetch: createLocalFetch(), places: [] });
  const [model] = await local.listModels(home);
  assert.equal(model.name, "a");
  const conversation = local.createConversation({ system: "", tools: TOOLS, model: model.id });
  conversation.addUser("안녕");
  await assert.rejects(() => conversation.next(), /읽을 수 있는 길이를 넘었어요/);
});

test("조각으로 온 생각 글을 감추고, 글로 적힌 값을 고친다", () => {
  let shown = "";
  const out = hideThinking((text) => { shown += text; });
  for (const piece of ["<thi", "nk>생각", "</th", "ink>\n답", "이 3 < 4", "예요"]) out.add(piece);
  assert.equal(out.text(), "답이 3 < 4예요");
  assert.equal(shown, "답이 3 < 4예요");
  assert.deepEqual(straighten({ window: "a" }, TOOLS[0]), { window: "a" });
});

test("모델이 도구의 값을 쓰다 만 오류는 한 번 더 시키고, 다른 오류는 그대로 알린다", async (t) => {
  let times = 0;
  let broken = "llama-server returned invalid tool call arguments for \"press_keys\": unexpected end of JSON input";
  const { home } = await serve(t, (path) => {
    if (path === "/api/tags") return { models: [{ name: "qwen:4b" }] };
    if (path === "/api/show") return { capabilities: ["completion", "tools"], model_info: { "qwen.context_length": 32768 } };
    if (path !== "/api/chat") return undefined;
    times += 1;
    return times === 1 ? { status: 500, json: { error: broken } } : times === 2 ? lines({ message: { content: "했어요" } }, { done: true, done_reason: "stop" }) : { status: 500, json: { error: broken } };
  });
  const local = createLocal({ fetch: createLocalFetch(), places: [home] });
  const [{ id: model }] = await local.listModels();
  assert.equal((await local.createConversation({ system: "", tools: TOOLS, model }).next()).text, "했어요");
  assert.equal(times, 2);
  broken = "something else";
  await assert.rejects(() => local.createConversation({ system: "", tools: TOOLS, model }).next(), /답하지 못했어요/);
  assert.equal(times, 3);
});

test("같은 말을 되풀이하다 끊기면 쓰던 글을 지우고 한 번 더 시킨다", async (t) => {
  let turns = 0;
  const { home, asked } = await serve(t, (path) => {
    if (path === "/api/tags") return { models: [{ name: "qwen:4b" }] };
    if (path === "/api/show") return { capabilities: ["completion", "tools"], model_info: { "qwen.context_length": 32768 } };
    if (path !== "/api/chat") return undefined;
    turns += 1;
    if (turns === 1) return lines(...Array.from({ length: 60 }, () => ({ message: { content: "영상을 찾아보고 있어요. " } })), { done: true, done_reason: "stop" });
    if (turns === 2) return lines({ message: { content: "찾았어요" } }, { done: true, done_reason: "stop" });
    return lines({ message: { content: "길다" } }, { done: true, done_reason: "length" });
  });
  const local = createLocal({ fetch: createLocalFetch(), places: [home] });
  const conversation = local.createConversation({ system: "지시", tools: TOOLS, model: (await local.listModels())[0].id, history: [] });
  conversation.addUser("영상 찾아 줘");
  let redo = 0;
  assert.equal((await conversation.next({ onRedo: () => { redo += 1; } })).text, "찾았어요");
  assert.equal(redo, 1);
  const bodies = asked.filter((item) => item.path === "/api/chat").map((item) => item.body);
  assert.deepEqual(bodies.map((body) => body.options.temperature), [0.2, 0.6]);
  assert.equal(bodies[1].messages.length, bodies[0].messages.length, "되풀이한 글은 대화에 남기지 않는다");
  await assert.rejects(() => conversation.next(), /너무 길어/);
  assert.equal(turns, 4, "한 번만 더 한다");
  assert.equal(looping(`| 1 | 귤 |\n${"| 품목 | 값 |\n".repeat(4)}${"가나다라 ".repeat(90)}끝`), false);
  assert.equal(looping(Array.from({ length: 40 }, (_, i) => `- [ ] ${i}번째 할 일 적기\n`).join("")), false);
});
