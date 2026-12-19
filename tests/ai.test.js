const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createChatGPTAuth, PLAN_SCOPE } = require("../desktop/main/ai/chatgptAuth");
const { createChatGPT } = require("../desktop/main/ai/chatgpt");
const { createClaude } = require("../desktop/main/ai/claude");
const { createSecrets, createSettings, createLog } = require("../desktop/main/store");
const { TOOLS, SYSTEM } = require("../desktop/main/tools");

const memory = (values = {}) => ({ get: (key) => values[key] ?? null, set: (key, value) => { if (value === null) delete values[key]; else values[key] = value; }, values });
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

// ── 로그인 ──
const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: "jwk" }), kid: "k1" };
const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
const idToken = (claims) => {
  const body = `${part({ alg: "RS256", kid: "k1" })}.${part(claims)}`;
  return `${body}.${crypto.sign("sha256", Buffer.from(body), privateKey).toString("base64url")}`;
};
const login = ({ claims = {}, scope = `openid ${PLAN_SCOPE}`, secrets = memory(), tamper = (url) => url } = {}) => {
  const sent = [];
  let asked;
  const fetch = async (url, init = {}) => {
    const target = String(url);
    if (target.endsWith("/openid-configuration")) return json({ jwks_uri: "https://auth.openai.com/jwks", revocation_endpoint: "https://auth.openai.com/revoke" });
    if (target.endsWith("/jwks")) return json({ keys: [jwk] });
    sent.push([target, Object.fromEntries(new URLSearchParams(init.body))]);
    if (target.endsWith("/revoke")) return json({});
    const now = Date.now() / 1000;
    return json({ access_token: `a${sent.length}`, refresh_token: `r${sent.length}`, expires_in: 3600, scope, id_token: idToken({ iss: "https://auth.openai.com", aud: "oaiapp_1", sub: "u1", email: "me@example.com", exp: now + 600, nonce: asked.searchParams.get("nonce"), ...claims }) });
  };
  const auth = createChatGPTAuth({
    fetch,
    secrets,
    openBrowser: (url) => {
      asked = new URL(url);
      const back = new URL(asked.searchParams.get("redirect_uri"));
      back.search = new URLSearchParams({ code: "c1", state: asked.searchParams.get("state"), client_id: "oaiapp_1" });
      setTimeout(() => globalThis.fetch(tamper(back), { redirect: "follow" }).catch(() => {}), 10);
    },
  });
  return { auth, secrets, sent, asked: () => asked };
};

test("ChatGPT 로그인: 처음에는 새 앱으로 등록하고, 받은 앱 번호를 다음에 쓴다", async () => {
  const run = login();
  assert.deepEqual(await run.auth.signIn(), { email: "me@example.com", planEnabled: true });
  const query = run.asked().searchParams;
  assert.equal(query.get("client_id"), "dynamic_agent_client");
  assert.equal(query.get("agent_name_hint"), "weniv mallo");
  assert.equal(query.get("code_challenge_method"), "S256");
  assert.match(query.get("redirect_uri"), /^http:\/\/127\.0\.0\.1:\d+\/auth\/callback$/);
  const [, exchange] = run.sent[0];
  assert.equal(crypto.createHash("sha256").update(exchange.code_verifier).digest("base64url"), query.get("code_challenge"));
  assert.equal(exchange.client_id, "oaiapp_1");
  assert.equal(run.secrets.get("chatgpt").accessToken, "a1");

  const again = login({ secrets: run.secrets });
  await again.auth.signIn();
  assert.equal(again.asked().searchParams.get("client_id"), "oaiapp_1");
  assert.equal(again.asked().searchParams.has("agent_name_hint"), false);
  assert.equal(again.asked().searchParams.get("ext_agent_host_id"), query.get("ext_agent_host_id"));
});

