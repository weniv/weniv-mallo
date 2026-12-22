const test = require("node:test");
const assert = require("node:assert/strict");
const { createEars, AWAKE_MS, WHOLE_MS, PART_MS, FIRST_NEWS_MS, NUDGE_MS } = require("../desktop/main/ears");
const READ_MS = 60; // 글자 하나를 읽는 데 걸리는 시간 (대강)

/** 시계를 손으로 돌리는 귀 */
const setup = (start = {}) => {
  let at = 1000;
  let timers = [];
  const did = [];
  const context = { on: true, busy: false, guest: false, ask: null, askAt: 0, ...start };
  let line = 0;
  const log = (name) => (...args) => did.push([name, ...args]);
  const ears = createEars({
    context: () => context, run: log("run"), note: log("note"), stop: log("stop"), view: log("view"), answer: log("answer"), speak: (text) => { did.push(["speak", text]); return start.mute ? 0 : (line += 1); }, changed: () => {}, ...(start.renew ? { renew: start.renew } : {}), now: () => at,
    setTimer: (fn, ms) => { const timer = { fn, when: at + ms }; timers.push(timer); return timer; },
    clearTimer: (timer) => { timers = timers.filter((item) => item !== timer); },
  });
  const pass = (ms) => {
    const end = at + ms;
    for (;;) {
      const next = timers.filter((timer) => timer.when <= end).sort((a, b) => a.when - b.when)[0];
      if (!next) break;
      timers = timers.filter((item) => item !== next);
      at = next.when;
      next.fn();
    }
    at = end;
  };
  const acts = () => did.filter(([name]) => name !== "speak");
  /** 마지막에 읽은 말을 끝까지(또는 whole=false로 끊겨) 읽었다고 알린다 */
  const read = (end = { whole: true }) => {
    pass(did.filter(([name]) => name === "speak").at(-1)[1].length * READ_MS + 1);
    ears.voicing(false, { line, ...end });
  };
  return { ears, context, did, acts, pass, read, line: () => line, say: (text, began = at) => ears.heard(text, began), now: () => at };
};

test("자는 중에는 부르지 않은 말을 흘려듣는다", () => {
  const { acts, say, pass, ears } = setup();
  say("카톡 열어 줘.");
  pass(10_000);
  assert.deepEqual(acts(), []);
  say("말로야, 카톡 열어 줘.");
  assert.equal(ears.status().awake, true);
  pass(WHOLE_MS);
  assert.deepEqual(acts(), [["run", "카톡 열어 줘."]]);
});

test("말을 나눠 하면 이어 붙여 한 번만 시작한다", () => {
  const { ears, acts, say, pass } = setup();
  ears.wake();
  say("카톡에서 김대리한테");
  pass(PART_MS - 100);
  assert.deepEqual(acts(), []);
  ears.talking(true);
  pass(5000); // 말하는 동안에는 시작하지 않는다
  assert.deepEqual(acts(), []);
  ears.talking(false);
  say("내일 보자고 적어 줘.");
  pass(WHOLE_MS);
  assert.deepEqual(acts(), [["run", "카톡에서 김대리한테 내일 보자고 적어 줘."]]);
});

test("시작하기 전에 취소할 수 있다", () => {
  const { ears, acts, say, pass } = setup();
  ears.wake();
  say("카톡 열어 줘.");
  say("취소.");
  pass(10_000);
  assert.deepEqual(acts(), []);
});

test("묻는 창에는 말로 답하고, 묻기 전에 한 말은 대답으로 치지 않는다", () => {
  const { ears, context, acts, did, say, now } = setup({ busy: true });
  Object.assign(context, { ask: { id: 7, kind: "paste", title: "붙여 넣을까요?", rows: [] }, askAt: now() });
  ears.asked(context.ask);
  assert.match(did.at(-1)[1], /붙여 넣을까요/);
  say("붙여 줘", now() - 500);
  assert.deepEqual(acts(), []);
  say("붙여 줘.");
  assert.deepEqual(acts(), [["answer", 7, true]]);
});

test("거절하며 다른 일을 말하면 하던 일에 알린다", () => {
  const { context, acts, say, now } = setup({ busy: true });
  Object.assign(context, { ask: { id: 7, kind: "open", rows: [] }, askAt: now() });
  say("아니, 그거 말고 194번 폴더 열어 줘.");
  assert.deepEqual(acts(), [["answer", 7, false], ["note", "아니, 그거 말고 194번 폴더 열어 줘."]]);
});

test("일하는 중에는 멈추기를 늘 듣고, 더 하는 말은 깨어 있거나 불렀을 때만 듣는다", () => {
  const { ears, acts, say, pass } = setup({ busy: true });
  say("제목은 굵게 해 줘");
  assert.deepEqual(acts(), []);
  say("말로야 제목은 굵게 해 줘");
  assert.deepEqual(acts(), [["note", "제목은 굵게 해 줘"]]);
  pass(AWAKE_MS);
  assert.equal(ears.status().awake, false);
  say("멈춰");
  assert.deepEqual(acts().at(-1), ["stop"]);
});

