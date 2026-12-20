const test = require("node:test");
const assert = require("node:assert/strict");
const { createEars, AWAKE_MS, WHOLE_MS, PART_MS } = require("../desktop/main/ears");

/** 시계를 손으로 돌리는 귀 */
const setup = (start = {}) => {
  let at = 1000;
  let timers = [];
  const did = [];
  const context = { on: true, busy: false, guest: false, ask: null, askAt: 0, ...start };
  const log = (name) => (...args) => did.push([name, ...args]);
  const ears = createEars({
    context: () => context, run: log("run"), note: log("note"), stop: log("stop"), answer: log("answer"), speak: log("speak"), changed: () => {}, now: () => at,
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
  return { ears, context, did, acts, pass, say: (text, began = at) => ears.heard(text, began), now: () => at };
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
  Object.assign(context, { ask: { id: 7, kind: "open", title: "열어도 될까요?", rows: [] }, askAt: now() });
  ears.asked(context.ask);
  assert.match(did.at(-1)[1], /열어도 될까요/);
  say("응", now() - 500);
  assert.deepEqual(acts(), []);
  say("열어 줘.");
  assert.deepEqual(acts(), [["answer", 7, true]]);
});

test("거절하며 다른 일을 말하면 하던 일에 알린다", () => {
  const { context, acts, say, now } = setup({ busy: true });
  Object.assign(context, { ask: { id: 7, kind: "open", rows: [] }, askAt: now() });
  say("아니, 그거 말고 194번 폴더 열어 줘.");
  assert.deepEqual(acts(), [["answer", 7, false], ["note", "아니, 그거 말고 194번 폴더 열어 줘."]]);
});

test("지우기는 '응'으로 하지 않고, 무엇을 말할지 한 번만 알려 준다", () => {
  const { context, acts, did, say, now } = setup({ busy: true });
  Object.assign(context, { ask: { id: 8, kind: "delete", rows: [] }, askAt: now() });
  say("응");
  say("네");
  assert.deepEqual(acts(), []);
  assert.equal(did.length, 1);
  assert.match(did[0][1], /지워 줘/);
  say("지워 줘");
  assert.deepEqual(acts(), [["answer", 8, true]]);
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
