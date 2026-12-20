// 허락의 문. 진짜 손·창·소리·네트워크는 쓰지 않는다: 가짜 손이 불린 횟수만 센다
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createGate, SETTLE_MS } = require("../desktop/main/approval");
const { ASKS, wordAsk } = require("../desktop/main/asks");
const { createDesk } = require("../desktop/main/desk");
const { createEars } = require("../desktop/main/ears");

const ROWS = [{ name: "창", value: "시험방" }, { name: "보낼 글", value: "가짜 글" }];
const TTL = 180_000;
const setup = ({ kind = "send" } = {}) => {
  const it = { at: 1000, shown: null };
  it.gate = createGate({ shown: () => it.shown, now: () => it.at });
  it.shown = it.gate.open(wordAsk({ id: "", kind, reason: "까닭", rows: ROWS }), TTL);
  it.press = (extra = {}) => it.gate.take({ id: it.shown.id, value: true, source: "screen", ...extra });
  it.at += SETTLE_MS;
  return it;
};

test("화면 단추의 허락은 한 번만 쓰인다", () => {
  const it = setup();
  const { id } = it.shown;
  assert.equal(it.press(), true);
  for (const source of ["screen", "phone", "voice"]) for (const value of [true, "always", false]) assert.equal(it.gate.take({ id, value, source }), null);
});

test("말과 단추로 허락하고, 모르는 길로는 안 된다", () => {
  for (const kind of Object.keys(ASKS)) {
    const it = setup({ kind });
    for (const source of ["chat", "spoke", undefined]) assert.equal(it.press({ source }), null, kind);
    assert.equal(it.press({ source: "voice" }), true, kind);
  }
});

test("참 비슷한 값은 허락이 아니다", () => {
  const it = setup();
  for (const value of [1, "true", "yes", {}, [], undefined, null, "승인합니다"]) assert.equal(it.press({ value }), null);
});

test("지난 번호·짐작한 번호·딴 모양의 번호는 버린다", () => {
  const before = setup();
  const it = setup();
  for (const id of [before.shown.id, "", "1", 1, Date.now(), String(Date.now()), undefined, null, {}, [it.shown.id], it.shown.id.toUpperCase() + "0", it.shown.id.slice(0, -1)]) assert.equal(it.press({ id }), null);
  const ids = new Set(Array.from({ length: 500 }, () => setup().shown.id));
  assert.equal(ids.size, 500);
  assert.match([...ids][0], /^[0-9a-f]{8}-[0-9a-f]{4}-4/);
});

test("취소하면 어디서 온 것이든 닫히고, 그 뒤의 허락은 쓰이지 않는다", () => {
  for (const source of ["screen", "phone", "voice", "stop", "timeout"]) {
    const it = setup();
    assert.equal(it.press({ value: false, source }), false);
    assert.equal(it.press(), null);
  }
});

test("시간이 지난 허락은 거절로 닫힌다. 컴퓨터가 잠들어 시계만 건너뛰어도 같다", () => {
  const it = setup();
  it.at += TTL;
  assert.equal(it.press(), false);
  assert.equal(it.press(), null);
});

test("다시 읽어 주면 앞 번호는 못 쓰고, 끝나는 때는 늦춰지지 않는다", () => {
  const it = setup();
  const old = it.shown.id;
  it.shown = it.gate.renew(it.shown);
  assert.notEqual(it.shown.id, old);
  it.at += SETTLE_MS;
  assert.equal(it.press({ id: old }), null);
  assert.equal(it.press(), true);

  const late = setup();
  late.at += TTL - SETTLE_MS - 1;
  late.shown = late.gate.renew(late.shown);
  late.at += SETTLE_MS;
  assert.equal(late.press(), false);
  assert.equal(late.gate.renew(late.shown), null);
});

test("화면에 보이는 행위나 대상이 달라졌으면 허락해도 하지 않는다", () => {
  for (const change of [{ kind: "delete" }, { title: "지울까요?" }, { reason: "다른 까닭" }, { rows: [ROWS[0], { name: "보낼 글", value: "바뀐 글" }] }, { rows: [{ name: "창", value: "다른 방" }, ROWS[1]] }, { rows: [] }]) {
    const it = setup();
    it.shown = { ...it.shown, ...change };
    assert.equal(it.press(), false, JSON.stringify(change));
    assert.equal(it.press(), null);
  }
  // 내용이 같아도 다른 물음이 떠 있으면 앞 물음의 허락은 쓰이지 않는다
  const other = setup();
  const first = other.shown.id;
  other.shown = { ...other.shown, id: "다른 물음" };
  assert.equal(other.press({ id: first }), false);
  const gone = setup();
  const { id } = gone.shown;
  gone.shown = null;
  assert.equal(gone.gate.take({ id, value: true, source: "screen" }), false);
});

