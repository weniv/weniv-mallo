// 소리 읽기: 어떻게 끝나든 끝났다는 알림이 한 번만 가고, 그 알림이 허락으로 이어지지 않는지. 진짜 목소리와 스피커는 쓰지 않는다
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const read = (file) => fs.readFileSync(path.join(__dirname, "../desktop", file), "utf8");

const setup = ({ voices = [{ localService: true, lang: "ko-KR" }] } = {}) => {
  const lines = [];
  const timers = [];
  const window = {};
  vm.runInNewContext(read("renderer/voice.js"), {
    window, navigator: { mediaDevices: { addEventListener() {} } }, console, Date,
    setTimeout: (fn, ms) => timers.push({ fn, ms }), clearTimeout: (id) => { if (timers[id - 1]) timers[id - 1].fn = () => {}; },
    SpeechSynthesisUtterance: function (text) { this.text = text; },
    speechSynthesis: { getVoices: () => voices, speak: (line) => lines.push(line), cancel: () => lines.forEach((line) => line.onerror?.({ error: "canceled" })) },
  });
  const done = [];
  return { voice: window.voice, lines, timers, done, say: (text) => window.voice.speak(text, (whole) => done.push(whole)) };
};

test("다 읽기·오류·그만두기·시간 초과·목소리 없음: 끝났다는 알림은 한 번뿐이고 완료로 주장하는 값을 싣지 않는다", () => {
  const ends = {
    whole: (it) => { it.lines[0].onend(); it.lines[0].onerror(); },
    error: (it) => it.lines[0].onerror({ error: "synthesis-failed" }),
    hush: (it) => it.voice.hush(),
    late: (it) => { it.timers.at(-1).fn(); it.lines[0].onend(); },
  };
  for (const [name, end] of Object.entries(ends)) {
    const it = setup();
    it.say("가짜 글");
    assert.deepEqual(it.done, [], name);
    end(it);
    assert.equal(it.done.length, 1, name);
    assert.notEqual(it.done[0], true, name);
  }
  const none = setup({ voices: [{ localService: false, lang: "ko-KR" }] });
  none.say("가짜 글");
  assert.equal(none.done.length, 1);
  assert.notEqual(none.done[0], true);
});

test("읽기가 끝났다는 알림은 귀에만 가고 허락을 부르지 않는다", () => {
  const line = read("main/main.js").split("\n").find((text) => text.includes('on("spoke"'));
  assert.equal(line.trim(), 'on("spoke", () => ears.voicing(false));');
});