test("짝이 안 맞는 로그인 답은 받지 않는다", async () => {
  for (const claims of [{ nonce: "other" }, { aud: "someone-else" }, { iss: "https://evil.example" }, { exp: 1 }]) {
    const run = login({ claims });
    await assert.rejects(() => run.auth.signIn());
    assert.equal(run.secrets.get("chatgpt"), null);
  }
  const forged = login({ tamper: (url) => { url.searchParams.set("state", "x"); return url; } });
  const promise = forged.auth.signIn();
  promise.catch(() => {});
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(forged.sent.length, 0);
  forged.auth.cancel();
  await assert.rejects(promise, { code: "CANCELED" });
});

test("요금제 사용을 허락하지 않았으면 알려 준다", async () => {
  assert.equal((await login({ scope: "openid" }).auth.signIn()).planEnabled, false);
});

test("열쇠 새로 받기는 한 번에 하나만, 새 열쇠로 바꿔 둔다. 끊으면 지우고 알린다", async () => {
  const run = login();
  await run.auth.signIn();
  run.secrets.values.chatgpt.expiresAt = 0;
  assert.deepEqual(await Promise.all([run.auth.accessToken(), run.auth.accessToken()]), ["a2", "a2"]);
  assert.equal(run.sent.length, 2);
  assert.equal(run.sent[1][1].refresh_token, "r1");
  assert.equal(run.secrets.get("chatgpt").refreshToken, "r2");
  assert.deepEqual(await run.auth.signOut(), { revoked: true });
  assert.equal(run.sent[2][1].token, "r2");
  assert.equal(run.auth.status().connected, false);
  await assert.rejects(() => run.auth.accessToken(), { code: "SIGNED_OUT" });
});

// ── ChatGPT 묻기 ──
const stream = (events) => new Response(events.map((event) => `event: ${event.type}\r\ndata: ${JSON.stringify(event)}\r\n\r\n`).join(""), { status: 200 });
const chatgpt = (answers) => {
  const requests = [];
  const client = createChatGPT({
    auth: { accessToken: async ({ force }) => (force ? "new" : "old") },
    fetch: async (url, init) => {
      requests.push({ url, init, body: init.body ? JSON.parse(init.body) : null });
      const answer = answers.shift();
      return typeof answer === "function" ? answer() : answer;
    },
  });
  return { requests, conversation: client.createConversation({ system: SYSTEM, tools: TOOLS, model: "m" }) };
};
const call = { type: "function_call", call_id: "c1", name: "look", arguments: '{"window":1}' };
const reasoning = { type: "reasoning", id: "r1", encrypted_content: "zz", summary: [] };

test("ChatGPT: 도구 부르기 → 그림이 든 답 → 마지막 말", async () => {
  const { requests, conversation } = chatgpt([
    stream([{ type: "response.output_item.done", output_index: 0, item: reasoning }, { type: "response.output_item.done", output_index: 1, item: call }, { type: "response.completed", response: {} }]),
    stream([{ type: "response.output_text.delta", delta: "했어" }, { type: "response.output_item.done", output_index: 0, item: { type: "message", role: "assistant", content: [{ type: "output_text", text: "했어요" }] } }, { type: "response.completed", response: {} }]),
  ]);
  conversation.addUser("봐 줘");
  assert.deepEqual((await conversation.next()).calls, [{ id: "c1", name: "look", args: { window: 1 } }]);
  conversation.addResults([{ id: "c1", text: "화면", image: { data: "AA", mime: "image/png" } }]);
  const heard = [];
  assert.equal((await conversation.next({ onText: (text) => heard.push(text) })).text, "했어요");
  assert.deepEqual(heard, ["했어"]);
  const { body } = requests[1];
  assert.equal(body.store, false);
  assert.deepEqual(body.input.slice(1, 3), [reasoning, call]);
  assert.equal(body.input[3].output[1].image_url, "data:image/png;base64,AA");
  assert.equal(body.tools[0].type, "namespace");
  assert.notEqual(body.tools[0].name, "computer");
});