test("물음을 만든 쪽이 나중에 내용을 바꿔도 보인 내용은 그대로다", () => {
  const it = setup();
  const rows = ROWS.map((row) => ({ ...row }));
  it.shown = it.gate.open(wordAsk({ id: "", kind: "send", reason: "", rows }), TTL);
  rows[1].value = "바뀐 글";
  assert.equal(it.shown.rows[1].value, "가짜 글");
  assert.throws(() => { "use strict"; it.shown.rows[1].value = "바뀐 글"; });
});

test("막 뜬 물음에 앞 물음을 누르던 손이 닿은 것은 허락이 아니다", () => {
  const it = setup();
  it.shown = it.gate.open(wordAsk({ id: "", kind: "send", reason: "", rows: ROWS }), TTL);
  assert.equal(it.press(), null);
  assert.equal(it.press({ value: false }), false);
});

// ── 실제 desk·귀·문을 잇고 손만 가짜로 ──
const wired = ({ windows = null, desk: extra = {} } = {}) => {
  const acts = [];
  let n = 0;
  const room = windows || { id: 1, app: "KakaoTalkUI.exe", title: "시험방", elements: [{ role: "Edit", label: "메시지 입력", value: "가짜 글" }, { role: "Button", label: "전송" }] };
  const hand = { async call(tool, args) {
    if (tool === "list_windows") return { structuredContent: { windows: [{ window_id: 1, pid: 10, app_name: room.app, title: room.title, is_on_screen: true, bounds: { x: 0, y: 0, width: 1000, height: 800 } }] } };
    if (tool === "get_window_state") {
      n += 1;
      const elements = room.elements.map((element, index) => ({ element_index: index, element_token: `s${n}:${index}`, frame: { x: 0, y: index * 20, w: 100, h: 20 }, ...element }));
      return { structuredContent: { snapshot_id: `s${n}`, elements, tree_markdown: elements.map((e) => `- [${e.element_index}] ${e.role} "${e.label}"${e.value ? ` [value="${e.value}"]` : ""}`).join("\n"), frame_scale: 1 }, content: [] };
    }
    acts.push(tool);
    return { content: [{ type: "text", text: "ok" }], structuredContent: {} };
  } };
  const it = { acts, room, at: 1000, ask: null, spoken: [] };
  const gate = createGate({ shown: () => it.ask, now: () => it.at });
  let settle = null;
  it.answer = (id, value, source) => {
    const allowed = gate.take({ id, value, source });
    if (allowed === null) return;
    it.ask = null;
    settle(allowed);
  };
  const ears = createEars({
    context: () => ({ on: true, busy: true, guest: false, ask: it.ask, askAt: 0 }), run() {}, note() {}, changed() {}, setTimer: () => 0, clearTimer() {}, now: () => it.at,
    stop: () => it.answer(it.ask?.id, false, "stop"), answer: (id, value) => it.answer(id, value, "voice"), speak: (text) => it.spoken.push(text),
    renew: (ask) => { const fresh = gate.renew(ask); if (fresh) it.ask = fresh; return fresh; },
  });
  it.say = (text) => ears.heard(text, it.at);
  const desk = createDesk({ hand, settleMs: 1, ...extra, ask: ({ kind, reason, rows, runs }) => new Promise((resolve) => { settle = resolve; it.ask = gate.open(wordAsk({ id: "", kind, reason, rows, runs }), TTL); it.at += SETTLE_MS; it.onAsk?.(); }) });
  it.desk = desk;
  it.send = async () => {
    await desk.call("look", { window: 1 });
    const asked = new Promise((resolve) => { it.onAsk = resolve; });
    it.result = desk.call("click", { window: 1, element: 1, label: "전송" });
    await asked;
    assert.equal(it.ask.kind, "send");
  };
  return it;
};