test("꺼 두면 물음의 대답만 듣는다", () => {
  const { context, acts, say, pass, now } = setup({ on: false });
  say("말로야 카톡 열어 줘");
  pass(10_000);
  assert.deepEqual(acts(), []);
  Object.assign(context, { busy: true, ask: { id: 9, kind: "paste", rows: [] }, askAt: now() });
  say("붙여 넣어 줘");
  assert.deepEqual(acts(), [["answer", 9, true]]);
});

test("답한 뒤에는 이어서 듣고, 한동안 말이 없으면 잔다", () => {
  const { ears, acts, say, pass } = setup();
  ears.finished("열었어요.");
  say("이제 닫아 줘");
  pass(WHOLE_MS);
  assert.deepEqual(acts(), [["run", "이제 닫아 줘"]]);
  pass(AWAKE_MS);
  assert.equal(ears.status().awake, false);
});

const told = (did) => did.filter(([name]) => name === "speak").map(([, text]) => text);

test("지우기도 말로 허락한다. '응'만으로는 하지 않고 어떻게 말하면 되는지 한 번 알려 준다", () => {
  const { context, acts, did, say, now } = setup({ busy: true });
  Object.assign(context, { ask: { id: 8, kind: "delete", title: "지우거나 닫을까요?", rows: [] }, askAt: now() });
  say("응");
  say("네");
  assert.deepEqual(acts(), []);
  assert.deepEqual(told(did).length, 1);
  assert.match(told(did)[0], /지워 줘/);
  say("지워 줘");
  assert.deepEqual(acts(), [["answer", 8, true]]);
});

test("보내기 전에 읽어 달라고 하면 물음을 다시 읽고, 보내 달라고 하면 보낸다", () => {
  const { context, acts, did, say, now } = setup({ busy: true });
  Object.assign(context, { ask: { id: 9, kind: "send", title: "보낼까요?", rows: [{ name: "창", value: "시험방" }, { name: "보낼 글", value: "가짜 글" }] }, askAt: now() });
  say("보내기 전에 읽어 줘");
  assert.deepEqual(acts(), []);
  assert.match(told(did).at(-1), /시험방.*가짜 글.*보낼까요/);
  say("응, 보내 줘");
  assert.deepEqual(acts(), [["answer", 9, true]]);
});

test("물음에 대답이 없으면 한 번 더 알려 준다", () => {
  const { ears, context, did, pass, now } = setup({ busy: true });
  Object.assign(context, { ask: { id: 10, kind: "open", title: "열어도 될까요?", rows: [] }, askAt: now() });
  ears.asked(context.ask);
  pass(NUDGE_MS * 3);
  assert.equal(told(did).length, 2);
  assert.match(told(did)[1], /기다리고 있어요.*열어 줘/);
});

test("일하는 중에 어디까지 했는지 물으면 지금 하는 일을 말하고, 오래 걸리면 먼저 알린다", () => {
  const { ears, context, acts, did, say, pass } = setup();
  ears.wake();
  say("보고서 만들어 줘.");
  pass(WHOLE_MS);
  Object.assign(context, { busy: true, work: { step: "메모장 창을 읽고 있어요", at: 0 } });
  say("어디까지 했어?");
  assert.match(told(did).at(-1), /메모장 창을 읽고 있어요/);
  pass(FIRST_NEWS_MS);
  assert.match(told(did).at(-1), /아직 하고 있어요. 메모장/);
  assert.deepEqual(acts(), [["run", "보고서 만들어 줘."]]);
});

test("긴 답은 나눠 읽고, 이어서 읽거나 다시 읽어 준다", () => {
  const { ears, acts, did, say } = setup();
  ears.finished(`${"앞부분을 정리했어요. ".repeat(14)}${"뒷부분이에요. ".repeat(5)}`);
  assert.match(told(did).at(-1), /나머지는 대화 창에 있어요\.$/);
  assert.doesNotMatch(told(did).at(-1), /라고 해 주세요/);
  say("계속 읽어 줘");
  assert.match(told(did).at(-1), /뒷부분이에요/);
  say("다시 말해 줘");
  assert.match(told(did).at(-1), /뒷부분이에요/);
  assert.deepEqual(acts(), []);
});

test("화면은 말로 바로 펴고 접는다", () => {
  const { ears, acts, say } = setup();
  ears.wake();
  say("펼쳐 줘");
  say("글씨 크게 해 줘");
  assert.deepEqual(acts(), [["view", "unfold"], ["view", "bigger"]]);
});