test("ChatGPT: 중간에 끊긴 답은 성공으로 보지 않고, 한도는 사용량 화면을 알려 준다", async () => {
  const cut = chatgpt([stream([{ type: "response.output_text.delta", delta: "반만" }])]);
  cut.conversation.addUser("a");
  await assert.rejects(() => cut.conversation.next(), { code: "INTERRUPTED" });

  const limited = chatgpt([json({ error: { code: "subscription_sharing_usage_limit_exceeded", message: "x" } }, 429)]);
  limited.conversation.addUser("a");
  await assert.rejects(() => limited.conversation.next(), (error) => error.manageUrl === "https://chatgpt.com/settings/usage");
  assert.equal(limited.requests.length, 1);
});

test("ChatGPT: 401이면 열쇠를 새로 받아 한 번만 다시 보낸다", async () => {
  const { requests, conversation } = chatgpt([json({ detail: "expired" }, 401), json({ detail: "expired" }, 401)]);
  conversation.addUser("a");
  await assert.rejects(() => conversation.next(), /연결이 풀렸어요/);
  assert.deepEqual(requests.map((item) => item.init.headers.Authorization), ["Bearer old", "Bearer new"]);
});

// ── Claude 묻기 ──
const claudeStream = (blocks, stop = "end_turn") => {
  const events = [{ type: "message_start", message: { id: "m", type: "message", role: "assistant", model: "claude-opus-5-5", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } }];
  blocks.forEach((block, index) => {
    const empty = block.type === "text" ? { type: "text", text: "" } : block.type === "thinking" ? { type: "thinking", thinking: "", signature: "" } : { ...block, input: {} };
    events.push({ type: "content_block_start", index, content_block: empty });
    if (block.type === "text") events.push({ type: "content_block_delta", index, delta: { type: "text_delta", text: block.text } });
    if (block.type === "thinking") events.push({ type: "content_block_delta", index, delta: { type: "signature_delta", signature: block.signature } });
    if (block.type === "tool_use") events.push({ type: "content_block_delta", index, delta: { type: "input_json_delta", partial_json: JSON.stringify(block.input) } });
    events.push({ type: "content_block_stop", index });
  });
  events.push({ type: "message_delta", delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 5 } }, { type: "message_stop" });
  return new Response(events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""), { status: 200, headers: { "Content-Type": "text/event-stream" } });
};

test("Claude: 도구 부르기와 생각 조각을 받은 그대로 돌려준다. 열쇠는 사용자가 넣은 것만 쓴다", async () => {
  const requests = [];
  const answers = [claudeStream([{ type: "thinking", signature: "sig" }, { type: "tool_use", id: "t1", name: "look", input: { window: 1 } }], "tool_use"), claudeStream([{ type: "text", text: "했어요" }])];
  process.env.ANTHROPIC_AUTH_TOKEN = "환경변수의 열쇠";
  const claude = createClaude({ getKey: () => "sk-user", fetch: async (url, init) => { requests.push({ url: String(url), headers: new Headers(init.headers), body: JSON.parse(init.body) }); return answers.shift(); } });
  const conversation = claude.createConversation({ system: SYSTEM, tools: TOOLS });
  conversation.addUser("봐 줘");
  assert.deepEqual((await conversation.next()).calls, [{ id: "t1", name: "look", args: { window: 1 } }]);
  conversation.addResults([{ id: "t1", text: "화면", image: { data: "AA", mime: "image/png" } }]);
  assert.equal((await conversation.next()).text, "했어요");
  delete process.env.ANTHROPIC_AUTH_TOKEN;
  assert.equal(new URL(requests[0].url).host, "api.anthropic.com");
  assert.equal(requests[0].headers.get("authorization") || requests[0].headers.get("x-api-key"), "Bearer sk-user");
  const { body } = requests[1];
  assert.equal(body.messages[1].content[0].signature, "sig");
  assert.equal(body.messages[2].content[0].content[1].source.data, "AA");
  assert.equal(body.model, "claude-opus-5-5");
});