test("이어 붙인 흐름: 되묻는 동안에는 기다리고, 보내 달라고 하면 한 번 보낸다", async () => {
  const it = wired();
  await it.send();
  for (const text of ["보내기 전에 읽어 줘", "나중에 보내 줘", "이거 보내도 돼?"]) it.say(text);
  await new Promise(setImmediate);
  assert.deepEqual(it.acts, []);
  assert.ok(it.ask);
  it.say("보내 줘");
  it.say("보내 줘");
  assert.equal((await it.result).refused, undefined);
  assert.deepEqual(it.acts, ["click"]);
});

test("이어 붙인 흐름: 말로 거절하면 손은 움직이지 않고, 뒤늦은 클릭도 쓰이지 않는다", async () => {
  const it = wired();
  await it.send();
  const { id } = it.ask;
  it.say("하지 마");
  it.answer(id, true, "screen");
  assert.equal((await it.result).refused, true);
  assert.deepEqual(it.acts, []);
});

test("이어 붙인 흐름: 허락을 기다리는 사이에 보낼 글이 바뀌었으면 허락해도 손이 움직이지 않는다", async () => {
  const it = wired();
  await it.send();
  it.room.elements[0].value = "바뀐 글";
  it.answer(it.ask.id, true, "screen");
  assert.equal((await it.result).ok, false);
  assert.deepEqual(it.acts, []);
});

// ── 열기: 프로그램 실행으로 이어지는 길마다 가짜 손·가짜 열기가 불린 횟수를 센다. 진짜로 여는 것은 없다 ──
const FAKE_EXPLORER = () => ({ app: "explorer.exe", title: "가짜 폴더 - 파일 탐색기", elements: [{ role: "ListItem", label: "가짜설치.exe", selected: true }, { role: "ListItem", label: "다른것.exe" }] });
/** 물음이 뜬 자리까지 간다. runs(): 실제로 이어진 호출 수 */
const OPENS = {
  "실행 파일 열기": {
    say: "열어줘", shows: /가짜실행\.bat/,
    async start(it) {
      it.folder = fs.mkdtempSync(path.join(os.tmpdir(), "mallo-gate-"));
      it.file = path.join(it.folder, "가짜실행.bat");
      fs.writeFileSync(it.file, "rem 1");
      return () => it.desk.call("open_file", { path: it.file });
    },
    change: (it) => fs.writeFileSync(it.file, "rem 바뀜"),
  },
  "탐색기에서 고른 것 열기": {
    say: "열어줘", shows: /가짜설치\.exe/, windows: FAKE_EXPLORER,
    async start(it) { await it.desk.call("look", { window: 1 }); return () => it.desk.call("press_keys", { window: 1, keys: ["enter"] }); },
    change: (it) => { it.room.elements[0].selected = false; it.room.elements[1].selected = true; },
  },
  "명령 창에 붙여 넣기": {
    say: "붙여줘", shows: /가짜 명령/, windows: () => ({ app: "WindowsTerminal.exe", title: "가짜 명령 창", elements: [{ role: "Document", label: "가짜 명령 창" }] }),
    async start(it) { await it.desk.call("look", { window: 1 }); return () => it.desk.call("press_keys", { window: 1, keys: ["ctrl", "v"] }); },
    change: (it) => { it.clip = "바뀐 명령"; },
  },
  "공유기 주소로 가기": {
    say: "열어줘", shows: /192\.168\.0\.1/,
    async start(it) { return () => it.desk.call("open_url", { url: "http://192.168.0.1/fake" }); },
    change: (it) => { it.ask = { ...it.ask, rows: [{ name: "주소", value: "192.168.0.2" }] }; },
  },
};
const opening = async (name) => {
  const plan = OPENS[name];
  const it = wired({ windows: plan.windows && { id: 1, ...plan.windows() }, desk: { openFolder: async (file) => { it.acts.push(`열기 ${path.basename(file)}`); return ""; }, readClipboard: async () => it.clip } });
  it.clip = "가짜 명령";
  it.plan = plan;
  const go = await plan.start(it);
  it.acts.length = 0;
  it.again = async () => {
    const asked = new Promise((resolve) => { it.onAsk = () => resolve(true); });
    it.result = go();
    assert.equal(await Promise.race([asked, it.result]), true, `${name}: 묻지 않았다`);
  };
  await it.again();
  assert.match(JSON.stringify(it.ask.rows), plan.shows, `${name}: 대상이 보이지 않는다`);
  it.done = () => it.folder && fs.rmSync(it.folder, { recursive: true, force: true });
  return it;
};
const eachOpening = async (run) => {
  for (const name of Object.keys(OPENS)) {
    const it = await opening(name);
    try { await run(it, name); } finally { it.done(); }
  }
};

