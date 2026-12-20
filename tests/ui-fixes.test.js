const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const read = (file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8");

// 첫 .ask-buttons는 다른 묶음(처음 알림)이라, 묻기 창의 세 단추 표시는 묻기 창 안의 것을 골라야 한다
test("묻기 창의 세 단추 표시는 묻기 창 안의 묶음에 붙는다", () => {
  assert.match(read("desktop/renderer/app.js"), /\$\("#ask \.ask-buttons"\)\.classList\.toggle\("three"/);
});

test("위젯에서 일하는 중에 적은 말도 대화 창처럼 같은 주제에 바로 들어간다", () => {
  const main = read("desktop/main/main.js");
  assert.match(main, /on\("run", \(text, spoken\) => \{[\s\S]{0,400}talkSend\(\{ text, topic: state\.run\.topic \}\)/);
  assert.match(read("desktop/renderer/app.js"), /const typing = state\.busy && !!state\.run/);
});

test("위젯 입력 칸은 시트를 덮을 만큼 커지지 않는다", () => {
  assert.match(read("desktop/renderer/app.js"), /\$\("#sheet"\)\.clientHeight \* 0\.3/);
});