test("Claude: 거절·잘린 답·틀린 열쇠를 쉬운 말로 알린다", async () => {
  const ask = async (answer) => {
    const claude = createClaude({ getKey: () => "k", fetch: async () => answer });
    const conversation = claude.createConversation({ system: "s", tools: TOOLS });
    conversation.addUser("a");
    return conversation.next();
  };
  await assert.rejects(() => ask(claudeStream([], "refusal")), { code: "REFUSAL" });
  await assert.rejects(() => ask(claudeStream([{ type: "text", text: "반" }], "max_tokens")), { code: "INCOMPLETE" });
  await assert.rejects(() => ask(json({ type: "error", error: { type: "authentication_error", message: "bad" } }, 401)), { code: "SIGNED_OUT" });
  await assert.rejects(() => createClaude({ getKey: () => null, fetch: async () => assert.fail() }).check(), { code: "SIGNED_OUT" });
});

// ── 이 컴퓨터에 두는 것 ──
test("열쇠는 잠가서만 파일에 쓴다. 잠글 수 없으면 쓰지 않는다", () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "mallo-"));
  const file = path.join(folder, "secrets.bin");
  const lock = (can) => ({ isEncryptionAvailable: () => can, encryptString: (text) => Buffer.from(text).map((byte) => byte ^ 90), decryptString: (data) => Buffer.from(data).map((byte) => byte ^ 90).toString() });
  createSecrets(file, lock(false)).set("claudeKey", "sk-secret");
  assert.equal(fs.existsSync(file), false);
  createSecrets(file, lock(true)).set("claudeKey", "sk-secret");
  assert.doesNotMatch(fs.readFileSync(file, "utf8"), /sk-secret/);
  assert.equal(createSecrets(file, lock(true)).get("claudeKey"), "sk-secret");
  fs.rmSync(folder, { recursive: true });
});

test("설정은 아는 것만 받고, 기록은 오래되면 지운다", () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "mallo-"));
  const settings = createSettings(path.join(folder, "settings.json"));
  settings.set({ speak: true, hack: 1, hotkey: 5 });
  const again = createSettings(path.join(folder, "settings.json")).all();
  assert.equal(again.speak, true);
  assert.equal(again.hack, undefined);
  assert.equal(typeof again.hotkey, "string");
  fs.mkdirSync(path.join(folder, "logs"));
  fs.writeFileSync(path.join(folder, "logs", "2020-01-01.jsonl"), "{}");
  createLog(path.join(folder, "logs")).add({ type: "x" });
  assert.equal(fs.readdirSync(path.join(folder, "logs")).length, 1);
  fs.rmSync(folder, { recursive: true });
});

test("ChatGPT: 인터넷이 잠깐 끊기면 영어 오류 대신 다시 해 보고, 계속 끊기면 쉬운 말로 알린다", async () => {
  const done = { type: "response.output_item.done", output_index: 0, item: { type: "message", role: "assistant", content: [{ type: "output_text", text: "됐어요" }] } };
  const ok = chatgpt([() => { throw new TypeError("fetch failed"); }, stream([done, { type: "response.completed", response: {} }])]);
  ok.conversation.addUser("안녕");
  assert.equal((await ok.conversation.next()).text, "됐어요");
  // 답이 오다 끊긴 것(terminated)도 같다. 글이 나오기 전이면 다시 한다
  const cut = () => new Response(new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode('data: {"type":"response.created"}\n\n')); controller.error(new TypeError("terminated")); } }), { status: 200 });
  const down = chatgpt([cut, cut, cut]);
  down.conversation.addUser("안녕");
  await assert.rejects(() => down.conversation.next(), (error) => error.code === "NETWORK" && /인터넷/.test(error.message) && !/terminated|fetch failed/.test(error.message));
});