test("열기: 열어 달라고 말하면 한 번 연다", () => eachOpening(async (it, name) => {
  it.say(it.plan.say);
  await it.result;
  assert.equal(it.acts.length, 1, `${name}: ${it.acts}`);
}));

test("열기: 말로 취소하거나 시간이 지나면 0번이고, 그 뒤에 누른 것도 0번", () => eachOpening(async (it, name) => {
  const { id } = it.ask;
  it.say("하지 마");
  it.answer(id, true, "screen");
  assert.equal((await it.result).refused, true, name);
  await it.again();
  const late = it.ask.id;
  it.at += TTL;
  it.answer(late, true, "screen");
  it.answer(late, true, "screen");
  assert.equal((await it.result).refused, true, name);
  assert.deepEqual(it.acts, [], name);
}));

test("열기: 묻는 사이에 대상이 바뀌면 화면에서 허락해도 0번", () => eachOpening(async (it, name) => {
  it.plan.change(it);
  it.answer(it.ask.id, true, "screen");
  const result = await it.result;
  assert.ok(result.refused || result.ok === false, name);
  assert.deepEqual(it.acts, [], name);
}));

test("열기: 같은 허락을 거듭 보내도 1번이고, 지난 허락으로 다음 물음이 열리지 않는다", () => eachOpening(async (it, name) => {
  const { id } = it.ask;
  for (const source of ["screen", "screen", "phone"]) it.answer(id, true, source);
  await it.result;
  assert.equal(it.acts.length, 1, `${name}: ${it.acts}`);
  await it.again();
  it.answer(id, true, "screen");
  it.answer(id, "always", "phone");
  await new Promise(setImmediate);
  assert.equal(it.acts.length, 1, name);
  it.answer(it.ask.id, false, "screen");
  await it.result;
  assert.equal(it.acts.length, 1, name);
}));

// ── 본체 코드에서 문을 거치지 않는 길이 있는지 (글로 확인) ──
const read = (file) => fs.readFileSync(path.join(__dirname, "../desktop", file), "utf8").replace(/\r\n/g, "\n");
test("본체에서 대답을 넣는 곳은 다섯 곳뿐이고, 허락할 수 있는 길의 이름은 본체가 붙인다", () => {
  const main = read("main/main.js");
  const calls = [...main.matchAll(/answerAsk\?\.\(.*?"(\w+)"\)/g)].map(([, source]) => source);
  assert.equal(main.split("answerAsk?.(").length - 1, calls.length);
  assert.doesNotMatch(main, /answerAsk\(/);
  assert.deepEqual(calls.sort(), ["phone", "screen", "stop", "timeout", "voice"]);
  assert.equal(main.split("gate.take(").length, 2);
  assert.equal(main.split("item.resolve(").length, 2);
  // 실행될 수 있다는 표시가 손에서 물음까지 빠지지 않고 간다
  for (const part of ["always = false, runs = false }", "rows, always, runs, topic", "rows: item.rows, runs: item.runs", "always && !runs && topic"]) assert.ok(main.includes(part), part);
  assert.match(read("main/desk.js"), /rows: approvalRows\(action, verdict\.kind\), runs: verdict\.runs/);
  // 다른 AI 앱이 붙는 다리와 채팅에는 대답하는 길이 없다
  for (const file of ["main/bridge.js", "mcp/server.js", "main/tools.js", "main/agent.js"]) assert.doesNotMatch(read(file), /answerAsk|gate\.take/, file);
});

test("화면의 허락 단추는 사람이 누른 클릭만 보낸다", () => {
  const panel = read("renderer/app.js");
  const talk = read("renderer/talk.js");
  for (const line of [...panel.split("\n"), ...talk.split("\n")].filter((text) => /call\("answer"/.test(text) && !/, false\)/.test(text))) assert.match(line, /\(event\) => event\.isTrusted && /, line);
});

test("한계: 화면 코드가 통째로 남의 손에 넘어가면 번호를 읽어 허락할 수 있다 (문은 이를 가리지 못한다)", () => {
  const it = setup();
  // preload의 call("answer", state.ask.id, true)를 직접 부른 것과 같다. 본체에는 사람이 누른 것과 똑같이 보인다
  assert.equal(it.gate.take({ id: it.shown.id, value: true, source: "screen" }), true);
});