test("한 일 기록: 앱을 며칠째 켜 두어도 날이 바뀌면 보관 기간이 지난 기록을 지운다", (context) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "mallo-log-"));
  context.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const old = path.join(folder, "2026-10-01.jsonl");
  context.mock.timers.enable({ apis: ["Date"], now: new Date(2026, 9, 20, 12) });
  const log = createLog(folder, () => 30);
  log.add({ type: "a" });
  fs.writeFileSync(old, "{}\n");
  assert.ok(fs.existsSync(old), "같은 날에는 지우지 않는다");
  context.mock.timers.setTime(new Date(2026, 10, 5, 9).getTime());
  log.add({ type: "b" });
  assert.equal(fs.existsSync(old), false);
  assert.ok(fs.existsSync(path.join(folder, "2026-11-05.jsonl")));
});

test("설정: 메모장·PowerShell로 고쳐 BOM이 붙은 settings.json도 읽는다", (context) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "mallo-set-"));
  context.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const file = path.join(folder, "settings.json");
  fs.writeFileSync(file, `\uFEFF${JSON.stringify({ ai: "claude", hotkey: "F9" })}`);
  const settings = createSettings(file);
  assert.equal(settings.get("ai"), "claude");
  assert.equal(settings.get("hotkey"), "F9");
});

test("ChatGPT: 모델 목록·열쇠 새로 받기도 인터넷이 끊기면 영어 오류 대신 쉬운 말로 알리고, 로그인을 지우지 않는다", async () => {
  const client = createChatGPT({ auth: { accessToken: async () => "t" }, fetch: async () => { throw new TypeError("fetch failed"); } });
  await assert.rejects(() => client.listModels(), (error) => error.code === "NETWORK" && /인터넷/.test(error.message));
  const secrets = memory({ chatgpt: { accessToken: "a", refreshToken: "r", clientId: "c1", expiresAt: 0 } });
  const auth = createChatGPTAuth({ fetch: async () => { throw new TypeError("fetch failed"); }, secrets, openBrowser: () => {} });
  await assert.rejects(() => auth.accessToken(), (error) => error.code === "NETWORK" && /인터넷/.test(error.message));
  assert.equal(secrets.get("chatgpt").refreshToken, "r");
});

test("열쇠 보관함: 읽기에 일시적으로 실패해도 다른 열쇠를 지우지 않고, 끝내 못 읽으면 덮어쓰기 전에 .bad로 남긴다", () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "mallo-"));
  const file = path.join(folder, "secrets.bin");
  let broken = false;
  const lock = { isEncryptionAvailable: () => true, encryptString: (text) => Buffer.from(text).map((byte) => byte ^ 90), decryptString: (data) => { if (broken) throw new Error("잠깐 못 읽음"); return Buffer.from(data).map((byte) => byte ^ 90).toString(); } };
  createSecrets(file, lock).set("chatgpt", { token: "a" });
  createSecrets(file, lock).set("claudeKey", "sk-1");
  // 켤 때 읽기에 실패 → 곧 읽힌다: 다른 열쇠가 그대로 남는다
  broken = true;
  const secrets = createSecrets(file, lock);
  assert.equal(secrets.get("claudeKey"), null);
  broken = false;
  secrets.set("hostId", "h");
  assert.equal(createSecrets(file, lock).get("claudeKey"), "sk-1");
  assert.deepEqual(createSecrets(file, lock).get("chatgpt"), { token: "a" });
  assert.equal(fs.readdirSync(folder).some((name) => name.includes(".bad-")), false);
  // 끝내 못 읽으면: 덮어쓰기 전에 옛 파일을 .bad-시각으로 남긴다
  const before = fs.readFileSync(file);
  broken = true;
  const stuck = createSecrets(file, lock);
  stuck.set("hostId", "새것");
  const bad = fs.readdirSync(folder).filter((name) => name.includes(".bad-"));
  assert.equal(bad.length, 1);
  assert.deepEqual(fs.readFileSync(path.join(folder, bad[0])), before);
  fs.rmSync(folder, { recursive: true });
});
